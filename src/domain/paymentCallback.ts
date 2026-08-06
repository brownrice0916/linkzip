export type TossPaymentKind = 'sales' | 'donation' | 'membership';

export interface TossPaymentCallback {
  paymentKey: string;
  orderId: string;
  amount: number;
}

const orderPatterns: Record<TossPaymentKind, RegExp> = {
  sales: /^LZ-\d{8}-[A-F0-9]{10}$/,
  donation: /^DN-\d{8}-[A-F0-9]{10}$/,
  membership: /^MB-\d{8}-[A-F0-9]{10}$/,
};

export const parseTossPaymentCallback = (
  params: Pick<URLSearchParams, 'get'>,
  kind: TossPaymentKind,
): TossPaymentCallback | null => {
  const paymentKey = (params.get('paymentKey') || '').trim();
  const orderId = (params.get('orderId') || '').trim().toUpperCase();
  const amountText = (params.get('amount') || '').trim();
  const amount = Number(amountText);

  if (!paymentKey || paymentKey.length > 200 || !orderPatterns[kind].test(orderId)) return null;
  if (!/^\d+$/.test(amountText) || !Number.isSafeInteger(amount) || amount <= 0) return null;
  return { paymentKey, orderId, amount };
};
