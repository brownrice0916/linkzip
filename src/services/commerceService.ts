import {
  collection,
  documentId,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  startAfter,
  updateDoc,
  doc,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { createE2EOrder, isE2ERuntime } from '../lib/e2eRuntime';
import { SALES_ORDER_PAGE_SIZE, sliceSalesOrderPage } from '../domain/salesOrderPagination';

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
  createdAt: { seconds?: number } | null;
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
  const endpoint = import.meta.env.VITE_TOSS_ORDER_CREATE_URL
    || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/createTossSalesOrder';
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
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
  createdAt: string | null;
  downloadUrl?: string;
  downloadFileName?: string;
  downloadExpiresAt?: string;
  downloadError?: string;
}

export async function lookupSalesOrders(
  ownerUid: string,
  orderNumber: string,
  buyerContact: string,
): Promise<PublicOrderLookupResult[]> {
  const endpoint = import.meta.env.VITE_ORDER_LOOKUP_URL
    || 'https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/lookupSalesOrder';
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ownerUid,
      orderNumber: orderNumber.trim(),
      buyerContact: buyerContact.trim(),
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
  const constraints = [
    where('targetUsername', '==', targetUsername),
    orderBy('createdAt', 'desc'),
    orderBy(documentId(), 'desc'),
    ...(cursor ? [startAfter(cursor)] : []),
    limit(SALES_ORDER_PAGE_SIZE + 1),
  ];
  const snapshot = await getDocs(query(salesOrdersCollection(ownerUid), ...constraints));
  const page = sliceSalesOrderPage(snapshot.docs);
  return {
    orders: page.items.map((item) => ({
      id: item.id,
      ...item.data(),
    })) as SalesOrder[],
    cursor: page.items.at(-1) || null,
    hasMore: page.hasMore,
  };
}

export async function updateSalesOrderStatus(
  ownerUid: string,
  orderId: string,
  status: SalesOrder['status'],
): Promise<void> {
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
  await updateDoc(doc(db, 'users', ownerUid, 'sales_orders', orderId), updates);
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
  onDonations: (donations: DonationRecord[]) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  const donationsQuery = query(publicDonationsCollection(ownerUid), where('blockId', '==', blockId));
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

export async function listBankTransferOrders(includeMemberships = false): Promise<BankTransferOrderSummary[]> {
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
    body: JSON.stringify({ includeMemberships }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.message === 'string' ? payload.message : '계좌이체 주문을 불러오지 못했습니다.');
  return Array.isArray(payload.orders) ? payload.orders as BankTransferOrderSummary[] : [];
}
