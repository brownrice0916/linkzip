import { getFunctions, httpsCallable } from 'firebase/functions';
import { app } from '../lib/firebase';
import type { DMAutomationRule } from '../store/useStore';

const functions = getFunctions(app, 'asia-northeast3');

export interface InstagramConnectionStatus {
  connected: boolean;
  hasSavedConnection?: boolean;
  disconnectedReason?: string;
  previousUsername?: string;
  planLocked?: boolean;
  plan?: 'basic' | 'standard' | 'premium';
  monthlyUsage?: number;
  monthlyLimit?: number | null;
  username?: string;
  name?: string;
  profilePictureUrl?: string;
  tokenExpiresAt?: string | null;
  rules?: DMAutomationRule[];
  grantedScopes?: string[];
  subscribedFields?: string[];
  missingScopes?: string[];
  missingWebhookFields?: string[];
  diagnosticError?: string;
}

export interface InstagramMediaItem {
  id: string;
  caption: string;
  mediaType: string;
  mediaUrl: string;
  thumbnailUrl: string;
  permalink: string;
  timestamp: string;
}

export async function startInstagramConnection(profileId: string): Promise<void> {
  const callable = httpsCallable<{ returnOrigin: string; profileId: string }, { authorizationUrl: string }>(
    functions,
    'startInstagramOAuth',
  );
  // Instagram always redirects to the production callback -- the Meta console
  // pins that URI -- so the callback needs to be told where to send the browser
  // once it is done. Anything but linkzip.kr or a loopback address is ignored
  // server-side.
  const result = await callable({ returnOrigin: window.location.origin, profileId });
  if (!result.data.authorizationUrl.startsWith('https://www.instagram.com/')) {
    throw new Error('안전하지 않은 인스타그램 로그인 주소입니다.');
  }
  window.location.assign(result.data.authorizationUrl);
}

export async function getInstagramConnection(profileId: string): Promise<InstagramConnectionStatus> {
  const callable = httpsCallable<{ profileId: string }, InstagramConnectionStatus>(
    functions,
    'getInstagramConnectionStatus',
  );
  return (await callable({ profileId })).data;
}

export async function disconnectInstagramConnection(profileId: string): Promise<void> {
  const callable = httpsCallable<{ profileId: string }, { disconnected: boolean }>(
    functions,
    'disconnectInstagram',
  );
  await callable({ profileId });
}

export async function saveInstagramRules(profileId: string, rules: DMAutomationRule[]): Promise<void> {
  const callable = httpsCallable<
    { profileId: string; rules: DMAutomationRule[] },
    { saved: boolean; count: number }
  >(functions, 'saveInstagramAutomationRules');
  await callable({ profileId, rules });
}

export async function listInstagramMedia(profileId: string): Promise<InstagramMediaItem[]> {
  const callable = httpsCallable<{ profileId: string }, { media: InstagramMediaItem[] }>(
    functions,
    'listInstagramMedia',
  );
  return (await callable({ profileId })).data.media;
}
