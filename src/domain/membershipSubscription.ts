const validDate = (value: Date) => Number.isFinite(value.getTime());

export const addBillingMonth = (startedAt: Date): Date => {
  if (!validDate(startedAt)) throw new Error('INVALID_BILLING_DATE');
  const next = new Date(startedAt);
  const originalDay = next.getDate();
  next.setDate(1);
  next.setMonth(next.getMonth() + 1);
  const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
  next.setDate(Math.min(originalDay, lastDay));
  return next;
};

export const addBillingYear = (startedAt: Date): Date => {
  if (!validDate(startedAt)) throw new Error('INVALID_BILLING_DATE');
  const next = new Date(startedAt);
  const originalMonth = next.getMonth();
  const originalDay = next.getDate();
  next.setDate(1);
  next.setFullYear(next.getFullYear() + 1);
  next.setMonth(originalMonth);
  const lastDay = new Date(next.getFullYear(), originalMonth + 1, 0).getDate();
  next.setDate(Math.min(originalDay, lastDay));
  return next;
};

export const formatBillingDateKo = (value: Date): string =>
  new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' }).format(value);
