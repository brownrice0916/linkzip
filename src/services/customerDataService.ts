import { getFunctions, httpsCallable } from 'firebase/functions';
import { app } from '../lib/firebase';
import type { CollectedCustomerData } from '../store/useStore';

export async function submitCustomerData(
  ownerUid: string,
  targetUsername: string,
  data: Omit<CollectedCustomerData, 'id'>,
): Promise<void> {
  const callable = httpsCallable<
    { ownerUid: string; targetUsername: string; data: Omit<CollectedCustomerData, 'id'> },
    { submitted: boolean }
  >(getFunctions(app, 'asia-northeast3'), 'submitCustomerData');
  await callable({ ownerUid, targetUsername, data });
}

export async function listCustomerData(profileId: string): Promise<CollectedCustomerData[]> {
  const callable = httpsCallable<{ profileId: string }, { records: CollectedCustomerData[] }>(
    getFunctions(app, 'asia-northeast3'),
    'listCustomerData',
  );
  return (await callable({ profileId })).data.records;
}

export async function removeCustomerData(profileId: string, id: string): Promise<void> {
  const callable = httpsCallable<{ profileId: string; id: string }, { removed: boolean }>(
    getFunctions(app, 'asia-northeast3'),
    'removeCustomerData',
  );
  await callable({ profileId, id });
}
