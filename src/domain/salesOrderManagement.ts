export type PaymentState = 'pending' | 'paid' | 'cancelled';
export type FulfillmentState = 'payment_pending' | 'preparing' | 'shipping' | 'delivered';
export type AfterSalesState =
  | 'none'
  | 'exchange_requested' | 'exchange_processing' | 'exchange_completed'
  | 'return_requested' | 'return_processing' | 'return_completed'
  | 'refund_requested' | 'refund_processing' | 'refund_completed';

export type OrderFilter = 'all' | 'pending' | 'paid' | 'preparing' | 'shipping' | 'delivered' | 'cancelled' | 'exchange' | 'return' | 'refund';

export interface OrderWorkflowLike {
  status: PaymentState;
  fulfillmentStatus: FulfillmentState;
  salesType: 'digital_file' | 'product';
  afterSalesStatus?: AfterSalesState;
}

export interface OrderStatusHistoryEntry {
  id: string;
  from: string;
  to: string;
  reason: string;
  note?: string;
  actorUid: string;
  actorLabel: string;
  createdAt: string;
}

export const afterSalesLabels: Record<AfterSalesState, string> = {
  none: '요청 없음',
  exchange_requested: '교환 요청', exchange_processing: '교환 처리 중', exchange_completed: '교환 완료',
  return_requested: '반품 요청', return_processing: '반품 처리 중', return_completed: '반품 완료',
  refund_requested: '환불 요청', refund_processing: '환불 처리 중', refund_completed: '환불 완료',
};

export const paymentLabels: Record<PaymentState, string> = {
  pending: '입금 대기', paid: '결제 완료', cancelled: '결제 취소',
};

export const fulfillmentLabels: Record<FulfillmentState, string> = {
  payment_pending: '결제 확인 전', preparing: '상품 준비 중', shipping: '배송 중', delivered: '배송 완료',
};

export function normalizeAfterSalesState(value: unknown): AfterSalesState {
  return typeof value === 'string' && value in afterSalesLabels ? value as AfterSalesState : 'none';
}

export function matchesOrderFilter(order: OrderWorkflowLike, filter: OrderFilter): boolean {
  if (filter === 'all') return true;
  const afterSales = normalizeAfterSalesState(order.afterSalesStatus);
  if (filter === 'exchange') return afterSales.startsWith('exchange_');
  if (filter === 'return') return afterSales.startsWith('return_');
  if (filter === 'refund') return afterSales.startsWith('refund_');
  if (filter === 'pending' || filter === 'paid' || filter === 'cancelled') return order.status === filter;
  return order.salesType === 'product' && order.status === 'paid' && order.fulfillmentStatus === filter;
}

export function canMoveFulfillment(order: OrderWorkflowLike, next: FulfillmentState): boolean {
  if (order.salesType !== 'product' || order.status !== 'paid') return false;
  if (order.fulfillmentStatus === next) return true;
  return (order.fulfillmentStatus === 'payment_pending' && next === 'preparing')
    || (order.fulfillmentStatus === 'preparing' && next === 'shipping')
    || (order.fulfillmentStatus === 'shipping' && next === 'delivered');
}

export function canMoveAfterSales(current: AfterSalesState, next: AfterSalesState): boolean {
  if (current === next) return true;
  const allowed: Record<AfterSalesState, AfterSalesState[]> = {
    none: ['exchange_requested', 'return_requested', 'refund_requested'],
    exchange_requested: ['exchange_processing', 'none'],
    exchange_processing: ['exchange_completed'],
    exchange_completed: [],
    return_requested: ['return_processing', 'none'],
    return_processing: ['return_completed'],
    return_completed: [],
    refund_requested: ['refund_processing', 'none'],
    refund_processing: ['refund_completed'],
    refund_completed: [],
  };
  return allowed[current].includes(next);
}

export function orderPrimaryStatus(order: OrderWorkflowLike): string {
  const afterSales = normalizeAfterSalesState(order.afterSalesStatus);
  if (afterSales !== 'none') return afterSalesLabels[afterSales];
  if (order.status !== 'paid') return paymentLabels[order.status];
  return order.salesType === 'digital_file' ? '파일 전달 완료' : fulfillmentLabels[order.fulfillmentStatus];
}
