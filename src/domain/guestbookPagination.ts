export const GUESTBOOK_PAGE_SIZE = 20;

export interface GuestbookPageSlice<T> {
  items: T[];
  hasMore: boolean;
}

export function sliceGuestbookPage<T>(items: readonly T[]): GuestbookPageSlice<T> {
  return {
    items: items.slice(0, GUESTBOOK_PAGE_SIZE),
    hasMore: items.length >= GUESTBOOK_PAGE_SIZE,
  };
}

export function mergeGuestbookItems<T extends { id: string }>(
  current: readonly T[],
  incoming: readonly T[],
): T[] {
  const merged = new Map(current.map((item) => [item.id, item]));
  incoming.forEach((item) => merged.set(item.id, item));
  return Array.from(merged.values());
}
