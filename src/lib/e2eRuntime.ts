import type { User } from 'firebase/auth';
import type { DocumentData } from 'firebase/firestore';

const ACCOUNT_KEY = 'linkzip:e2e:account';
const SESSION_KEY = 'linkzip:e2e:session';
const AUTH_EVENT = 'linkzip:e2e:auth-change';

export const isE2ERuntime = import.meta.env.DEV && import.meta.env.VITE_E2E_MODE === 'true';

type E2EAccount = {
  uid: string;
  email: string;
  password: string;
  data: DocumentData;
};

const fixtureData = (username: string): DocumentData => {
  const profile = { name: 'E2E 링크집', username, bio: '핵심 사용자 흐름 테스트', avatarUrl: '', hideWatermark: false };
  const customLinks = [{
    id: 'e2e-sales',
    type: 'sales',
    blockKind: 'sales',
    title: 'E2E 테스트 상품',
    isVisible: true,
    salesConfig: {
      salesType: 'digital_file',
      mainText: 'E2E 테스트 상품',
      description: '운영 주문을 만들지 않는 자동화 전용 상품입니다.',
      products: [{ id: 'e2e-product', name: 'E2E 디지털 상품', price: 1200 }],
    },
  }];
  const workspace = {
    id: 'primary', profile, templateType: 'preset', templateValue: 'minimalist',
    socialLinks: [], customLinks,
    design: { buttonStyle: 'solid', buttonRoundness: 'full', buttonShadow: 'soft', stickers: [] },
  };
  return {
    profile, username, profileWorkspaces: [workspace], activeProfileId: 'primary',
    template: { type: 'preset', value: 'minimalist' }, design: workspace.design,
    socialLinks: [], customLinks, membershipPlan: 'basic', onboardingCompleted: true,
  };
};

const readAccount = (): E2EAccount | null => {
  if (!isE2ERuntime || typeof localStorage === 'undefined') return null;
  try { return JSON.parse(localStorage.getItem(ACCOUNT_KEY) || 'null') as E2EAccount | null; } catch { return null; }
};

const writeAccount = (account: E2EAccount) => localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account));

export const e2eUser = (account: E2EAccount): User => {
  const user: User = {
    uid: account.uid,
    email: account.email,
    emailVerified: true,
    displayName: null,
    phoneNumber: null,
    photoURL: null,
    providerId: 'password',
    isAnonymous: false,
    metadata: {},
    providerData: [{ providerId: 'password', uid: account.email, displayName: null, email: account.email, phoneNumber: null, photoURL: null }],
    refreshToken: 'e2e-refresh-token',
    tenantId: null,
    delete: async () => undefined,
    getIdToken: async () => 'e2e-token',
    getIdTokenResult: async () => {
      const access = sessionStorage.getItem('linkzip:e2e:site-admin-access') || 'user';
      const delay = Number(sessionStorage.getItem('linkzip:e2e:site-admin-delay') || '0');
      if (delay > 0) await new Promise((resolve) => window.setTimeout(resolve, delay));
      if (access === 'network-error') {
        throw Object.assign(new Error('Simulated site admin network failure'), { code: 'auth/network-request-failed' });
      }
      return {
        authTime: new Date(0).toISOString(),
        claims: access === 'admin'
          ? { siteAdmin: true, email: account.email, email_verified: true }
          : { email: account.email, email_verified: true },
        expirationTime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        issuedAtTime: new Date().toISOString(),
        signInProvider: 'password',
        signInSecondFactor: null,
        token: 'e2e-token',
      };
    },
    reload: async () => undefined,
    toJSON: () => ({ uid: account.uid, email: account.email }),
  };
  return user;
};

const announceAuthChange = () => window.dispatchEvent(new Event(AUTH_EVENT));

export const createE2EAccount = (email: string, password: string) => {
  const username = `e2e-${Date.now().toString(36)}`;
  const account: E2EAccount = { uid: `e2e-${Date.now()}`, email, password, data: fixtureData(username) };
  writeAccount(account);
  localStorage.setItem(SESSION_KEY, account.uid);
  announceAuthChange();
  return e2eUser(account);
};

export const loginE2EAccount = (email: string, password: string): User => {
  const account = readAccount();
  if (!account || account.email !== email || account.password !== password) {
    throw Object.assign(new Error('Invalid E2E credentials'), { code: 'auth/invalid-credential' });
  }
  localStorage.setItem(SESSION_KEY, account.uid);
  announceAuthChange();
  return e2eUser(account);
};

