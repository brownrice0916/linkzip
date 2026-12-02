const LOCAL_PAYMENT_ORIGINS = new Set([
  "http://localhost:5173",
  "http://localhost:5174",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:5174",
]);

const PRODUCTION_PAYMENT_ORIGINS = new Set([
  "https://linkzip.kr",
  "https://www.linkzip.kr",
]);

interface MarketplacePaymentAccess {
  origin: string;
  marketplaceSettlementEnabled: boolean;
  tossSecretKey: string;
}

/**
 * Real marketplace payments stay behind the settlement-contract switch.
 * Toss' non-charging sandbox may run only on loopback origins. Public LinkZip
 * origins require a live secret and the settlement contract switch.
 */
export const canCreateMarketplaceTossOrder = ({
  origin,
  marketplaceSettlementEnabled,
  tossSecretKey,
}: MarketplacePaymentAccess): boolean => {
  const secretKey = tossSecretKey.trim();
  if (LOCAL_PAYMENT_ORIGINS.has(origin)) return secretKey.startsWith("test_");
  return PRODUCTION_PAYMENT_ORIGINS.has(origin)
    && marketplaceSettlementEnabled
    && secretKey.startsWith("live_");
};

/**
 * Browser-initiated payment endpoints must never let a Toss sandbox key grant
 * paid goods or membership on the public production origin.
 */
export const canUseTossSecretForOrigin = (origin: string, tossSecretKey: string): boolean => {
  const secretKey = tossSecretKey.trim();
  if (LOCAL_PAYMENT_ORIGINS.has(origin)) return secretKey.startsWith("test_");
  return PRODUCTION_PAYMENT_ORIGINS.has(origin) && secretKey.startsWith("live_");
};
