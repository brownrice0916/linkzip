export type SalesOrderView =
  | 'all'
  | 'deposit_reported'
  | 'payment_pending'
  | 'preparing'
  | 'shipping'
  | 'delivered'
  | 'digital_completed'
  | 'cancelled';

export interface SalesOrderWorkflowItem {
  orderNumber: string;
  status: 'pending' | 'paid' | 'cancelled';
  salesType: 'digital_file' | 'product';
  fulfillmentStatus: 'payment_pending' | 'preparing' | 'shipping' | 'delivered';
}

export function resolveSalesOrderView(
  order: SalesOrderWorkflowItem,
  depositReportedOrderNumbers: ReadonlySet<string>,
): Exclude<SalesOrderView, 'all'> {
  if (order.status === 'cancelled') return 'cancelled';
  if (order.status === 'pending') {
    return depositReportedOrderNumbers.has(order.orderNumber) ? 'deposit_reported' : 'payment_pending';
  }
  if (order.salesType === 'digital_file') return 'digital_completed';
  return order.fulfillmentStatus === 'payment_pending' ? 'preparing' : order.fulfillmentStatus;
}

export function matchesSalesOrderView(
  order: SalesOrderWorkflowItem,
  view: SalesOrderView,
  depositReportedOrderNumbers: ReadonlySet<string>,
): boolean {
  if (view === 'all') return true;
  return resolveSalesOrderView(order, depositReportedOrderNumbers) === view;
}

export function countSalesOrdersByView(
  orders: readonly SalesOrderWorkflowItem[],
  view: SalesOrderView,
  depositReportedOrderNumbers: ReadonlySet<string>,
): number {
  return orders.filter((order) => matchesSalesOrderView(order, view, depositReportedOrderNumbers)).length;
}