export const signOutE2EAccount = () => {
  localStorage.removeItem(SESSION_KEY);
  announceAuthChange();
};

export const currentE2EUser = (): User | null => {
  const account = readAccount();
  return account && localStorage.getItem(SESSION_KEY) === account.uid ? e2eUser(account) : null;
};

export const subscribeE2EAuthState = (callback: (user: User | null) => void | Promise<void>) => {
  const notify = () => void callback(currentE2EUser());
  window.addEventListener(AUTH_EVENT, notify);
  queueMicrotask(notify);
  return () => window.removeEventListener(AUTH_EVENT, notify);
};

export const getE2EUserData = (uid: string) => {
  const account = readAccount();
  return account?.uid === uid ? account.data : null;
};

export const getE2EPublicProfile = (username: string) => {
  const simulatedError = sessionStorage.getItem('linkzip:e2e:public-profile-error');
  if (simulatedError) {
    throw Object.assign(new Error('Simulated public profile failure'), { code: simulatedError });
  }
  const account = readAccount();
  const workspace = account?.data?.profileWorkspaces?.find((item: any) => item.profile?.username === username);
  if (!account || !workspace) return null;
  return {
    uid: account.uid,
    data: {
      ownerUid: account.uid,
      username,
      profile: workspace.profile,
      template: { type: workspace.templateType, value: workspace.templateValue },
      design: workspace.design,
      socialLinks: workspace.socialLinks,
      customLinks: workspace.customLinks,
      membershipPlan: 'basic',
    },
  };
};

export const saveE2EUserData = async (uid: string, workspaces: any[], activeProfileId: string, globalData: DocumentData) => {
  const account = readAccount();
  if (!account || account.uid !== uid) throw new Error('E2E account not found');
  const saveCount = Number(sessionStorage.getItem('linkzip:e2e:save-count') || '0');
  sessionStorage.setItem('linkzip:e2e:save-count', String(saveCount + 1));
  const delay = Number(sessionStorage.getItem('linkzip:e2e:save-delay') || '0');
  if (delay > 0) await new Promise((resolve) => window.setTimeout(resolve, delay));
  const simulatedError = sessionStorage.getItem('linkzip:e2e:save-error');
  if (simulatedError) throw new Error(simulatedError);
  const active = workspaces.find((item) => item.id === activeProfileId) || workspaces[0];
  account.data = {
    ...account.data, ...globalData, profile: active.profile, username: active.profile.username,
    template: { type: active.templateType, value: active.templateValue }, design: active.design,
    socialLinks: active.socialLinks, customLinks: active.customLinks,
    profileWorkspaces: workspaces, activeProfileId,
  };
  writeAccount(account);
};

export const createE2EOrder = (order: { productName: string; amount: number }) => ({
  id: 'e2e-order', orderNumber: 'LZ-E2E-0001', amount: order.amount,
  orderName: order.productName, paymentProvider: 'bank_transfer' as const,
  bankTransfer: {
    bankName: '테스트은행', accountNumber: '000-0000-0000', accountOwnerName: '링크집 테스트',
    depositorName: 'E2E 구매자', expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  },
});

export const getE2ESalesOrders = (uid: string) => {
  const account = readAccount();
  return account?.uid === uid && Array.isArray(account.data.salesOrders) ? account.data.salesOrders : [];
};

export const updateE2ESalesOrder = async (uid: string, orderId: string, updates: Record<string, unknown>) => {
  const account = readAccount();
  if (!account || account.uid !== uid) throw new Error('E2E account not found');
  const orders = Array.isArray(account.data.salesOrders) ? account.data.salesOrders : [];
  const index = orders.findIndex((order: { id?: string }) => order.id === orderId);
  if (index < 0) throw new Error('주문을 찾을 수 없습니다.');
  const delay = Number(sessionStorage.getItem('linkzip:e2e:order-delay') || '0');
  if (delay > 0) await new Promise((resolve) => window.setTimeout(resolve, delay));
  const simulatedError = sessionStorage.getItem('linkzip:e2e:order-error');
  if (simulatedError) throw new Error(simulatedError);
  account.data.salesOrders = orders.map((order: Record<string, unknown>, orderIndex: number) => orderIndex === index ? { ...order, ...updates } : order);
  writeAccount(account);
  return account.data.salesOrders[index];
};
