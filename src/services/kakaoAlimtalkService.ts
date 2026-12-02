import { getFunctions, httpsCallable } from 'firebase/functions';

import { app } from '../lib/firebase';

const functions = getFunctions(app, 'asia-northeast3');

export interface KakaoAlimtalkConnectionStatus {
  connected: boolean;
  apiKeyMasked?: string;
  senderPhone?: string;
  channelId?: string;
  templateId?: string;
  templateName?: string;
  templateContent?: string;
  templateVariables?: string[];
  automationEvent?: KakaoAlimtalkAutomationEvent;
  variableMapping?: Record<string, string>;
  balance?: number | null;
  connectedAt?: string | null;
}

export type KakaoAlimtalkAutomationEvent =
  | 'disabled'
  | 'customer_data_submitted'
  | 'sales_paid'
  | 'donation_paid';

export interface KakaoAlimtalkConnectionInput {
  apiKey: string;
  apiSecret: string;
  senderPhone: string;
  channelId: string;
  templateId: string;
}

export async function getKakaoAlimtalkConnection(profileId: string): Promise<KakaoAlimtalkConnectionStatus> {
  const callable = httpsCallable<{ profileId: string }, KakaoAlimtalkConnectionStatus>(
    functions,
    'getKakaoAlimtalkConnectionStatus',
  );
  return (await callable({ profileId })).data;
}

export async function connectKakaoAlimtalk(
  profileId: string,
  input: KakaoAlimtalkConnectionInput,
): Promise<KakaoAlimtalkConnectionStatus> {
  const callable = httpsCallable<KakaoAlimtalkConnectionInput & { profileId: string }, KakaoAlimtalkConnectionStatus>(
    functions,
    'connectKakaoAlimtalk',
  );
  return (await callable({ ...input, profileId })).data;
}

export async function disconnectKakaoAlimtalk(profileId: string): Promise<void> {
  const callable = httpsCallable<{ profileId: string }, { disconnected: boolean }>(
    functions,
    'disconnectKakaoAlimtalk',
  );
  await callable({ profileId });
}

export async function sendKakaoAlimtalkTest(
  profileId: string,
  recipientPhone: string,
  variables: Record<string, string>,
): Promise<{ sent: boolean; groupId: string }> {
  const callable = httpsCallable<
    { profileId: string; recipientPhone: string; variables: Record<string, string> },
    { sent: boolean; groupId: string }
  >(functions, 'sendKakaoAlimtalkTest');
  return (await callable({ profileId, recipientPhone, variables })).data;
}

export async function saveKakaoAlimtalkAutomation(
  profileId: string,
  automationEvent: KakaoAlimtalkAutomationEvent,
  variableMapping: Record<string, string>,
): Promise<{ saved: boolean; automationEvent: KakaoAlimtalkAutomationEvent; variableMapping: Record<string, string> }> {
  const callable = httpsCallable<
    { profileId: string; automationEvent: KakaoAlimtalkAutomationEvent; variableMapping: Record<string, string> },
    { saved: boolean; automationEvent: KakaoAlimtalkAutomationEvent; variableMapping: Record<string, string> }
  >(functions, 'saveKakaoAlimtalkAutomation');
  return (await callable({ profileId, automationEvent, variableMapping })).data;
}
