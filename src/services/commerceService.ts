import {
  collection,
  documentId,
  getDocs,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  startAfter,
  updateDoc,
  doc,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { createE2EOrder, getE2ESalesOrders, isE2ERuntime, updateE2ESalesOrder } from '../lib/e2eRuntime';
import { SALES_ORDER_PAGE_SIZE, sliceSalesOrderPage } from '../domain/salesOrderPagination';
import type { AfterSalesState, OrderStatusHistoryEntry } from '../domain/salesOrderManagement';

export interface BankTransferInstructions {
  bankName: string;
  accountNumber: string;
  accountOwnerName: string;
  depositorName: string;
  expiresAt: string;
}

export interface PaymentOrderResult {
  id?: string;
  orderNumber: string;
  amount: number;
  quantity?: number;
  productAmount?: number;
  shippingFee?: number;
  orderName: string;
  paymentProvider: 'toss' | 'bank_transfer';
  bankTransfer?: BankTransferInstructions;
}

export interface SalesOrder {
  id: string;
  blockId: string;
  targetUsername: string;
  productId: string;
  productName: string;
  amount: number;
  quantity?: number;
  productAmount?: number;
  shippingFee?: number;
  salesType: 'digital_file' | 'product';
  buyerName: string;
  buyerContact: string;
  buyerEmail: string;
  shippingAddress: string;
  postalCode: string;
  orderRequest?: string;
  orderNumber: string;
  buyerContactNormalized: string;
  status: 'pending' | 'paid' | 'cancelled';
  fulfillmentStatus: 'payment_pending' | 'preparing' | 'shipping' | 'delivered';
  carrier: string;
  trackingNumber: string;
  paymentProvider?: 'toss' | 'bank_transfer';
  depositorName?: string;
  paymentMethod?: string;
  platformFeePercent?: number;
  platformFeeAmount?: number;
  sellerNetAmount?: number;
  paidAt?: string | null;
  refundedAmount?: number;
  refundStatus?: 'partially_refunded' | 'refunded';
  afterSalesStatus?: AfterSalesState;
  afterSalesRequest?: {
    type: 'exchange' | 'return' | 'refund';
    reason: string;
    detail?: string;
    attachmentUrls?: string[];
    requestedAt: string;
    sellerResponse?: string;
    completedAt?: string;
  };
  statusHistory?: OrderStatusHistoryEntry[];
  sellerMemo?: string;
  shippedAt?: string | null;
  deliveredAt?: string | null;
  updatedAt?: { seconds?: number } | string | null;
  createdAt: { seconds?: number } | string | null;
}

export interface DonationRecord {
  id: string;
  blockId: string;
  targetUsername: string;
  nickname: string;
  message: string;
  amount: number;
  createdAt: { seconds?: number } | null;
}

export interface TossDonationOrder {
  orderNumber: string;
  amount: number;
  orderName: string;
  paymentProvider?: 'toss' | 'bank_transfer';
  bankTransfer?: BankTransferInstructions;
}

export interface TossDonationConfirmation {
  orderNumber: string;
  amount: number;
  nickname: string;
  targetUsername: string;
}

const salesOrdersCollection = (ownerUid: string) => collection(db, 'users', ownerUid, 'sales_orders');
const publicDonationsCollection = (ownerUid: string) => collection(db, 'users', ownerUid, 'publicDonations');

export async function createSalesOrder(
  ownerUid: string,
  order: Omit<SalesOrder, 'id' | 'orderNumber' | 'buyerContactNormalized' | 'status' | 'fulfillmentStatus' | 'carrier' | 'trackingNumber' | 'createdAt'>,
): Promise<PaymentOrderResult> {
  if (isE2ERuntime) return createE2EOrder(order);
  const user = auth.currentUser;
  const token = user ? await user.getIdToken().catch(() => '') : '';
  const endpoint = import.meta.env.VITE_TOSS_ORDER_CREATE_URL
    || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/createTossSalesOrder';
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ ownerUid, ...order }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.message === 'string' ? payload.message : '결제 주문을 만들지 못했습니다.');
  return {
    id: String(payload.id || ''),
    orderNumber: String(payload.orderNumber || ''),
    amount: Number(payload.amount || 0),
    orderName: String(payload.orderName || order.productName),
    paymentProvider: payload.paymentProvider === 'bank_transfer' ? 'bank_transfer' : 'toss',
    bankTransfer: payload.bankTransfer as BankTransferInstructions | undefined,
  };
}

