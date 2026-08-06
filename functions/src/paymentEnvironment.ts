const LOCAL_PAYMENT_ORIGINS = new Set([
  "http://localhost:5173",
  "http://localhost:5174",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:5174",
]);

interface MarketplacePaymentAccess {
  origin: string;
  marketplaceSettlementEnabled: boolean;
  tossSecretKey: string;
}

/**
 * Real marketplace payments stay behind the settlement-contract switch.
 * Local development may use Toss' non-charging sandbox only when the server
 * is also configured with a test secret key that matches the client key.
 */
export const canCreateMarketplaceTossOrder = ({
  origin,
  marketplaceSettlementEnabled,
  tossSecretKey,
}: MarketplacePaymentAccess): boolean => marketplaceSettlementEnabled || (
  LOCAL_PAYMENT_ORIGINS.has(origin) && tossSecretKey.trim().startsWith("test_")
);
