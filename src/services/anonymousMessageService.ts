import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { app, db } from '../lib/firebase';

export interface AnonymousMessage {
  id: string;
  blockId: string;
  targetUsername: string;
  content: string;
  isRead: boolean;
  createdAt: { seconds?: number } | null;
}

const messagesCollection = (ownerUid: string) =>
  collection(db, 'users', ownerUid, 'anonymous_messages');

export async function sendAnonymousMessage(
  ownerUid: string,
  blockId: string,
  targetUsername: string,
  content: string,
): Promise<void> {
  const callable = httpsCallable<{
    ownerUid: string;
    blockId: string;
    targetUsername: string;
    content: string;
  }, {submitted: boolean}>(getFunctions(app, 'asia-northeast3'), 'submitAnonymousMessage');
  await callable({ ownerUid, blockId, targetUsername, content: content.trim() });
}

export function subscribeToAnonymousMessages(
  ownerUid: string,
  targetUsername: string,
  onMessages: (messages: AnonymousMessage[]) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(query(messagesCollection(ownerUid), where('targetUsername', '==', targetUsername)), (snapshot) => {
    const messages = snapshot.docs.map((item) => ({
      id: item.id,
      blockId: item.data().blockId || '',
      targetUsername: item.data().targetUsername || '',
      content: item.data().content || '',
      isRead: Boolean(item.data().isRead),
      createdAt: item.data().createdAt || null,
    } satisfies AnonymousMessage));
    messages.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    onMessages(messages);
  }, onError);
}

export async function markAnonymousMessageRead(ownerUid: string, id: string): Promise<void> {
  await updateDoc(doc(db, 'users', ownerUid, 'anonymous_messages', id), { isRead: true });
}

export async function deleteAnonymousMessage(ownerUid: string, id: string): Promise<void> {
  await deleteDoc(doc(db, 'users', ownerUid, 'anonymous_messages', id));
}