export interface PublicOrderLookupResult {
  orderNumber: string;
  productName: string;
  amount: number;
  salesType: 'digital_file' | 'product';
  status: SalesOrder['status'];
  fulfillmentStatus: SalesOrder['fulfillmentStatus'];
  carrier: string;
  trackingNumber: string;
  afterSalesStatus?: AfterSalesState;
  afterSalesRequest?: SalesOrder['afterSalesRequest'] | null;
  createdAt: string | null;
  downloadUrl?: string;
  downloadFileName?: string;
  downloadExpiresAt?: string;
  downloadError?: string;
}

export async function requestSalesAftercare(
  ownerUid: string,
  orderNumber: string,
  buyerContact: string,
  request: { type: 'exchange' | 'return' | 'refund'; reason: string; detail?: string },
): Promise<{ afterSalesStatus: AfterSalesState; requestedAt: string }> {
  if (isE2ERuntime) {
    const order = getE2ESalesOrders(ownerUid).find((item: SalesOrder) => item.orderNumber === orderNumber) as SalesOrder | undefined;
    if (!order) throw new Error('주문을 찾을 수 없습니다.');
    const requestedAt = new Date().toISOString();
    const afterSalesStatus = `${request.type}_requested` as AfterSalesState;
    await updateE2ESalesOrder(ownerUid, order.id, { afterSalesStatus, afterSalesRequest: { ...request, requestedAt } });
    return { afterSalesStatus, requestedAt };
  }
  const endpoint = import.meta.env.VITE_SALES_AFTERCARE_URL
    || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/requestSalesAftercare';
  const user = auth.currentUser;
  const token = user ? await user.getIdToken().catch(() => '') : '';
  const response = await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ ownerUid, orderNumber, buyerContact, ...request }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.message === 'string' ? payload.message : '요청을 접수하지 못했습니다.');
  return payload;
}

export interface SalesOrderLookupInput {
  orderNumber?: string;
  buyerContact?: string;
  buyerEmail?: string;
  accountOnly?: boolean;
}

export async function lookupSalesOrders(ownerUid: string, input: SalesOrderLookupInput): Promise<PublicOrderLookupResult[]> {
  if (isE2ERuntime) {
    const normalizedContact = (input.buyerContact || '').replace(/\D/g, '');
    const normalizedEmail = (input.buyerEmail || '').trim().toLowerCase();
    const normalizedOrderNumber = (input.orderNumber || '').trim().toUpperCase();
    return getE2ESalesOrders(ownerUid)
      .filter((order: SalesOrder) => (!normalizedOrderNumber || order.orderNumber === normalizedOrderNumber)
        && (!normalizedContact || order.buyerContact.replace(/\D/g, '') === normalizedContact)
        && (!normalizedEmail || order.buyerEmail.trim().toLowerCase() === normalizedEmail))
      .map((order: SalesOrder) => ({
        orderNumber: order.orderNumber, productName: order.productName, amount: order.amount, salesType: order.salesType,
        status: order.status, fulfillmentStatus: order.fulfillmentStatus, carrier: order.carrier, trackingNumber: order.trackingNumber,
        afterSalesStatus: order.afterSalesStatus || 'none', afterSalesRequest: order.afterSalesRequest || null,
        createdAt: typeof order.createdAt === 'string' ? order.createdAt : null,
      }));
  }
  const endpoint = import.meta.env.VITE_ORDER_LOOKUP_URL
    || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/lookupSalesOrder';
  const user = auth.currentUser;
  const token = user ? await user.getIdToken().catch(() => '') : '';
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({
      ownerUid,
      orderNumber: input.orderNumber?.trim() || '',
      buyerContact: input.buyerContact?.trim() || '',
      buyerEmail: input.buyerEmail?.trim() || '',
      accountOnly: input.accountOnly === true,
    }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.message === 'string' ? payload.message : '주문 정보를 조회하지 못했습니다.');
  return Array.isArray(payload?.orders) ? payload.orders : [];
}

