import {
  collection,
  doc,
  documentId,
  getCountFromServer,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { app, db } from '../lib/firebase';
import { GUESTBOOK_PAGE_SIZE, sliceGuestbookPage } from '../domain/guestbookPagination';

export interface GuestbookEntry {
  id: string;
  targetUsername: string;
  targetOwnerUid: string;
  authorName: string;
  authorUid: string | null;
  content: string;
  isSecret: boolean;
  likes: number;
  isHidden: boolean;
  hasEditPassword: boolean;
  editChallengeId?: string;
  createdAt: { seconds?: number } | null;
  updatedAt?: { seconds?: number } | null;
}

export interface GuestbookReply {
  id: string;
  entryId: string;
  targetUsername: string;
  authorUid: string | null;
  authorPhotoUrl: string | null;
  authorName: string;
  content: string;
  hasEditPassword: boolean;
  editChallengeId?: string;
  createdAt: { seconds?: number } | null;
  updatedAt?: { seconds?: number } | null;
}

export interface GuestbookEntryDraft {
  targetUsername: string;
  targetOwnerUid: string;
  authorName: string;
  authorUid: string | null;
  content: string;
  isSecret: boolean;
  likes: number;
}

export interface GuestbookEntryChanges {
  authorName: string;
  content: string;
  isSecret: boolean;
}

export type GuestbookPageCursor = QueryDocumentSnapshot<DocumentData>;

export interface GuestbookPage<T> {
  items: T[];
  cursor: GuestbookPageCursor | null;
  hasMore: boolean;
}

export function guestbookSubmissionErrorMessage(error: unknown, fallback: string): string {
  if (!error || typeof error !== 'object') return fallback;
  const code = 'code' in error && typeof error.code === 'string' ? error.code : '';
  const message = 'message' in error && typeof error.message === 'string' ? error.message.trim() : '';
  return [
    'functions/invalid-argument',
    'functions/not-found',
    'functions/resource-exhausted',
  ].includes(code) && message ? message : fallback;
}

async function hashGuestbookPassword(entryId: string, password: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${entryId}:${password}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function mapGuestbookEntry(item: QueryDocumentSnapshot<DocumentData>, targetUsername: string): GuestbookEntry {
  const data = item.data();
  return {
    id: item.id,
    targetUsername: data.targetUsername || targetUsername,
    targetOwnerUid: data.targetOwnerUid || '',
    authorName: data.authorName || '익명',
    authorUid: data.authorUid || null,
    content: data.content || '',
    isSecret: Boolean(data.isSecret),
    likes: Number(data.likes || 0),
    isHidden: Boolean(data.isHidden),
    hasEditPassword: Boolean(data.hasEditPassword),
    editChallengeId: data.editChallengeId,
    createdAt: data.createdAt || null,
    updatedAt: data.updatedAt || null,
  };
}

function mapGuestbookReply(item: QueryDocumentSnapshot<DocumentData>): GuestbookReply {
  const data = item.data();
  return {
    id: item.id,
    entryId: data.entryId,
    targetUsername: data.targetUsername,
    authorUid: data.authorUid || null,
    authorPhotoUrl: data.authorPhotoUrl || null,
    authorName: data.authorName || '익명',
    content: data.content || '',
    hasEditPassword: Boolean(data.hasEditPassword),
    editChallengeId: data.editChallengeId,
    createdAt: data.createdAt || null,
    updatedAt: data.updatedAt || null,
  };
}

function createPage<T>(
  documents: QueryDocumentSnapshot<DocumentData>[],
  mapDocument: (document: QueryDocumentSnapshot<DocumentData>) => T,
): GuestbookPage<T> {
  const page = sliceGuestbookPage(documents);
  return {
    items: page.items.map(mapDocument),
    cursor: page.items.at(-1) || null,
    hasMore: page.hasMore,
  };
}

const guestbookQuery = (targetUsername: string, cursor?: GuestbookPageCursor) => query(
  collection(db, 'guestbooks'),
  where('targetUsername', '==', targetUsername),
  orderBy('createdAt', 'desc'),
  orderBy(documentId(), 'desc'),
  ...(cursor ? [startAfter(cursor)] : []),
  limit(GUESTBOOK_PAGE_SIZE),
);

const guestbookRepliesQuery = (targetUsername: string, cursor?: GuestbookPageCursor) => query(
  collection(db, 'guestbookReplies'),
  where('targetUsername', '==', targetUsername),
  orderBy('createdAt', 'desc'),
  orderBy(documentId(), 'desc'),
  ...(cursor ? [startAfter(cursor)] : []),
  limit(GUESTBOOK_PAGE_SIZE),
);

export function subscribeToGuestbookPage(
  targetUsername: string,
  onPage: (page: GuestbookPage<GuestbookEntry>) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(guestbookQuery(targetUsername), (snapshot) => {
    onPage(createPage(snapshot.docs, (item) => mapGuestbookEntry(item, targetUsername)));
  }, onError);
}

export async function fetchNextGuestbookPage(
  targetUsername: string,
  cursor: GuestbookPageCursor,
): Promise<GuestbookPage<GuestbookEntry>> {
  const snapshot = await getDocs(guestbookQuery(targetUsername, cursor));
  return createPage(snapshot.docs, (item) => mapGuestbookEntry(item, targetUsername));
}

export async function getGuestbookEntryCount(targetUsername: string): Promise<number> {
  const snapshot = await getCountFromServer(query(
    collection(db, 'guestbooks'),
    where('targetUsername', '==', targetUsername),
  ));
  return snapshot.data().count;
}

export async function addGuestbookEntry(entry: GuestbookEntryDraft, editPassword?: string): Promise<string> {
  const callable = httpsCallable<{
    targetUsername: string;
    authorName: string;
    content: string;
    isSecret: boolean;
    editPassword?: string;
  }, {id: string}>(getFunctions(app, 'asia-northeast3'), 'submitGuestbookEntry');
  const result = await callable({
    targetUsername: entry.targetUsername,
    authorName: entry.authorName,
    content: entry.content,
    isSecret: entry.isSecret,
    ...(editPassword ? { editPassword } : {}),
  });
  return result.data.id;
}

export async function updateGuestbookEntryAsUser(entryId: string, changes: GuestbookEntryChanges): Promise<void> {
  await updateDoc(doc(db, 'guestbooks', entryId), {
    ...changes,
    updatedAt: serverTimestamp(),
  });
}

export async function updateGuestbookEntryWithPassword(
  entryId: string,
  targetUsername: string,
  password: string,
  changes: GuestbookEntryChanges,
): Promise<void> {
  const challengeRef = doc(collection(db, 'guestbookEditChallenges'));
  const batch = writeBatch(db);
  batch.set(challengeRef, {
    entryId,
    targetUsername,
    passwordHash: await hashGuestbookPassword(entryId, password),
    ...changes,
    createdAt: serverTimestamp(),
  });
  batch.update(doc(db, 'guestbooks', entryId), {
    ...changes,
    editChallengeId: challengeRef.id,
    updatedAt: serverTimestamp(),
  });
  await batch.commit();
}

export async function setGuestbookEntryHidden(entryId: string, isHidden: boolean): Promise<void> {
  await updateDoc(doc(db, 'guestbooks', entryId), {
    isHidden,
    updatedAt: serverTimestamp(),
  });
}

export async function deleteGuestbookEntry(entryId: string, replyIds: string[]): Promise<void> {
  const replySnapshot = await getDocs(query(
    collection(db, 'guestbookReplies'),
    where('entryId', '==', entryId),
  ));
  const allReplyIds = Array.from(new Set([...replyIds, ...replySnapshot.docs.map((item) => item.id)]));
  const firstBatch = writeBatch(db);
  firstBatch.delete(doc(db, 'guestbooks', entryId));
  allReplyIds.slice(0, 499).forEach((replyId) => firstBatch.delete(doc(db, 'guestbookReplies', replyId)));
  await firstBatch.commit();
  for (let offset = 499; offset < allReplyIds.length; offset += 500) {
    const batch = writeBatch(db);
    allReplyIds.slice(offset, offset + 500).forEach((replyId) => batch.delete(doc(db, 'guestbookReplies', replyId)));
    await batch.commit();
  }
}

export async function deleteGuestbookEntryWithPassword(
  entryId: string,
  targetUsername: string,
  password: string,
  replyIds: string[],
): Promise<void> {
  const replySnapshot = await getDocs(query(
    collection(db, 'guestbookReplies'),
    where('entryId', '==', entryId),
  ));
  const allReplyIds = Array.from(new Set([...replyIds, ...replySnapshot.docs.map((item) => item.id)]));
  const firstBatch = writeBatch(db);
  firstBatch.set(doc(db, 'guestbookDeleteChallenges', entryId), {
    entryId,
    targetUsername,
    passwordHash: await hashGuestbookPassword(entryId, password),
    createdAt: serverTimestamp(),
  });
  firstBatch.delete(doc(db, 'guestbooks', entryId));
  firstBatch.delete(doc(db, 'guestbookSecrets', entryId));
  allReplyIds.slice(0, 497).forEach((replyId) => firstBatch.delete(doc(db, 'guestbookReplies', replyId)));
  await firstBatch.commit();
  for (let offset = 497; offset < allReplyIds.length; offset += 500) {
    const batch = writeBatch(db);
    allReplyIds.slice(offset, offset + 500).forEach((replyId) => batch.delete(doc(db, 'guestbookReplies', replyId)));
    await batch.commit();
  }
}

export function subscribeToGuestbookRepliesPage(
  targetUsername: string,
  onPage: (page: GuestbookPage<GuestbookReply>) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(guestbookRepliesQuery(targetUsername), (snapshot) => {
    onPage(createPage(snapshot.docs, mapGuestbookReply));
  }, onError);
}

export async function fetchNextGuestbookRepliesPage(
  targetUsername: string,
  cursor: GuestbookPageCursor,
): Promise<GuestbookPage<GuestbookReply>> {
  const snapshot = await getDocs(guestbookRepliesQuery(targetUsername, cursor));
  return createPage(snapshot.docs, mapGuestbookReply);
}

export async function addGuestbookReply(
  reply: Omit<GuestbookReply, 'id' | 'createdAt' | 'updatedAt' | 'hasEditPassword' | 'editChallengeId'>,
  editPassword?: string,
): Promise<void> {
  const callable = httpsCallable<{
    entryId: string;
    targetUsername: string;
    authorPhotoUrl: string | null;
    authorName: string;
    content: string;
    editPassword?: string;
  }, {id: string}>(getFunctions(app, 'asia-northeast3'), 'submitGuestbookReply');
  await callable({
    entryId: reply.entryId,
    targetUsername: reply.targetUsername,
    authorPhotoUrl: reply.authorPhotoUrl,
    authorName: reply.authorName,
    content: reply.content,
    ...(editPassword ? { editPassword } : {}),
  });
}

export async function updateGuestbookReplyAsUser(
  replyId: string,
  authorName: string,
  content: string,
): Promise<void> {
  await updateDoc(doc(db, 'guestbookReplies', replyId), {
    authorName,
    content,
    updatedAt: serverTimestamp(),
  });
}

export async function updateGuestbookReplyWithPassword(
  replyId: string,
  targetUsername: string,
  password: string,
  authorName: string,
  content: string,
): Promise<void> {
  const challengeRef = doc(collection(db, 'guestbookReplyEditChallenges'));
  const batch = writeBatch(db);
  batch.set(challengeRef, {
    replyId,
    targetUsername,
    passwordHash: await hashGuestbookPassword(replyId, password),
    authorName,
    content,
    createdAt: serverTimestamp(),
  });
  batch.update(doc(db, 'guestbookReplies', replyId), {
    authorName,
    content,
    editChallengeId: challengeRef.id,
    updatedAt: serverTimestamp(),
  });
  await batch.commit();
}

export async function deleteGuestbookReply(replyId: string): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'guestbookReplies', replyId));
  await batch.commit();
}

export async function deleteGuestbookReplyWithPassword(
  replyId: string,
  targetUsername: string,
  password: string,
): Promise<void> {
  const batch = writeBatch(db);
  batch.set(doc(db, 'guestbookReplyDeleteChallenges', replyId), {
    replyId,
    targetUsername,
    passwordHash: await hashGuestbookPassword(replyId, password),
    createdAt: serverTimestamp(),
  });
  batch.delete(doc(db, 'guestbookReplies', replyId));
  batch.delete(doc(db, 'guestbookReplySecrets', replyId));
  await batch.commit();
}

export async function claimLegacyGuestbookReply(
  replyId: string,
  authorUid: string,
  authorPhotoUrl: string | null,
): Promise<void> {
  await updateDoc(doc(db, 'guestbookReplies', replyId), {
    authorUid,
    authorPhotoUrl,
  });
}
