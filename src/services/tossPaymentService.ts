import { ANONYMOUS, loadTossPayments } from '@tosspayments/tosspayments-sdk';

const PENDING_TOSS_PAYMENT_KEY = 'linkzip_pending_toss_payment';

export interface PendingTossPayment {
  orderId: string;
  orderName: string;
  amount: number;
  paymentKind: 'sales' | 'donation' | 'membership';
  targetUsername: string;
  startedAt: string;
}

export function getPendingTossPayment(): PendingTossPayment | null {
  if (typeof window === 'undefined') return null;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(PENDING_TOSS_PAYMENT_KEY) || 'null') as PendingTossPayment | null;
    if (!parsed?.orderId || !Number.isSafeInteger(parsed.amount) || parsed.amount < 1) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingTossPayment(orderId?: string): void {
  if (typeof window === 'undefined') return;
  if (orderId && getPendingTossPayment()?.orderId !== orderId) return;
  window.localStorage.removeItem(PENDING_TOSS_PAYMENT_KEY);
}

const PRODUCTION_ORIGINS = new Set(['https://linkzip.kr', 'https://www.linkzip.kr']);

export function isTossClientKeyAllowed(
  key: string,
  origin: string,
  options: { allowProductionTestKey?: boolean } = {},
): boolean {
  const normalized = key.trim();
  let hostname = '';
  try {
    hostname = new URL(origin).hostname;
  } catch {
    return false;
  }
  const isLoopback = hostname === 'localhost' || hostname === '127.0.0.1';
  if (isLoopback) return normalized.startsWith('test_');
  if (PRODUCTION_ORIGINS.has(origin)) {
    return normalized.startsWith('live_')
      || (options.allowProductionTestKey === true && normalized.startsWith('test_'));
  }
  return false;
}

export function isTossBillingReviewModeFor(key: string, origin: string, enabled: boolean): boolean {
  return enabled && PRODUCTION_ORIGINS.has(origin) && key.trim().startsWith('test_');
}

export function shouldEnableTossBillingReviewMode(key: string, explicitlyEnabled: boolean): boolean {
  // A production build that contains a Toss test billing key must remain in
  // non-charging review mode. This survives ordinary rebuilds and turns off
  // automatically as soon as the contract-complete live key is configured.
  return explicitlyEnabled || key.trim().startsWith('test_');
}

const billingReviewModeEnabled = (key: string) => shouldEnableTossBillingReviewMode(
  key,
  import.meta.env.VITE_TOSS_BILLING_REVIEW_MODE === 'true',
);

export function isTossBillingReviewMode(): boolean {
  const configuredKey = import.meta.env.VITE_TOSS_BILLING_CLIENT_KEY?.trim();
  return Boolean(configuredKey && isTossBillingReviewModeFor(configuredKey, currentOrigin(), billingReviewModeEnabled(configuredKey)));
}

const currentOrigin = () => typeof window === 'undefined' ? '' : window.location.origin;

export function isTossPaymentAvailable(): boolean {
  const configuredKey = import.meta.env.VITE_TOSS_CLIENT_KEY?.trim();
  if (configuredKey) return isTossClientKeyAllowed(configuredKey, currentOrigin());
  return false;
}

export function isTossBillingAvailable(): boolean {
  const configuredKey = import.meta.env.VITE_TOSS_BILLING_CLIENT_KEY?.trim();
  if (configuredKey) return isTossClientKeyAllowed(configuredKey, currentOrigin(), {
    allowProductionTestKey: billingReviewModeEnabled(configuredKey),
  });
  return false;
}

function getTossClientKey(): string {
  const configuredKey = import.meta.env.VITE_TOSS_CLIENT_KEY?.trim();
  if (configuredKey && isTossClientKeyAllowed(configuredKey, currentOrigin())) return configuredKey;
  if (configuredKey) throw new Error('현재 사이트 환경과 결제 키가 일치하지 않습니다.');

  throw new Error('결제 설정이 완료되지 않았습니다. 잠시 후 다시 시도해 주세요.');
}

function getTossBillingClientKey(): string {
  const configuredKey = import.meta.env.VITE_TOSS_BILLING_CLIENT_KEY?.trim();
  if (configuredKey && isTossClientKeyAllowed(configuredKey, currentOrigin(), {
    allowProductionTestKey: billingReviewModeEnabled(configuredKey),
  })) return configuredKey;
  if (configuredKey) throw new Error('현재 사이트 환경과 자동결제 키가 일치하지 않습니다.');
  throw new Error('자동결제 설정이 완료되지 않았습니다. 잠시 후 다시 시도해 주세요.');
}

export interface TossPaymentRequest {
  orderId: string;
  orderName: string;
  amount: number;
  customerName: string;
  customerEmail?: string;
  customerMobilePhone?: string;
  targetUsername?: string;
  paymentKind?: 'sales' | 'donation' | 'membership';
}

export interface TossBillingAuthRequest {
  customerKey: string;
  customerName: string;
  customerEmail?: string;
  reviewMode?: boolean;
}

export async function requestTossBillingAuth(request: TossBillingAuthRequest): Promise<void> {
  const tossPayments = await loadTossPayments(getTossBillingClientKey());
  const payment = tossPayments.payment({ customerKey: request.customerKey });
  const reviewQuery = request.reviewMode ? '?review=1' : '';
  await payment.requestBillingAuth({
    method: 'CARD',
    successUrl: `${window.location.origin}/payment/plan/billing/success${reviewQuery}`,
    failUrl: `${window.location.origin}/payment/plan/billing/fail${reviewQuery}`,
    customerName: request.customerName,
    customerEmail: request.customerEmail || undefined,
    // The customer key is created on the server immediately before this call.
    // Opening in the current tab keeps the checkout reliable after that async
    // boundary and avoids iframe/popup restrictions in stricter browsers.
    windowTarget: 'self',
  });
}

export async function requestTossPayment(request: TossPaymentRequest): Promise<void> {
  const tossPayments = await loadTossPayments(getTossClientKey());
  const payment = tossPayments.payment({ customerKey: ANONYMOUS });
  const profileQuery = request.targetUsername ? `?profile=${encodeURIComponent(request.targetUsername)}` : '';
  const paymentPath = request.paymentKind === 'donation'
    ? '/payment/donation'
    : request.paymentKind === 'membership' ? '/payment/plan' : '/payment';

  window.localStorage.setItem(PENDING_TOSS_PAYMENT_KEY, JSON.stringify({
    orderId: request.orderId,
    orderName: request.orderName,
    amount: request.amount,
    paymentKind: request.paymentKind || 'sales',
    targetUsername: request.targetUsername || '',
    startedAt: new Date().toISOString(),
  } satisfies PendingTossPayment));

  await payment.requestPayment({
    method: 'CARD',
    amount: { currency: 'KRW', value: request.amount },
    orderId: request.orderId,
    orderName: request.orderName,
    successUrl: `${window.location.origin}${paymentPath}/success${profileQuery}`,
    failUrl: `${window.location.origin}${paymentPath}/fail${profileQuery}`,
    customerName: request.customerName,
    customerEmail: request.customerEmail || undefined,
    customerMobilePhone: request.customerMobilePhone?.replace(/\D/g, '') || undefined,
    windowTarget: 'self',
    card: {
      useEscrow: false,
      flowMode: 'DEFAULT',
      useCardPoint: false,
      useAppCardOnly: false,
    },
  });
}