export interface TossPaymentConfirmation {
  orderNumber: string;
  productName: string;
  amount: number;
  method: string;
  approvedAt: string | null;
  targetUsername: string;
  downloadUrl?: string;
  downloadFileName?: string;
  downloadExpiresAt?: string;
  downloadError?: string;
}

export async function confirmTossSalesPayment(
  paymentKey: string,
  orderId: string,
  amount: number,
): Promise<TossPaymentConfirmation> {
  const endpoint = import.meta.env.VITE_TOSS_CONFIRM_URL
    || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/confirmTossSalesPayment';
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paymentKey, orderId, amount }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.message === 'string' ? payload.message : '결제를 승인하지 못했습니다.');
  return payload as TossPaymentConfirmation;
}

export async function refundTossPayment(
  orderNumber: string,
  amount?: number,
  reason = '고객 요청 환불',
): Promise<{orderNumber: string; status: string; refundedAmount: number; remainingAmount: number}> {
  if (isE2ERuntime) {
    const user = (await import('../lib/e2eRuntime')).currentE2EUser();
    const order = user && getE2ESalesOrders(user.uid).find((item: SalesOrder) => item.orderNumber === orderNumber) as SalesOrder | undefined;
    if (!user || !order) throw new Error('주문을 찾을 수 없습니다.');
    const remaining = order.amount - (order.refundedAmount || 0);
    const refundAmount = amount ?? remaining;
    if (!Number.isSafeInteger(refundAmount) || refundAmount < 1 || refundAmount > remaining) throw new Error('환불 금액을 확인해 주세요.');
    const refundedAmount = (order.refundedAmount || 0) + refundAmount;
    await updateE2ESalesOrder(user.uid, order.id, {
      refundedAmount,
      refundStatus: refundedAmount === order.amount ? 'refunded' : 'partially_refunded',
      ...(refundedAmount === order.amount ? { status: 'cancelled' } : {}),
      refundReason: reason,
    });
    return { orderNumber, status: refundedAmount === order.amount ? 'cancelled' : 'paid', refundedAmount, remainingAmount: order.amount - refundedAmount };
  }
  const user = auth.currentUser;
  if (!user) throw new Error('로그인이 필요합니다.');
  const endpoint = import.meta.env.VITE_TOSS_REFUND_URL
    || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/refundTossPayment';
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${await user.getIdToken()}`,
    },
    body: JSON.stringify({ orderNumber, ...(amount === undefined ? {} : { amount }), reason }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.message === 'string' ? payload.message : '환불을 완료하지 못했습니다.');
  return payload;
}

export type SalesOrderPageCursor = QueryDocumentSnapshot<DocumentData>;

export interface SalesOrderPage {
  orders: SalesOrder[];
  cursor: SalesOrderPageCursor | null;
  hasMore: boolean;
}

export async function fetchSalesOrdersPage(
  ownerUid: string,
  targetUsername: string,
  cursor?: SalesOrderPageCursor | null,
): Promise<SalesOrderPage> {
  if (isE2ERuntime) {
    const all = getE2ESalesOrders(ownerUid)
      .filter((order: SalesOrder) => order.targetUsername === targetUsername)
      .sort((a: SalesOrder, b: SalesOrder) => orderTime(b.createdAt) - orderTime(a.createdAt));
    return { orders: all.slice(0, SALES_ORDER_PAGE_SIZE), cursor: null, hasMore: false };
  }
  const constraints = [
    where('targetUsername', '==', targetUsername),
    orderBy('createdAt', 'desc'),
    orderBy(documentId(), 'desc'),
    ...(cursor ? [startAfter(cursor)] : []),
    limit(SALES_ORDER_PAGE_SIZE + 1),
  ];
  let documents: QueryDocumentSnapshot<DocumentData>[];
  try {
    const snapshot = await getDocs(query(salesOrdersCollection(ownerUid), ...constraints));
    documents = snapshot.docs;
  } catch (error) {
    const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : '';
    if (code !== 'failed-precondition' && code !== 'firestore/failed-precondition') throw error;
    const fallback = await getDocs(query(salesOrdersCollection(ownerUid), where('targetUsername', '==', targetUsername)));
    const sorted = [...fallback.docs].sort((a, b) => {
      const aSeconds = Number(a.data().createdAt?.seconds || 0);
      const bSeconds = Number(b.data().createdAt?.seconds || 0);
      return bSeconds - aSeconds || b.id.localeCompare(a.id);
    });
    const startIndex = cursor ? Math.max(0, sorted.findIndex((item) => item.id === cursor.id) + 1) : 0;
    documents = sorted.slice(startIndex, startIndex + SALES_ORDER_PAGE_SIZE + 1);
  }
  const page = sliceSalesOrderPage(documents);
  return {
    orders: page.items.map((item) => ({
      id: item.id,
      ...item.data(),
    })) as SalesOrder[],
    cursor: page.items.at(-1) || null,
    hasMore: page.hasMore,
  };
}

const orderTime = (value: SalesOrder['createdAt']) => {
  if (typeof value === 'string') return Date.parse(value) || 0;
  return (value?.seconds || 0) * 1000;
};

export async function fetchSalesOrder(ownerUid: string, targetUsername: string, orderId: string): Promise<SalesOrder | null> {
  if (isE2ERuntime) {
    return getE2ESalesOrders(ownerUid).find((order: SalesOrder) => order.id === orderId && order.targetUsername === targetUsername) || null;
  }
  const snapshot = await getDoc(doc(db, 'users', ownerUid, 'sales_orders', orderId));
  if (!snapshot.exists() || snapshot.data().targetUsername !== targetUsername) return null;
  return { id: snapshot.id, ...snapshot.data() } as SalesOrder;
}

export type SalesOrderManagementUpdates = Partial<Pick<SalesOrder,
  'fulfillmentStatus' | 'carrier' | 'trackingNumber' | 'afterSalesStatus' | 'afterSalesRequest' | 'sellerMemo' | 'shippedAt' | 'deliveredAt'
>>;

export async function updateSalesOrderManagement(
  ownerUid: string,
  orderId: string,
  expected: Pick<SalesOrder, 'status' | 'fulfillmentStatus'> & { afterSalesStatus?: AfterSalesState },
  updates: SalesOrderManagementUpdates,
  history: OrderStatusHistoryEntry,
): Promise<SalesOrder> {
  if (isE2ERuntime) {
    const current = getE2ESalesOrders(ownerUid).find((order: SalesOrder) => order.id === orderId) as SalesOrder | undefined;
    if (!current) throw new Error('주문을 찾을 수 없습니다.');
    if (current.status !== expected.status || current.fulfillmentStatus !== expected.fulfillmentStatus || (current.afterSalesStatus || 'none') !== (expected.afterSalesStatus || 'none')) {
      throw new Error('다른 화면에서 주문 상태가 변경됐습니다. 새로고침 후 다시 시도해 주세요.');
    }
    return updateE2ESalesOrder(ownerUid, orderId, {
      ...updates,
      statusHistory: [...(current.statusHistory || []), history].slice(-100),
      updatedAt: new Date().toISOString(),
    }) as Promise<SalesOrder>;
  }
  const reference = doc(db, 'users', ownerUid, 'sales_orders', orderId);
  return runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists()) throw new Error('주문을 찾을 수 없습니다.');
    const current = { id: snapshot.id, ...snapshot.data() } as SalesOrder;
    if (current.status !== expected.status || current.fulfillmentStatus !== expected.fulfillmentStatus || (current.afterSalesStatus || 'none') !== (expected.afterSalesStatus || 'none')) {
      throw new Error('다른 화면에서 주문 상태가 변경됐습니다. 새로고침 후 다시 시도해 주세요.');
    }
    const next = {
      ...updates,
      statusHistory: [...(current.statusHistory || []), history].slice(-100),
      updatedAt: serverTimestamp(),
    };
    transaction.update(reference, next);
    return { ...current, ...updates, statusHistory: next.statusHistory };
  });
}

export async function updateSalesOrderStatus(
  ownerUid: string,
  orderId: string,
  status: SalesOrder['status'],
): Promise<void> {
  if (isE2ERuntime) {
    await updateE2ESalesOrder(ownerUid, orderId, { status, ...(status === 'paid' ? { fulfillmentStatus: 'preparing' } : {}) });
    return;
  }
  await updateDoc(doc(db, 'users', ownerUid, 'sales_orders', orderId), {
    status,
    ...(status === 'paid' ? { fulfillmentStatus: 'preparing' } : {}),
  });
}

export async function updateSalesOrderFulfillment(
  ownerUid: string,
  orderId: string,
  updates: Pick<SalesOrder, 'fulfillmentStatus' | 'carrier' | 'trackingNumber'>,
): Promise<void> {
  if (isE2ERuntime) {
    await updateE2ESalesOrder(ownerUid, orderId, updates);
    return;
  }
  await updateDoc(doc(db, 'users', ownerUid, 'sales_orders', orderId), updates);
}

export async function shipSalesOrder(
  ownerUid: string,
  orderId: string,
  carrier: string,
  trackingNumber: string,
  notifyBuyer: boolean,
): Promise<{ notificationStatus: 'skipped' | 'no_email' | 'sent' | 'failed' }> {
  if (isE2ERuntime) {
    await updateE2ESalesOrder(ownerUid, orderId, { fulfillmentStatus: 'shipping', carrier, trackingNumber, shippedAt: new Date().toISOString() });
    return { notificationStatus: notifyBuyer ? 'sent' : 'skipped' };
  }
  const user = auth.currentUser;
  if (!user) throw new Error('로그인이 필요합니다.');
  const endpoint = import.meta.env.VITE_SHIP_SALES_ORDER_URL
    || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/shipSalesOrder';
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
    body: JSON.stringify({ orderId, carrier, trackingNumber, notifyBuyer }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.message === 'string' ? payload.message : '발송 처리에 실패했습니다.');
  return payload;
}

export async function cancelPendingSalesOrder(ownerUid: string, orderId: string): Promise<void> {
  if (isE2ERuntime) {
    await updateE2ESalesOrder(ownerUid, orderId, { status: 'cancelled' });
    return;
  }
  const user = auth.currentUser;
  if (!user) throw new Error('로그인이 필요합니다.');
  const endpoint = import.meta.env.VITE_CANCEL_SALES_ORDER_URL
    || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/cancelSalesOrder';
  const response = await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
    body: JSON.stringify({ orderId }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.message === 'string' ? payload.message : '주문을 취소하지 못했습니다.');
}

export async function completeSalesAftercare(
  ownerUid: string,
  orderId: string,
  nextState: 'return_completed' | 'exchange_completed',
  sellerResponse: string,
): Promise<void> {
  if (isE2ERuntime) {
    const order = getE2ESalesOrders(ownerUid).find((item: SalesOrder) => item.id === orderId) as SalesOrder | undefined;
    await updateE2ESalesOrder(ownerUid, orderId, {
      afterSalesStatus: nextState,
      afterSalesRequest: order?.afterSalesRequest ? { ...order.afterSalesRequest, sellerResponse, completedAt: new Date().toISOString() } : undefined,
    });
    return;
  }
  const user = auth.currentUser;
  if (!user) throw new Error('로그인이 필요합니다.');
  const endpoint = import.meta.env.VITE_COMPLETE_SALES_AFTERCARE_URL
    || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/completeSalesAftercare';
  const response = await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
    body: JSON.stringify({ orderId, nextState, sellerResponse }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.message === 'string' ? payload.message : '요청 완료 처리에 실패했습니다.');
}

export async function createDonationPaymentOrder(
  ownerUid: string,
  donation: Pick<DonationRecord, 'blockId' | 'targetUsername' | 'nickname' | 'message' | 'amount'> & {
    paymentProvider?: 'toss' | 'bank_transfer';
    depositorName?: string;
    buyerContact?: string;
  },
): Promise<TossDonationOrder> {
  const endpoint = import.meta.env.VITE_TOSS_DONATION_CREATE_URL
    || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/createTossDonationOrder';
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ownerUid, ...donation }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.message === 'string' ? payload.message : '후원 결제 정보를 만들지 못했습니다.');
  return payload as TossDonationOrder;
}

export async function confirmTossDonationPayment(
  paymentKey: string,
  orderId: string,
  amount: number,
): Promise<TossDonationConfirmation> {
  const endpoint = import.meta.env.VITE_TOSS_CONFIRM_URL
    || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/confirmTossSalesPayment';
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paymentKey, orderId, amount }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.message === 'string' ? payload.message : '후원 결제를 승인하지 못했습니다.');
  return payload as TossDonationConfirmation;
}

export function subscribeToPublicDonations(
  ownerUid: string,
  blockId: string,
  targetUsername: string,
  onDonations: (donations: DonationRecord[]) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  const donationsQuery = query(publicDonationsCollection(ownerUid), where('blockId', '==', blockId), where('targetUsername', '==', targetUsername));
  return onSnapshot(donationsQuery, (snapshot) => {
    const donations = snapshot.docs.map((item) => ({
      id: item.id,
      ...item.data(),
    })) as DonationRecord[];
    donations.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    onDonations(donations);
  }, onError);
}

export async function manageBankTransferOrder(
  orderNumber: string,
  action: 'confirm' | 'cancel' | 'restore',
): Promise<{ orderNumber: string; status: string; downloadUrl?: string }> {
  if (isE2ERuntime) return { orderNumber, status: action === 'confirm' ? 'PAID' : action === 'cancel' ? 'CANCELLED' : 'WAITING_DEPOSIT' };
  const user = auth.currentUser;
  if (!user) throw new Error('로그인이 필요합니다.');
  const endpoint = import.meta.env.VITE_BANK_TRANSFER_MANAGE_URL
    || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/manageBankTransferOrder';
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${await user.getIdToken()}`,
    },
    body: JSON.stringify({ orderNumber, action }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.message === 'string' ? payload.message : '계좌이체 주문을 처리하지 못했습니다.');
  return payload;
}

