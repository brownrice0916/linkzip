import { auth } from '../lib/firebase';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { app } from '../lib/firebase';
import type { MembershipBillingCycle, MembershipPlan } from '../domain/membershipPlans';
import type { BankTransferInstructions } from './commerceService';

const CREATE_MEMBERSHIP_ORDER_URL = import.meta.env.VITE_TOSS_MEMBERSHIP_CREATE_URL
  || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/createTossMembershipOrder';
const CONFIRM_MEMBERSHIP_PAYMENT_URL = import.meta.env.VITE_TOSS_MEMBERSHIP_CONFIRM_URL
  || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/confirmTossMembershipPayment';
const CREATE_MEMBERSHIP_BILLING_AUTH_URL = import.meta.env.VITE_TOSS_MEMBERSHIP_BILLING_AUTH_URL
  || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/createTossMembershipBillingAuthorization';
const CONFIRM_MEMBERSHIP_BILLING_AUTH_URL = import.meta.env.VITE_TOSS_MEMBERSHIP_BILLING_CONFIRM_URL
  || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/confirmTossMembershipBillingAuthorization';
const GET_MEMBERSHIP_SUBSCRIPTION_URL = import.meta.env.VITE_TOSS_MEMBERSHIP_SUBSCRIPTION_URL
  || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/getTossMembershipSubscription';
const CANCEL_MEMBERSHIP_SUBSCRIPTION_URL = import.meta.env.VITE_TOSS_MEMBERSHIP_CANCEL_URL
  || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/cancelTossMembershipSubscription';
const PURCHASE_INSTAGRAM_DM_ADDON_URL = import.meta.env.VITE_TOSS_INSTAGRAM_DM_ADDON_URL
  || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/purchaseInstagramDmAddon';
const INSTAGRAM_DM_ADDON_REQUEST_KEY = 'linkzip_instagram_dm_addon_request';

export interface MembershipPaymentOrder {
  orderNumber: string;
  orderName: string;
  amount: number;
  paymentProvider: 'toss' | 'bank_transfer';
  bankTransfer?: BankTransferInstructions;
}

export interface MembershipPaymentConfirmation {
  planId: MembershipPlan;
  planName: string;
  billingCycle: MembershipBillingCycle;
  amount: number;
  orderNumber: string;
  periodEndsAt: string;
  approvedAt: string | null;
}

export interface MembershipBillingAuthorization {
  customerKey: string;
  amount: number;
}

export interface MembershipBillingConfirmation extends MembershipPaymentConfirmation {
  subscriptionStatus: 'active';
  nextBillingAt: string;
  paymentMethodSummary: string;
}

export interface MembershipSubscription {
  status: 'none' | 'trialing' | 'active' | 'cancel_at_period_end' | 'past_due' | 'canceled' | 'expired';
  planId: MembershipPlan;
  planName: string;
  amount: number;
  billingCycle: MembershipBillingCycle | '';
  periodStartedAt: string | null;
  periodEndsAt: string | null;
  nextBillingAt: string | null;
  cancelAtPeriodEnd: boolean;
  paymentMethodRegistered: boolean;
  paymentMethodSummary: string;
  lastErrorCode: string;
}

export interface InstagramDmAddonPurchase {
  orderNumber: string;
  amount: number;
  addedDeliveries: number;
  expiresAt: string;
}

export async function setOwnAdminMembershipPlan(planId: MembershipPlan) {
  const callable = httpsCallable<{planId: MembershipPlan}, {planId: MembershipPlan; periodEndsAt: string | null}>(
    getFunctions(app, 'asia-northeast3'),
    'setOwnAdminMembershipPlan',
  );
  return (await callable({ planId })).data;
}

export async function startMembershipTrial() {
  const callable = httpsCallable<undefined, {planId: 'premium'; periodEndsAt: string}>(
    getFunctions(app, 'asia-northeast3'),
    'startMembershipTrial',
  );
  return (await callable()).data;
}

async function authenticatedHeaders() {
  const user = auth.currentUser;
  if (!user) throw new Error('로그인 후 플랜을 결제해주세요.');
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${await user.getIdToken()}`,
  };
}

async function parseResponse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({})) as { message?: string } & T;
  if (!response.ok) throw new Error(body.message || '플랜 결제를 처리하지 못했습니다.');
  return body;
}

export async function createMembershipPaymentOrder(
  planId: Exclude<MembershipPlan, 'basic'>,
  billingCycle: MembershipBillingCycle,
  options: { paymentProvider?: 'toss' | 'bank_transfer'; depositorName?: string; buyerContact?: string } = {},
): Promise<MembershipPaymentOrder> {
  const response = await fetch(CREATE_MEMBERSHIP_ORDER_URL, {
    method: 'POST',
    headers: await authenticatedHeaders(),
    body: JSON.stringify({ planId, billingCycle, ...options }),
  });
  return parseResponse(response);
}

export async function confirmTossMembershipPayment(
  paymentKey: string,
  orderId: string,
  amount: number,
): Promise<MembershipPaymentConfirmation> {
  const response = await fetch(CONFIRM_MEMBERSHIP_PAYMENT_URL, {
    method: 'POST',
    headers: await authenticatedHeaders(),
    body: JSON.stringify({ paymentKey, orderId, amount }),
  });
  return parseResponse(response);
}

export async function createMembershipBillingAuthorization(
  planId: Exclude<MembershipPlan, 'basic'>,
  billingCycle: MembershipBillingCycle,
): Promise<MembershipBillingAuthorization> {
  const response = await fetch(CREATE_MEMBERSHIP_BILLING_AUTH_URL, {
    method: 'POST',
    headers: await authenticatedHeaders(),
    body: JSON.stringify({ planId, billingCycle }),
  });
  return parseResponse(response);
}

export async function confirmMembershipBillingAuthorization(
  authKey: string,
  customerKey: string,
): Promise<MembershipBillingConfirmation> {
  const response = await fetch(CONFIRM_MEMBERSHIP_BILLING_AUTH_URL, {
    method: 'POST',
    headers: await authenticatedHeaders(),
    body: JSON.stringify({ authKey, customerKey }),
  });
  return parseResponse(response);
}

export async function getMembershipSubscription(): Promise<MembershipSubscription> {
  const response = await fetch(GET_MEMBERSHIP_SUBSCRIPTION_URL, {
    method: 'POST',
    headers: await authenticatedHeaders(),
    body: '{}',
  });
  return parseResponse(response);
}

export async function cancelMembershipSubscription(): Promise<MembershipSubscription> {
  const response = await fetch(CANCEL_MEMBERSHIP_SUBSCRIPTION_URL, {
    method: 'POST',
    headers: await authenticatedHeaders(),
    body: '{}',
  });
  return parseResponse(response);
}

export async function purchaseInstagramDmAddon(): Promise<InstagramDmAddonPurchase> {
  let requestId = window.sessionStorage.getItem(INSTAGRAM_DM_ADDON_REQUEST_KEY) || '';
  if (!/^[0-9a-f-]{36}$/i.test(requestId)) {
    requestId = crypto.randomUUID();
    window.sessionStorage.setItem(INSTAGRAM_DM_ADDON_REQUEST_KEY, requestId);
  }
  const response = await fetch(PURCHASE_INSTAGRAM_DM_ADDON_URL, {
    method: 'POST',
    headers: await authenticatedHeaders(),
    body: JSON.stringify({ requestId }),
  });
  const result = await parseResponse<InstagramDmAddonPurchase>(response);
  window.sessionStorage.removeItem(INSTAGRAM_DM_ADDON_REQUEST_KEY);
  return result;
}
