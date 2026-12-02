export interface StoredBuyerIdentity {
  buyerUid?: unknown;
  buyerEmail?: unknown;
  buyerEmailNormalized?: unknown;
  buyerContactNormalized?: unknown;
}

export interface OrderLookupIdentity {
  uid?: string;
  email?: string;
  phone?: string;
}

export const normalizeOrderLookupEmail = (value: unknown) =>
  typeof value === "string" ? value.trim().toLowerCase() : "";

export const normalizeOrderLookupPhone = (value: unknown) =>
  typeof value === "string" ? value.replace(/\D/g, "") : "";

export const orderMatchesBuyerIdentity = (
  order: StoredBuyerIdentity,
  identity: OrderLookupIdentity,
) => {
  const storedUid = typeof order.buyerUid === "string" ? order.buyerUid : "";
  const storedEmail = normalizeOrderLookupEmail(order.buyerEmailNormalized || order.buyerEmail);
  const storedPhone = normalizeOrderLookupPhone(order.buyerContactNormalized);
  const uid = typeof identity.uid === "string" ? identity.uid : "";
  const email = normalizeOrderLookupEmail(identity.email);
  const phone = normalizeOrderLookupPhone(identity.phone);

  if (uid) return Boolean(storedUid === uid || (email && storedEmail === email));
  return Boolean(email && phone && storedEmail === email && storedPhone === phone);
};