export async function reportBankTransferDeposit(
  orderNumber: string,
  buyerContact: string,
): Promise<{ orderNumber: string; status: 'DEPOSIT_REPORTED'; alreadyReported?: boolean }> {
  const endpoint = import.meta.env.VITE_BANK_TRANSFER_REPORT_URL
    || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/reportBankTransferDeposit';
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderNumber, buyerContact }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.message === 'string' ? payload.message : '입금 확인 요청을 접수하지 못했습니다.');
  return payload;
}

export interface BankTransferOrderSummary {
  orderNumber: string;
  kind: 'sales' | 'donation' | 'membership';
  productName: string;
  amount: number;
  status: 'WAITING_DEPOSIT' | 'DEPOSIT_REPORTED' | 'PAID' | 'CANCELLED' | 'EXPIRED';
  depositorName: string;
  buyerContact: string;
  nickname: string;
  message: string;
  planName: string;
  ownerUid: string;
  expiresAt: string | null;
  createdAt: string | null;
}

export async function listBankTransferOrders(includeMemberships = false, targetUsername?: string): Promise<BankTransferOrderSummary[]> {
  if (isE2ERuntime) return [];
  const user = auth.currentUser;
  if (!user) return [];
  const endpoint = import.meta.env.VITE_BANK_TRANSFER_LIST_URL
    || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/listBankTransferOrders';
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${await user.getIdToken()}`,
    },
    body: JSON.stringify({ includeMemberships, ...(targetUsername ? {targetUsername} : {}) }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.message === 'string' ? payload.message : '계좌이체 주문을 불러오지 못했습니다.');
  return Array.isArray(payload.orders) ? payload.orders as BankTransferOrderSummary[] : [];
}
