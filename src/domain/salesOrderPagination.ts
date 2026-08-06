export const SALES_ORDER_PAGE_SIZE = 50;

export interface SalesOrderPageSlice<T> {
  items: T[];
  hasMore: boolean;
}

export function sliceSalesOrderPage<T>(items: readonly T[]): SalesOrderPageSlice<T> {
  return {
    items: items.slice(0, SALES_ORDER_PAGE_SIZE),
    hasMore: items.length > SALES_ORDER_PAGE_SIZE,
  };
}

export function mergeSalesOrderPages<T extends { id: string }>(
  current: readonly T[],
  incoming: readonly T[],
): T[] {
  const merged = new Map(current.map((item) => [item.id, item]));
  incoming.forEach((item) => merged.set(item.id, item));
  return Array.from(merged.values());
}
