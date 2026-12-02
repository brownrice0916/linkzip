import test from 'node:test';
import assert from 'node:assert/strict';
import {getFirestore} from 'firebase-admin/firestore';
process.env.GCLOUD_PROJECT ||= 'profile-isolation-tests';
process.env.FIREBASE_CONFIG ||= JSON.stringify({projectId: 'profile-isolation-tests', storageBucket: 'profile-isolation-tests.appspot.com'});
const {getProfileAnalytics, listCustomerData, removeCustomerData, getKakaoAlimtalkConnectionStatus, getInstagramConnectionStatus, recordPublicAnalytics, submitCustomerData, resetProfileAnalytics} = require('./index.js') as typeof import('./index.js');
import {privateProfilePath, profileDocumentPath, profileConnectionId, privateWorkspaceForUsername} from './profileScope.js';

type Data = Record<string, any>;
const owner = 'scope-test-owner';
const date = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date());
const user = {membershipPlan: 'premium', membershipGrant: 'beta_lifetime', profileWorkspaces: [{id: 'primary'}, {id: 'profile-2'}]};

// Exercise the real callable handlers against a small in-memory Firestore port.
// Any accidental account-wide read or write is visible in these path assertions.
function memoryDb(t: any, initial: Record<string, Data>) {
  const records = new Map(Object.entries(initial));
  const reads: string[] = [];
  const writes: string[] = [];
  const deletes: string[] = [];
  function doc(path: string): any {
    return {
      path, id: path.split('/').at(-1),
      collection: (name: string) => collection(`${path}/${name}`),
      get: async () => { reads.push(path); return snapshot(path); },
      set: async (data: Data) => { writes.push(path); records.set(path, data); },
    };
  }
  function snapshot(path: string): any {
    return {exists: records.has(path), id: path.split('/').at(-1), ref: doc(path), data: () => records.get(path)};
  }
  function collection(path: string, filters: Array<[string, string, any]> = [], cap = Infinity, after = ''): any {
    return {
      path,
      doc: (id = 'generated-entry') => doc(`${path}/${id}`),
      where: (field: string, op: string, value: any) => collection(path, [...filters, [field, op, value]], cap, after),
      orderBy: () => collection(path, filters, cap, after),
      startAfter: (value: string) => collection(path, filters, cap, value),
      limit: (value: number) => collection(path, filters, value, after),
      count: () => ({get: async () => ({data: () => ({count: 0})})}),
      get: async () => {
        reads.push(path);
        const docs = [...records.entries()].filter(([key, data]) => key.startsWith(`${path}/`) && key.split('/').length === path.split('/').length + 1
          && filters.every(([field, op, value]) => op === '==' ? data[field] === value : op === '>=' ? data[field] >= value : data[field] <= value)
          && (!after || data.date < after)).sort((a, b) => String(b[1].date || '').localeCompare(String(a[1].date || ''))).slice(0, cap).map(([key]) => snapshot(key));
        return {docs, size: docs.length, empty: !docs.length};
      },
    };
  }
  const transaction = {
    get: async (ref: any) => ref.get(),
    set: (ref: any, data: Data) => { writes.push(ref.path); records.set(ref.path, data); },
    delete: (ref: any) => { deletes.push(ref.path); records.delete(ref.path); },
  };
  const db = getFirestore();
  t.mock.method(db, 'doc', doc);
  t.mock.method(db, 'collection', collection);
  t.mock.method(db, 'runTransaction', async (callback: any) => callback(transaction));
  t.mock.method(db, 'batch', () => ({set: transaction.set, commit: async () => undefined}));
  t.mock.method(db, 'recursiveDelete', async (ref: any) => { deletes.push(ref.path); });
  return {reads, writes, deletes, records};
}

const call = (profileId: string, data: Data = {}) => ({auth: {uid: owner}, data: {profileId, ...data}} as any);

test('primary retains its records while new profiles have independent analytics, customers and Kakao status', async (t) => {
  memoryDb(t, {
    [`users/${owner}`]: user,
    [`analytics/${owner}/daily/${date}`]: {date, views: 321, clicks: 12},
    [`users/${owner}/collected_customer_data/first001`]: {blockId: 'first-form', email: 'first@example.com'},
    [`kakaoAlimtalkConnections/${owner}`]: {status: 'connected', apiKey: 'primary-key'},
    [`instagramAutomationUsage/${owner}_${new Date().toISOString().slice(0, 7)}`]: {count: 99},
  });
  const primary = await getProfileAnalytics.run(call('primary', {startDate: date, endDate: date}));
  const secondary = await getProfileAnalytics.run(call('profile-2', {startDate: date, endDate: date}));
  assert.equal(primary.daily[0].views, 321);
  assert.deepEqual(secondary.daily, []);
  assert.equal((await listCustomerData.run(call('primary'))).records.length, 1);
  assert.deepEqual((await listCustomerData.run(call('profile-2'))).records, []);
  assert.equal((await getKakaoAlimtalkConnectionStatus.run(call('primary'))).connected, true);
  assert.equal((await getKakaoAlimtalkConnectionStatus.run(call('profile-2'))).connected, false);
  assert.equal((await getInstagramConnectionStatus.run(call('primary'))).monthlyUsage, 99);
  assert.equal((await getInstagramConnectionStatus.run(call('profile-2'))).monthlyUsage, 0);
});

