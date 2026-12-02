export type MembershipSubscriptionStatus = "active" | "cancel_at_period_end" | "past_due" | "canceled" | "expired";

export const addBillingMonthUtc = (value: Date): Date => {
  if (!Number.isFinite(value.getTime())) throw new Error("INVALID_BILLING_DATE");
  const next = new Date(value);
  const day = next.getUTCDate();
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next;
};

export const addBillingYearUtc = (value: Date): Date => {
  if (!Number.isFinite(value.getTime())) throw new Error("INVALID_BILLING_DATE");
  const next = new Date(value);
  const month = next.getUTCMonth();
  const day = next.getUTCDate();
  next.setUTCDate(1);
  next.setUTCFullYear(next.getUTCFullYear() + 1);
  next.setUTCMonth(month);
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), month + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next;
};

export const addBillingPeriodUtc = (value: Date, billingCycle: unknown): Date => {
  if (billingCycle === "monthly") return addBillingMonthUtc(value);
  if (billingCycle === "annual") return addBillingYearUtc(value);
  throw new Error("INVALID_BILLING_CYCLE");
};

export const billingCycleId = (uid: string, dueAt: Date): string => {
  const safeUid = uid.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
  return `${safeUid}_${dueAt.getTime()}`;
};

export const shouldRunSubscriptionCharge = (input: {
  billingCycle: unknown;
  status: unknown;
  cancelAtPeriodEnd: unknown;
  billingAttemptAt: Date | null;
  now: Date;
}) => (input.billingCycle === "monthly" || input.billingCycle === "annual")
  && (input.status === "active" || input.status === "past_due")
  && input.cancelAtPeriodEnd !== true
  && input.billingAttemptAt !== null
  && input.billingAttemptAt.getTime() <= input.now.getTime();

export const hasActiveBillingLease = (leaseExpiresAt: Date | null, now: Date) =>
  leaseExpiresAt !== null && leaseExpiresAt.getTime() > now.getTime();