test('reset and removal stay within the selected profile, even when record IDs match', async (t) => {
  const secondPath = privateProfilePath(owner, 'profile-2');
  const {deletes, records} = memoryDb(t, {
    [`users/${owner}`]: user,
    [`users/${owner}/collected_customer_data/same001`]: {email: 'first@example.com'},
    [`${secondPath}/collected_customer_data/same001`]: {email: 'second@example.com'},
  });
  await removeCustomerData.run(call('profile-2', {id: 'same001'}));
  assert.equal(records.has(`users/${owner}/collected_customer_data/same001`), true);
  assert.equal(records.has(`${secondPath}/collected_customer_data/same001`), false);
  await resetProfileAnalytics.run(call('profile-2'));
  assert.ok(deletes.includes(`analytics/${owner}/profiles/profile-2/daily`));
  assert.ok(!deletes.includes(`analytics/${owner}/daily`));
  await resetProfileAnalytics.run(call('primary'));
  assert.ok(!deletes.includes(`analytics/${owner}`), 'primary reset must never recursively delete secondary profiles');
});

test('public views, clicks and customer submissions go only to their addressed profile', async (t) => {
  const {writes} = memoryDb(t, {
    [`users/${owner}`]: user,
    'usernames/second-profile': {uid: owner, profileId: 'profile-2', publicProfileId: `${owner}_profile-2`},
    [`publicProfiles/${owner}_profile-2`]: {ownerUid: owner, username: 'second-profile', customLinks: [{id: 'same-link', type: 'link'}, {id: 'second-form', type: 'customer_info'}], socialLinks: [{id: 'insta', platform: 'instagram'}]},
  });
  const request = (data: Data) => ({data: {ownerUid: owner, targetUsername: 'second-profile', ...data}, rawRequest: {ip: '127.0.0.1'}} as any);
  await recordPublicAnalytics.run(request({eventType: 'view'}));
  await recordPublicAnalytics.run(request({eventType: 'click', linkId: 'same-link'}));
  await recordPublicAnalytics.run(request({eventType: 'click', linkId: 'social-insta'}));
  await submitCustomerData.run(request({data: {blockId: 'second-form', email: 'second@example.com'}}));
  assert.ok(writes.includes(`analytics/${owner}/profiles/profile-2/daily/${date}`));
  assert.ok(writes.includes(`users/${owner}/profileData/profile-2/collected_customer_data/generated-entry`));
  assert.ok(!writes.includes(`analytics/${owner}/daily/${date}`));
  assert.ok(!writes.includes(`users/${owner}/collected_customer_data/generated-entry`));
  await assert.rejects(recordPublicAnalytics.run(request({eventType: 'click', linkId: 'first-profile-only'})), /분석할 링크/);
  await assert.rejects(submitCustomerData.run(request({data: {blockId: 'first-profile-form', email: 'wrong@example.com'}})), /수집 양식/);
});

test('scoped namespaces cannot fall back to primary or to another owner', async (t) => {
  memoryDb(t, {[`users/${owner}`]: user});
  await assert.rejects(getProfileAnalytics.run(call('someone-elses-profile', {startDate: date, endDate: date})), /프로필을 찾을 수 없습니다/);
  assert.equal(profileDocumentPath('analytics', owner, 'primary'), `analytics/${owner}`);
  assert.notEqual(profileDocumentPath('analytics', owner, 'profile-2'), profileDocumentPath('analytics', owner, 'primary'));
  assert.notEqual(profileConnectionId(owner, 'profile-2'), profileConnectionId('other-owner', 'profile-2'));
});


test('an empty secondary profile never inherits primary payment, product or link settings', () => {
  const first = {profile: {username: 'first-profile', verifiedAccount: {accountConnected: true, accountNumber: '111-222'}, storefront: {products: [{id: 'first-product'}]}}, customLinks: [{id: 'first-link'}]};
  const second = {profile: {username: 'second-profile'}, customLinks: []};
  const userData = {...first, profileWorkspaces: [first, second]};
  assert.equal(privateWorkspaceForUsername(userData, 'second-profile')?.profile?.verifiedAccount, undefined);
  assert.equal(privateWorkspaceForUsername(userData, 'second-profile')?.profile?.storefront, undefined);
  assert.deepEqual(privateWorkspaceForUsername(userData, 'second-profile')?.customLinks, []);
  assert.equal(privateWorkspaceForUsername(userData, 'missing-profile'), undefined);
  assert.equal(privateWorkspaceForUsername(first, 'second-profile'), undefined);
  assert.equal(privateWorkspaceForUsername(first, 'first-profile'), first);
});
