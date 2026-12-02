import {initializeApp} from "firebase-admin/app";
import {getAuth} from "firebase-admin/auth";
import {FieldValue, Timestamp, getFirestore, type DocumentReference} from "firebase-admin/firestore";
import {getStorage} from "firebase-admin/storage";
import {logger} from "firebase-functions";
import {defineSecret} from "firebase-functions/params";
import {onDocumentCreated, onDocumentUpdated} from "firebase-functions/v2/firestore";
import {HttpsError, onCall, onRequest} from "firebase-functions/v2/https";
import {onSchedule} from "firebase-functions/v2/scheduler";
import {onObjectFinalized} from "firebase-functions/v2/storage";
import {createHash, randomBytes, randomInt, randomUUID, timingSafeEqual} from "node:crypto";
import type {Request} from "firebase-functions/v2/https";
import type {Response} from "express";

import {
  buildInstagramTemplateText,
  buildReplyText,
  decryptSecret,
  deliveryId,
  describeInstagramWebhookPayload,
  encryptSecret,
  extractInstagramInboundEvents,
  followerGateQuickReplyPayload,
  followerGateRuleId,
  hashOAuthState,
  isConfirmedInstagramFollower,
  latestConnectedInstagramConnectionIndex,
  matchingRule,
  normalizeAutomationRules,
  randomOAuthState,
  type EncryptedSecret,
  type InstagramAutomationRule,
  type InstagramInboundEvent,
} from "./instagramAutomation.js";

import {profileIdFromRequest, ownsProfile, profileConnectionId, profileDocumentPath, privateProfilePath, privateWorkspaceForUsername} from "./profileScope.js";
import {instagramConnectionId, instagramProfileId, ownsInstagramProfile} from "./instagramProfileScope.js";

import {
  parseSignedRequest,
  verifyMetaSignature,
  verifyWebhookChallenge,
  webhookEventId,
} from "./metaWebhook.js";
import {
  isSolapiResourceId,
  normalizeSolapiPhone,
  parseApprovedSolapiTemplate,
  solapiRequest,
  solapiTemplateVariables,
  SolapiApiError,
} from "./solapi.js";
import {
  INSTAGRAM_PRODUCTION_ORIGIN,
  INSTAGRAM_REDIRECT_URI,
  instagramReturnOrigin,
} from "./instagramRedirect.js";
import {
  generateInviteCode,
  inviteCodeId,
  isSiteAdmin,
  normalizeInviteCode,
} from "./betaAccess.js";
import {canCreateMarketplaceTossOrder, canUseTossSecretForOrigin} from "./paymentEnvironment.js";
import {
  assertPaymentCallbackMatchesOrder,
  decidePaymentReconciliation,
  isTossConfirmationOutcomeUncertain,
  planPaymentRefund,
  providerPaymentMatches,
  tossSecretRoleForPayment,
} from "./paymentOperations.js";
import {advanceFixedWindowRateLimit} from "./requestRateLimit.js";
import {parseCspReportRequestBody, sanitizeCspReportPayload} from "./cspReport.js";
import {
  isNonActionableInjectedBridgeError,
  sanitizeClientErrorPayload,
} from "./clientError.js";
import {toAdminClientErrorDiagnostic, toAdminCspDiagnostic} from "./adminDiagnostics.js";
import {
  OPERATIONAL_EVENT_CODES,
  paymentOperationalEvent,
  summarizeOpenPaymentRecords,
} from "./operationalMonitoring.js";
import {
  hashGuestbookPassword,
  isValidGuestbookPassword,
  normalizeGuestbookText,
} from "./guestbookSubmission.js";
import {shouldRecordPublicAnalyticsEvent} from "./analyticsPolicy.js";
import {addBillingPeriodUtc, billingCycleId, hasActiveBillingLease, shouldRunSubscriptionCharge} from "./membershipBilling.js";
import {isValidFirebaseUid} from "./firebaseUid.js";
import {
  normalizeOrderLookupEmail,
  normalizeOrderLookupPhone,
  orderMatchesBuyerIdentity,
} from "./orderLookupIdentity.js";
import {
  TOSS_PAYOUT_API_ORIGIN,
  basicAuthorization,
  decryptTossPayoutBody,
  encryptTossPayoutBody,
  payoutAmountAfterRefund,
  payoutHoldUntil,
  refPayoutIdFor,
  refSellerIdFor,
  sellerCanReceivePayout,
  verifyTossPayoutWebhook,
} from "./tossPayout.js";
import {
  BETA_LIFETIME_PREMIUM_GRANT,
  BETA_SHARED_FILE_OWNER_DOWNLOADS_PER_DAY,
  BETA_SHARED_FILE_UPLOAD_BYTES_PER_DAY,
  PLAN_ENTITLEMENTS,
  entitlementsForUser,
  instagramDmAddonCreditsForUser,
  isBetaLifetimePremium,
  resolveActiveMembershipPlan,
  sharedFileBytesForUser,
  sharedFileDownloadsPerDayForUser,
  type MembershipPlan,
} from "./planEntitlements.js";

initializeApp();

const db = getFirestore();
const metaWebhookVerifyToken = defineSecret("META_WEBHOOK_VERIFY_TOKEN");
const metaAppSecret = defineSecret("META_APP_SECRET");
const metaInstagramAppId = defineSecret("META_INSTAGRAM_APP_ID");
const metaInstagramAppSecret = defineSecret("META_INSTAGRAM_APP_SECRET");
const metaTokenEncryptionKey = defineSecret("META_TOKEN_ENCRYPTION_KEY");
const tossSecretKey = defineSecret("TOSS_SECRET_KEY");
const tossSalesSecretKey = defineSecret("TOSS_SALES_SECRET_KEY");
const tossAccountVerificationSecretKey = defineSecret("TOSS_ACCOUNT_VERIFICATION_SECRET_KEY");
const tossBillingSecretKey = defineSecret("TOSS_BILLING_SECRET_KEY");
const tossBillingEncryptionKey = defineSecret("TOSS_BILLING_ENCRYPTION_KEY");
const tossPayoutSecretKey = defineSecret("TOSS_PAYOUT_SECRET_KEY");
const tossPayoutSecurityKey = defineSecret("TOSS_PAYOUT_SECURITY_KEY");
const kakaoRestApiKey = defineSecret("KAKAO_REST_API_KEY");
const kakaoClientSecret = defineSecret("KAKAO_CLIENT_SECRET");
const naverClientId = defineSecret("NAVER_CLIENT_ID");
const naverClientSecret = defineSecret("NAVER_CLIENT_SECRET");
const resendApiKey = defineSecret("RESEND_API_KEY");

const tossBankCodes: Record<string, string> = {
  "KB국민은행": "06",
  "신한은행": "88",
  "NH농협은행": "11",
  "카카오뱅크": "90",
  "토스뱅크": "92",
  "우리은행": "20",
  "하나은행": "81",
  "IBK기업은행": "03",
  "새마을금고": "45",
  "우체국": "71",
  "SC제일은행": "23",
};

const betaCallableOptions = {
  region: "asia-northeast3" as const,
  memory: "256MiB" as const,
  timeoutSeconds: 30,
};

// Set ENFORCE_APP_CHECK=true only after the web key is registered and valid
// App Check traffic has been observed. Keeping this deployment switch here
// avoids breaking every public callable during the rollout window.
const publicCallableOptions = {
  region: "asia-northeast3" as const,
  memory: "256MiB" as const,
  timeoutSeconds: 20,
  enforceAppCheck: process.env.ENFORCE_APP_CHECK === "true",
};

const betaLifetimePremiumData = () => ({
  membershipPlan: "premium",
  membershipBillingCycle: "lifetime_beta",
  membershipPeriodEndsAt: null,
  membershipPaymentProvider: "beta_invite",
  membershipGrant: BETA_LIFETIME_PREMIUM_GRANT,
  membershipGrantedAt: FieldValue.serverTimestamp(),
  membershipUpdatedAt: FieldValue.serverTimestamp(),
});

const requireSiteAdmin = (request: {auth?: {token: Record<string, unknown>}}) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
  if (!isSiteAdmin(request.auth.token)) {
    throw new HttpsError("permission-denied", "사이트 관리자만 사용할 수 있습니다.");
  }
};

const serializeTimestamp = (value: unknown): string | null =>
  value instanceof Timestamp ? value.toDate().toISOString() : null;

const instagramRedirectUri = INSTAGRAM_REDIRECT_URI;
const instagramGraphVersion = "v24.0";
const instagramScopes = [
  "instagram_business_basic",
  "instagram_business_manage_messages",
  "instagram_business_manage_comments",
];

const kakaoRedirectUri = "https://linkzip.kr/auth/kakao/callback";
// Firebase Hosting forwards only the specially named `__session` cookie to
// rewritten Cloud Functions. Provider-specific names are stripped before the
// callback reaches the function, so scope the shared name by provider path.
const oauthStateCookieName = "__session";
const kakaoAllowedReturnOrigins = new Set([
  "https://linkzip.kr",
  "https://www.linkzip.kr",
  "http://localhost:5173",
  "http://localhost:5174",
  "http://localhost:5175",
  "http://localhost:5274",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:5174",
  "http://127.0.0.1:5175",
  "http://127.0.0.1:5274",
]);

interface KakaoProfileResponse {
  id?: number | string;
  properties?: {
    nickname?: string;
    profile_image?: string;
  };
  kakao_account?: {
    email?: string;
    is_email_valid?: boolean;
    is_email_verified?: boolean;
    profile?: {
      nickname?: string;
      profile_image_url?: string;
    };
  };
}

const naverRedirectUri = "https://linkzip.kr/auth/naver/callback";

interface NaverProfileResponse {
  resultcode?: string;
  message?: string;
  response?: {
    id?: string;
    email?: string;
    nickname?: string;
    name?: string;
    profile_image?: string;
  };
}

interface InstagramConnection {
  uid: string;
  profileId?: string;
  instagramUserId: string;
  instagramWebhookUserId?: string;
  username: string;
  name: string;
  profilePictureUrl: string;
  accessToken: EncryptedSecret;
  tokenExpiresAt: Timestamp | null;
  rules: InstagramAutomationRule[];
  status: "connected" | "disconnected";
}

const orderLookupOrigins = new Set([
  "https://linkzip.kr",
  "https://www.linkzip.kr",
  "http://localhost:5173",
  "http://localhost:5174",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:5174",
]);

interface PublicSalesProduct {
  id?: unknown;
  name?: unknown;
  price?: unknown;
  discountPrice?: unknown;
  productType?: unknown;
  fileName?: unknown;
  filePath?: unknown;
  stock?: unknown;
  shippingFee?: unknown;
}

interface PublicSalesLink {
  id?: unknown;
  type?: unknown;
  isVisible?: unknown;
  title?: unknown;
  links?: unknown;
  salesConfig?: {
    salesType?: unknown;
    mainText?: unknown;
    products?: unknown;
  };
  donationConfig?: {
    mainText?: unknown;
    minAmount?: unknown;
  };
}

const setPublicPostCors = (request: Request, response: Response) => {
  const origin = request.get("origin") || "";
  if (orderLookupOrigins.has(origin)) response.set("Access-Control-Allow-Origin", origin);
  response.set("Vary", "Origin");
  if (request.method === "OPTIONS") {
    response.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
    response.set("Access-Control-Allow-Methods", "POST");
    response.status(204).send("");
    return false;
  }
  if (request.method !== "POST") {
    response.set("Allow", "POST").status(405).json({message: "Method not allowed"});
    return false;
  }
  if (origin && !orderLookupOrigins.has(origin)) {
    response.status(403).json({message: "허용되지 않은 요청입니다."});
    return false;
  }
  return true;
};

interface PublicRateLimitOptions {
  scope: string;
  subject: string;
  maxRequests: number;
  windowMs: number;
}

const enforcePublicRateLimit = async ({
  scope,
  subject,
  maxRequests,
  windowMs,
}: PublicRateLimitOptions) => {
  const documentId = createHash("sha256").update(`${scope}:${subject}`).digest("hex");
  const rateLimitRef = db.collection("publicRequestRateLimits").doc(documentId);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(rateLimitRef);
    const storedStart = snapshot.data()?.windowStartedAt;
    const decision = advanceFixedWindowRateLimit({
      nowMs: Date.now(),
      windowMs,
      maxRequests,
      windowStartedAtMs: storedStart instanceof Timestamp ? storedStart.toMillis() : 0,
      count: Number(snapshot.data()?.count || 0),
    });
    if (!decision.allowed) return decision;
    transaction.set(rateLimitRef, {
      scope,
      count: decision.count,
      windowStartedAt: Timestamp.fromMillis(decision.windowStartedAtMs),
      expiresAt: Timestamp.fromMillis(decision.windowStartedAtMs + windowMs * 2),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return decision;
  });
};

const requestIpAddress = (request: Request) => cleanString(request.ip || "unknown", 96);

const allowHttpRequestWithinLimit = async (
  request: Request,
  response: Response,
  options: Omit<PublicRateLimitOptions, "subject"> & {subjectSuffix: string},
) => {
  try {
    const decision = await enforcePublicRateLimit({
      scope: options.scope,
      subject: `${requestIpAddress(request)}:${options.subjectSuffix}`,
      maxRequests: options.maxRequests,
      windowMs: options.windowMs,
    });
    if (decision.allowed) return true;
    response.set("Retry-After", String(decision.retryAfterSeconds));
    response.status(429).json({message: "요청이 너무 많습니다. 잠시 후 다시 시도해주세요."});
    return false;
  } catch (error) {
    logger.error("Public request rate limit check failed", {scope: options.scope, error});
    response.status(503).json({message: "요청을 확인하지 못했습니다. 잠시 후 다시 시도해주세요."});
    return false;
  }
};

const findPublicLink = (links: unknown, linkId: string): PublicSalesLink | null => {
  if (!Array.isArray(links)) return null;
  for (const candidate of links) {
    if (!candidate || typeof candidate !== "object") continue;
    const link = candidate as PublicSalesLink;
    if (link.id === linkId) return link;
    const nested = findPublicLink(link.links, linkId);
    if (nested) return nested;
  }
  return null;
};

const findPrivateProfileLinks = (
  userData: FirebaseFirestore.DocumentData | undefined,
  username: string,
): unknown => privateWorkspaceForUsername(userData, username)?.customLinks || [];

const findPrivateStorefrontProduct = (
  userData: FirebaseFirestore.DocumentData | undefined,
  username: string,
  productId: string,
): PublicSalesProduct | undefined => {
  const savedProducts = privateWorkspaceForUsername(userData, username)?.profile?.storefront?.products;
  const products = Array.isArray(savedProducts) ? savedProducts as PublicSalesProduct[] : [];
  return products.find((product) => product?.id === productId);
};

type InventoryOrderData = FirebaseFirestore.DocumentData & {
  ownerUid?: unknown;
  publicProfileId?: unknown;
  targetUsername?: unknown;
  blockId?: unknown;
  productId?: unknown;
  quantity?: unknown;
};

const setProductStockInLinks = (
  links: unknown,
  blockId: string,
  productId: string,
  stock: number,
): {value: unknown; changed: boolean} => {
  if (!Array.isArray(links)) return {value: links, changed: false};
  let changed = false;
  const value = links.map((candidate) => {
    if (!candidate || typeof candidate !== "object") return candidate;
    const link = candidate as FirebaseFirestore.DocumentData;
    let next = link;
    if (link.id === blockId && Array.isArray(link.salesConfig?.products)) {
      const products = link.salesConfig.products.map((product: unknown) => {
        if (!product || typeof product !== "object" || (product as {id?: unknown}).id !== productId) return product;
        changed = true;
        return {...product as Record<string, unknown>, stock};
      });
      next = {...next, salesConfig: {...link.salesConfig, products}};
    }
    const nested = setProductStockInLinks(link.links, blockId, productId, stock);
    if (nested.changed) {
      changed = true;
      next = {...next, links: nested.value};
    }
    return next;
  });
  return {value, changed};
};

const stockFromProfileData = (
  data: FirebaseFirestore.DocumentData | undefined,
  blockId: string,
  productId: string,
): number | null => {
  const storefrontProducts = Array.isArray(data?.profile?.storefront?.products)
    ? data?.profile?.storefront?.products as PublicSalesProduct[]
    : [];
  const storefrontProduct = blockId === `store-${productId}`
    ? storefrontProducts.find((product) => product?.id === productId)
    : undefined;
  const block = findPublicLink(data?.customLinks, blockId);
  const products = Array.isArray(block?.salesConfig?.products)
    ? block?.salesConfig?.products as PublicSalesProduct[]
    : [];
  const product = storefrontProduct || products.find((item) => item?.id === productId);
  return typeof product?.stock === "number" ? Math.max(0, Math.floor(product.stock)) : null;
};

const inventoryProfileUpdates = (
  data: FirebaseFirestore.DocumentData,
  targetUsername: string,
  blockId: string,
  productId: string,
  stock: number,
) => {
  const updateProfile = (profile: FirebaseFirestore.DocumentData | undefined) => {
    if (!profile) return profile;
    const products = Array.isArray(profile.storefront?.products)
      ? profile.storefront.products.map((product: unknown) => product && typeof product === "object" && (product as {id?: unknown}).id === productId
        ? {...product as Record<string, unknown>, stock}
        : product)
      : profile.storefront?.products;
    return products === profile.storefront?.products
      ? profile
      : {...profile, storefront: {...profile.storefront, products}};
  };
  const links = setProductStockInLinks(data.customLinks, blockId, productId, stock);
  const rootMatches = cleanString(data.profile?.username || data.username, 30).toLowerCase() === targetUsername;
  const profileWorkspaces = Array.isArray(data.profileWorkspaces)
    ? data.profileWorkspaces.map((workspace: unknown) => {
      if (!workspace || typeof workspace !== "object") return workspace;
      const value = workspace as FirebaseFirestore.DocumentData;
      if (cleanString(value.profile?.username, 30).toLowerCase() !== targetUsername) return workspace;
      const workspaceLinks = setProductStockInLinks(value.customLinks, blockId, productId, stock);
      return {
        ...value,
        profile: updateProfile(value.profile),
        ...(workspaceLinks.changed ? {customLinks: workspaceLinks.value} : {}),
      };
    })
    : undefined;
  return {
    ...(rootMatches ? {profile: updateProfile(data.profile)} : {}),
    ...(rootMatches && links.changed ? {customLinks: links.value} : {}),
    ...(profileWorkspaces ? {profileWorkspaces} : {}),
    updatedAt: new Date().toISOString(),
  };
};

const adjustReservedInventory = async (
  transaction: FirebaseFirestore.Transaction,
  orderData: InventoryOrderData,
  direction: "reserve" | "restore",
) => {
  const ownerUid = cleanString(orderData.ownerUid, 128);
  const publicProfileId = cleanString(orderData.publicProfileId, 180);
  const targetUsername = cleanString(orderData.targetUsername, 30).toLowerCase();
  const blockId = cleanString(orderData.blockId, 128);
  const productId = cleanString(orderData.productId, 128);
  const quantity = Math.max(1, Math.floor(Number(orderData.quantity) || 1));
  if (!ownerUid || !publicProfileId || !targetUsername || !blockId || !productId) return false;
  const userRef = db.collection("users").doc(ownerUid);
  const publicRef = db.collection("publicProfiles").doc(publicProfileId);
  const [userSnapshot, publicSnapshot] = await Promise.all([
    transaction.get(userRef),
    transaction.get(publicRef),
  ]);
  const currentStock = stockFromProfileData(publicSnapshot.data(), blockId, productId);
  if (currentStock === null) return false;
  if (direction === "reserve" && currentStock < quantity) throw new Error("OUT_OF_STOCK");
  const nextStock = direction === "reserve" ? currentStock - quantity : currentStock + quantity;
  if (userSnapshot.exists) {
    transaction.set(userRef, inventoryProfileUpdates(userSnapshot.data() || {}, targetUsername, blockId, productId, nextStock), {merge: true});
  }
  if (publicSnapshot.exists) {
    transaction.set(publicRef, inventoryProfileUpdates(publicSnapshot.data() || {}, targetUsername, blockId, productId, nextStock), {merge: true});
  }
  return true;
};

const productWithinPlanLimit = (
  links: unknown,
  targetBlockId: string,
  targetProductId: string,
  limit: number | null,
) => {
  if (!Array.isArray(links)) return false;
  let index = 0;
  let allowed = false;
  const visit = (items: unknown[]) => {
    for (const candidate of items) {
      if (!candidate || typeof candidate !== "object") continue;
      const link = candidate as PublicSalesLink;
      if (link.type === "sales" && Array.isArray(link.salesConfig?.products)) {
        for (const product of link.salesConfig.products) {
          if (link.id === targetBlockId && product && typeof product === "object" && (product as {id?: unknown}).id === targetProductId) {
            allowed = limit === null || index < limit;
          }
          index += 1;
        }
      }
      if (Array.isArray(link.links)) visit(link.links);
    }
  };
  visit(links);
  return allowed;
};

const platformFeeFor = (amount: number, percent: number) =>
  Math.floor(amount * percent / 100);

const writePlatformFeeLedger = (
  transaction: FirebaseFirestore.Transaction,
  orderNumber: string,
  ownerUid: string,
  orderData: FirebaseFirestore.DocumentData | undefined,
  provider: "toss" | "bank_transfer",
) => {
  const feeAmount = Number(orderData?.platformFeeAmount || 0);
  const grossAmount = Number(orderData?.amount || 0);
  const sellerNetAmount = Number(orderData?.sellerNetAmount || 0);
  if (!Number.isSafeInteger(grossAmount) || grossAmount < 1
    || !Number.isSafeInteger(sellerNetAmount) || sellerNetAmount < 0) return;
  transaction.set(db.collection("platformFeeLedger").doc(orderNumber), {
    orderNumber,
    ownerUid,
    kind: orderData?.kind === "donation" ? "donation" : "sales",
    sellerPlan: orderData?.sellerPlan || "basic",
    grossAmount,
    platformFeePercent: Number(orderData?.platformFeePercent || 0),
    platformFeeAmount: feeAmount,
    sellerNetAmount,
    paymentProvider: provider,
    collectionStatus: provider === "toss" ? "held_for_settlement" : "receivable",
    payoutStatus: provider === "toss" ? "holding" : "not_applicable",
    payoutEligibleAt: provider === "toss" ? Timestamp.fromMillis(payoutHoldUntil(Date.now())) : null,
    refundedAmount: 0,
    createdAt: FieldValue.serverTimestamp(),
  }, {merge: true});
};

const instagramEntitlementsForUid = async (uid: string) => {
  const userSnapshot = await db.collection("users").doc(uid).get();
  const data = userSnapshot.data();
  const access = entitlementsForUser(data);
  const addonCredits = instagramDmAddonCreditsForUser(data);
  if (addonCredits === 0 || access.entitlements.maxInstagramDeliveriesPerMonth === null) return access;
  return {
    ...access,
    entitlements: {
      ...access.entitlements,
      maxInstagramDeliveriesPerMonth: access.entitlements.maxInstagramDeliveriesPerMonth + addonCredits,
    },
  };
};

export const submitCustomerData = onCall(
  publicCallableOptions,
  async (request) => {
    const ownerUid = cleanString(request.data?.ownerUid, 128);
    const blockId = cleanString(request.data?.data?.blockId, 128);
    const email = cleanString(request.data?.data?.email, 200);
    const phone = cleanString(request.data?.data?.phone, 50);
    const name = cleanString(request.data?.data?.name, 100);
    if (!isValidFirebaseUid(ownerUid) || !blockId || (!email && !phone && !name)) {
      throw new HttpsError("invalid-argument", "제출할 고객 정보를 확인해주세요.");
    }
    const rateLimit = await enforcePublicRateLimit({
      scope: "customer-data-submit",
      subject: `${cleanString(request.rawRequest.ip || "unknown", 96)}:${ownerUid}`,
      maxRequests: 20,
      windowMs: 60 * 60 * 1000,
    });
    if (!rateLimit.allowed) {
      throw new HttpsError("resource-exhausted", "제출 요청이 너무 많습니다. 잠시 후 다시 시도해주세요.");
    }
    const {profileId, data: publicData} = await publicProfileScope(ownerUid, request.data?.targetUsername);
    const form = findPublicLink(publicData.customLinks, blockId);
    const userSnapshot = await db.collection("users").doc(ownerUid).get();
    if (!userSnapshot.exists || form?.type !== "customer_info" || form.isVisible === false) {
      throw new HttpsError("not-found", "고객 정보 수집 양식을 찾을 수 없습니다.");
    }
    const {entitlements} = entitlementsForUser(userSnapshot.data());
    if (!entitlements.canUseCustomerForms) {
      throw new HttpsError("permission-denied", "현재 프로필에서는 고객 정보를 수집할 수 없습니다.");
    }
    const entries = db.doc(privateProfilePath(ownerUid, profileId)).collection("collected_customer_data");
    const countSnapshot = await entries.count().get();
    const usageRef = db.doc(profileDocumentPath("customerDataUsage", ownerUid, profileId));
    const entryRef = entries.doc();
    await db.runTransaction(async (transaction) => {
      const usageSnapshot = await transaction.get(usageRef);
      const count = Math.max(countSnapshot.data().count, Number(usageSnapshot.data()?.count || 0));
      if (count >= entitlements.maxCustomerRecords) {
        throw new HttpsError("resource-exhausted", "이 프로필의 고객 정보 수집 한도에 도달했습니다.");
      }
      transaction.set(usageRef, {
        uid: ownerUid,
        count: count + 1,
        updatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      transaction.set(entryRef, {
        profileId,
        targetUsername: cleanString(publicData.username || publicData.profile?.username, 30),
        blockId,
        email,
        phone,
        name,
        createdAt: FieldValue.serverTimestamp(),
      });
    });
    return {submitted: true};
  },
);

export const submitAnonymousMessage = onCall(
  publicCallableOptions,
  async (request) => {
    const ownerUid = cleanString(request.data?.ownerUid, 128);
    const blockId = cleanString(request.data?.blockId, 128);
    const targetUsername = cleanString(request.data?.targetUsername, 30).toLowerCase();
    const content = cleanString(request.data?.content, 1000);
    if (
      !isValidFirebaseUid(ownerUid) ||
      !blockId ||
      !/^[a-z0-9._-]{3,30}$/.test(targetUsername) ||
      !content
    ) {
      throw new HttpsError("invalid-argument", "메시지 내용을 확인해주세요.");
    }

    const rateLimit = await enforcePublicRateLimit({
      scope: "anonymous-message-submit",
      subject: `${cleanString(request.rawRequest.ip || "unknown", 96)}:${ownerUid}`,
      maxRequests: 5,
      windowMs: 10 * 60 * 1000,
    });
    if (!rateLimit.allowed) {
      throw new HttpsError("resource-exhausted", "메시지를 너무 자주 보냈습니다. 잠시 후 다시 시도해주세요.");
    }

    const usernameSnapshot = await db.collection("usernames").doc(targetUsername).get();
    if (!usernameSnapshot.exists || usernameSnapshot.data()?.uid !== ownerUid) {
      throw new HttpsError("not-found", "익명 메시지 페이지를 찾을 수 없습니다.");
    }
    const publicProfileId = cleanString(usernameSnapshot.data()?.publicProfileId || ownerUid, 256);
    const publicProfileSnapshot = await db.collection("publicProfiles").doc(publicProfileId).get();
    const messageBlock = findPublicLink(publicProfileSnapshot.data()?.customLinks, blockId);
    if (
      !publicProfileSnapshot.exists ||
      publicProfileSnapshot.data()?.planPaused === true ||
      messageBlock?.type !== "anonymous_message" ||
      messageBlock.isVisible === false
    ) {
      throw new HttpsError("not-found", "사용할 수 있는 익명 메시지 블록이 아닙니다.");
    }

    await db.collection("users").doc(ownerUid).collection("anonymous_messages").add({
      blockId,
      targetUsername,
      content,
      isRead: false,
      createdAt: FieldValue.serverTimestamp(),
    });
    return {submitted: true};
  },
);

export const recordPublicAnalytics = onCall(
  publicCallableOptions,
  async (request) => {
    const ownerUid = cleanString(request.data?.ownerUid, 128);
    const eventType = request.data?.eventType === "click" ? "click" :
      request.data?.eventType === "view" ? "view" : "";
    const linkId = cleanString(request.data?.linkId, 128);
    if (
      !isValidFirebaseUid(ownerUid) ||
      !eventType ||
      (eventType === "click" && !linkId)
    ) {
      throw new HttpsError("invalid-argument", "분석 이벤트를 확인해주세요.");
    }

    if (!shouldRecordPublicAnalyticsEvent(ownerUid, request.auth?.uid)) {
      return {recorded: false};
    }

    const rateLimit = await enforcePublicRateLimit({
      scope: "public-analytics",
      subject: `${cleanString(request.rawRequest.ip || "unknown", 96)}:${ownerUid}`,
      maxRequests: 120,
      windowMs: 60 * 60 * 1000,
    });
    if (!rateLimit.allowed) {
      throw new HttpsError("resource-exhausted", "분석 요청이 너무 많습니다.");
    }

    const {profileId, data: publicData} = await publicProfileScope(ownerUid, request.data?.targetUsername);
    if (eventType === "click") {
      const hasLink = Boolean(findPublicLink(publicData.customLinks, linkId))
        || (Array.isArray(publicData.socialLinks) && publicData.socialLinks.some((link) =>
          linkId === `social-${link.id || link.platform}`,
        ));
      if (!hasLink) throw new HttpsError("not-found", "분석할 링크를 찾을 수 없습니다.");
    }
    const analyticsRef = db.doc(profileDocumentPath("analytics", ownerUid, profileId));

    const date = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Seoul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const batch = db.batch();
    const dailyRef = analyticsRef.collection("daily").doc(date);
    if (eventType === "view") {
      batch.set(analyticsRef, {
        pageViews: FieldValue.increment(1),
      }, {merge: true});
      batch.set(dailyRef, {
        date,
        views: FieldValue.increment(1),
        clicks: FieldValue.increment(0),
      }, {merge: true});
    } else {
      batch.set(analyticsRef.collection("links").doc(linkId), {
        linkId,
        clicks: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      batch.set(dailyRef, {
        date,
        views: FieldValue.increment(0),
        clicks: FieldValue.increment(1),
        linkClicks: {[linkId]: FieldValue.increment(1)},
      }, {merge: true});
    }
    await batch.commit();
    return {recorded: true};
  },
);

export const getProfileAnalytics = onCall(
  {region: "asia-northeast3", memory: "256MiB", timeoutSeconds: 20},
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
    const {profileId, userData} = await requireProfile(request.auth.uid, request.data?.profileId);
    const start = cleanString(request.data?.startDate, 10);
    const end = cleanString(request.data?.endDate, 10);
    const cursor = cleanString(request.data?.cursor, 10);
    const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
    if (!validDate(start) || !validDate(end) || (cursor && !validDate(cursor))) {
      throw new HttpsError("invalid-argument", "조회 기간을 확인해주세요.");
    }
    let startDate = start <= end ? start : end;
    const endDate = start <= end ? end : start;
    const {entitlements} = entitlementsForUser(userData);
    if (entitlements.analyticsDays !== null) {
      const earliest = new Date();
      earliest.setUTCDate(earliest.getUTCDate() - entitlements.analyticsDays + 1);
      const dateKey = new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit"}).format(earliest);
      if (startDate < dateKey) startDate = dateKey;
    }
    let query = db.doc(profileDocumentPath("analytics", request.auth.uid, profileId))
      .collection("daily").where("date", ">=", startDate).where("date", "<=", endDate).orderBy("date", "desc");
    if (cursor) query = query.startAfter(cursor);
    const snapshot = await query.limit(31).get();
    const docs = snapshot.docs.slice(0, 30);
    return {
      daily: docs.map((doc) => {
        const data = doc.data();
        return {date: data.date || doc.id, views: Number(data.views || 0), clicks: Number(data.clicks || 0), linkClicks: data.linkClicks || {}};
      }),
      cursor: docs.at(-1)?.data().date || null,
      hasMore: snapshot.size > 30,
    };
  },
);

export const resetProfileAnalytics = onCall(
  {region: "asia-northeast3", memory: "256MiB", timeoutSeconds: 60},
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
    const {profileId} = await requireProfile(request.auth.uid, request.data?.profileId);
    const ref = db.doc(profileDocumentPath("analytics", request.auth.uid, profileId));
    // Primary contains secondary profile subcollections: never recursive-delete it.
    await Promise.all([db.recursiveDelete(ref.collection("daily")), db.recursiveDelete(ref.collection("links"))]);
    await ref.set({pageViews: 0}, {merge: true});
    return {reset: true};
  },
);

export const submitGuestbookEntry = onCall(
  publicCallableOptions,
  async (request) => {
    const targetUsername = normalizeGuestbookText(request.data?.targetUsername, 30).toLowerCase();
    const authorName = normalizeGuestbookText(request.data?.authorName, 50) || "익명";
    const content = normalizeGuestbookText(request.data?.content, 1000);
    const password = typeof request.data?.editPassword === "string" ?
      request.data.editPassword.slice(0, 129) : "";
    const authorUid = request.auth?.uid || null;
    if (!/^[a-z0-9._-]{3,30}$/.test(targetUsername) || !content) {
      throw new HttpsError("invalid-argument", "방명록 내용을 확인해주세요.");
    }
    if (!authorUid && !isValidGuestbookPassword(password)) {
      throw new HttpsError("invalid-argument", "편집 비밀번호는 4자 이상 입력해주세요.");
    }

    const rateLimit = await enforcePublicRateLimit({
      scope: "guestbook-entry-submit",
      subject: `${cleanString(request.rawRequest.ip || "unknown", 96)}:${targetUsername}`,
      maxRequests: 5,
      windowMs: 10 * 60 * 1000,
    });
    if (!rateLimit.allowed) {
      throw new HttpsError("resource-exhausted", "방명록을 너무 자주 작성했습니다. 잠시 후 다시 시도해주세요.");
    }

    const usernameSnapshot = await db.collection("usernames").doc(targetUsername).get();
    const targetOwnerUid = cleanString(usernameSnapshot.data()?.uid, 128);
    const publicProfileId = cleanString(usernameSnapshot.data()?.publicProfileId || targetOwnerUid, 256);
    const publicProfileSnapshot = publicProfileId ?
      await db.collection("publicProfiles").doc(publicProfileId).get() : null;
    if (
      !usernameSnapshot.exists ||
      !targetOwnerUid ||
      !publicProfileSnapshot?.exists ||
      publicProfileSnapshot.data()?.planPaused === true
    ) {
      throw new HttpsError("not-found", "방명록을 찾을 수 없습니다.");
    }

    const tokenName = normalizeGuestbookText(request.auth?.token.name, 50) ||
      normalizeGuestbookText(request.auth?.token.email, 200).split("@")[0];
    const ownerProfileName = normalizeGuestbookText(publicProfileSnapshot.data()?.profile?.name, 50);
    const resolvedAuthorName = authorUid ?
      (authorUid === targetOwnerUid ? ownerProfileName : tokenName) || "로그인 사용자" :
      authorName;

    const entryRef = db.collection("guestbooks").doc();
    const batch = db.batch();
    batch.set(entryRef, {
      targetUsername,
      targetOwnerUid,
      authorName: resolvedAuthorName,
      authorUid,
      content,
      isSecret: request.data?.isSecret === true,
      likes: 0,
      isHidden: false,
      hasEditPassword: !authorUid,
      createdAt: FieldValue.serverTimestamp(),
    });
    if (!authorUid) {
      batch.set(db.collection("guestbookSecrets").doc(entryRef.id), {
        targetUsername,
        passwordHash: hashGuestbookPassword(entryRef.id, password),
        createdAt: FieldValue.serverTimestamp(),
      });
    }
    await batch.commit();
    return {id: entryRef.id};
  },
);

export const submitGuestbookReply = onCall(
  publicCallableOptions,
  async (request) => {
    const entryId = normalizeGuestbookText(request.data?.entryId, 128);
    const targetUsername = normalizeGuestbookText(request.data?.targetUsername, 30).toLowerCase();
    const authorName = normalizeGuestbookText(request.data?.authorName, 50) || "익명";
    const content = normalizeGuestbookText(request.data?.content, 1000);
    const password = typeof request.data?.editPassword === "string" ?
      request.data.editPassword.slice(0, 129) : "";
    const authorUid = request.auth?.uid || null;
    if (!entryId || !/^[a-z0-9._-]{3,30}$/.test(targetUsername) || !content) {
      throw new HttpsError("invalid-argument", "답글 내용을 확인해주세요.");
    }
    if (!authorUid && !isValidGuestbookPassword(password)) {
      throw new HttpsError("invalid-argument", "편집 비밀번호는 4자 이상 입력해주세요.");
    }

    const rateLimit = await enforcePublicRateLimit({
      scope: "guestbook-reply-submit",
      subject: `${cleanString(request.rawRequest.ip || "unknown", 96)}:${targetUsername}`,
      maxRequests: 10,
      windowMs: 10 * 60 * 1000,
    });
    if (!rateLimit.allowed) {
      throw new HttpsError("resource-exhausted", "답글을 너무 자주 작성했습니다. 잠시 후 다시 시도해주세요.");
    }

    const [usernameSnapshot, entrySnapshot] = await Promise.all([
      db.collection("usernames").doc(targetUsername).get(),
      db.collection("guestbooks").doc(entryId).get(),
    ]);
    const targetOwnerUid = cleanString(usernameSnapshot.data()?.uid, 128);
    const publicProfileId = cleanString(usernameSnapshot.data()?.publicProfileId || targetOwnerUid, 256);
    const publicProfileSnapshot = publicProfileId ?
      await db.collection("publicProfiles").doc(publicProfileId).get() : null;
    if (
      !usernameSnapshot.exists ||
      !targetOwnerUid ||
      !publicProfileSnapshot?.exists ||
      publicProfileSnapshot.data()?.planPaused === true ||
      !entrySnapshot.exists ||
      entrySnapshot.data()?.targetUsername !== targetUsername ||
      entrySnapshot.data()?.targetOwnerUid !== targetOwnerUid ||
      entrySnapshot.data()?.isHidden === true
    ) {
      throw new HttpsError("not-found", "답글을 작성할 방명록을 찾을 수 없습니다.");
    }


    const tokenName = normalizeGuestbookText(request.auth?.token.name, 50) ||
      normalizeGuestbookText(request.auth?.token.email, 200).split("@")[0];
    const ownerProfileName = normalizeGuestbookText(publicProfileSnapshot.data()?.profile?.name, 50);
    const resolvedAuthorName = authorUid ?
      (authorUid === targetOwnerUid ? ownerProfileName : tokenName) || "로그인 사용자" :
      authorName;
    const ownerPhotoUrl = normalizeGuestbookText(publicProfileSnapshot.data()?.profile?.avatarUrl, 2000);
    const tokenPhotoUrl = normalizeGuestbookText(request.auth?.token.picture, 2000);
    const resolvedPhotoUrl = authorUid ?
      (authorUid === targetOwnerUid ? ownerPhotoUrl : tokenPhotoUrl) || null : null;

    const replyRef = db.collection("guestbookReplies").doc();
    const batch = db.batch();
    batch.set(replyRef, {
      entryId,
      targetUsername,
      authorUid,
      authorPhotoUrl: resolvedPhotoUrl,
      authorName: resolvedAuthorName,
      content,
      hasEditPassword: !authorUid,
      createdAt: FieldValue.serverTimestamp(),
    });
    if (!authorUid) {
      batch.set(db.collection("guestbookReplySecrets").doc(replyRef.id), {
        targetUsername,
        passwordHash: hashGuestbookPassword(replyRef.id, password),
        createdAt: FieldValue.serverTimestamp(),
      });
    }
    await batch.commit();
    return {id: replyRef.id};
  },
);

export const deleteMyAccount = onCall(
  {
    region: "asia-northeast3",
    memory: "512MiB",
    timeoutSeconds: 120,
    secrets: [tossBillingSecretKey, tossBillingEncryptionKey],
  },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
    const uid = request.auth.uid;
    const authTime = Number(request.auth.token.auth_time || 0) * 1000;
    if (!authTime || Date.now() - authTime > 10 * 60 * 1000) {
      throw new HttpsError("failed-precondition", "보안을 위해 다시 로그인한 뒤 탈퇴해주세요.");
    }

    const subscriptionRef = db.collection("membershipSubscriptions").doc(uid);
    const billingAttempts = await db.collection("membershipBillingAttempts").where("ownerUid", "==", uid).get();
    if (billingAttempts.docs.some((document) => document.data().status === "PROCESSING")) {
      throw new HttpsError("aborted", "확인 중인 자동결제가 있습니다. 결제 결과가 반영된 뒤 다시 탈퇴해주세요.");
    }
    let encryptedBillingKeys: EncryptedSecret[] = [];
    try {
      await db.runTransaction(async (transaction) => {
        const subscription = await transaction.get(subscriptionRef);
        const data = subscription.data();
        if (!subscription.exists || !data) return;
        const leaseExpiresAt = data.billingLeaseExpiresAt instanceof Timestamp ? data.billingLeaseExpiresAt.toMillis() : 0;
        if (leaseExpiresAt > Date.now()) throw new Error("BILLING_IN_PROGRESS");
        encryptedBillingKeys = [data.billingKey, data.pendingBillingKey]
          .filter((value): value is EncryptedSecret => Boolean(value && typeof value === "object"));
        transaction.set(subscriptionRef, {
          status: "canceled",
          cancelAtPeriodEnd: true,
          billingAttemptAt: null,
          accountDeletionStartedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        }, {merge: true});
      });
    } catch (error) {
      if (error instanceof Error && error.message === "BILLING_IN_PROGRESS") {
        throw new HttpsError("aborted", "자동결제를 처리 중입니다. 잠시 후 결제 상태를 확인한 뒤 다시 탈퇴해주세요.");
      }
      throw error;
    }
    for (const encryptedKey of encryptedBillingKeys) {
      let billingKey = "";
      try {
        billingKey = decryptSecret(encryptedKey, tossBillingEncryptionKey.value());
        const tossResponse = await fetch(`https://api.tosspayments.com/v1/billing/${encodeURIComponent(billingKey)}`, {
          method: "DELETE",
          headers: {Authorization: `Basic ${Buffer.from(`${tossBillingSecretKey.value()}:`, "utf8").toString("base64")}`},
          signal: AbortSignal.timeout(30_000),
        });
        if (!tossResponse.ok && tossResponse.status !== 404) throw new Error(`TOSS_BILLING_DELETE_${tossResponse.status}`);
      } catch (error) {
        await subscriptionRef.set({
          billingKeyDeletionPending: true,
          lastErrorCode: error instanceof Error ? cleanString(error.message, 80) : "BILLING_KEY_DELETE_FAILED",
          updatedAt: FieldValue.serverTimestamp(),
        }, {merge: true});
        logger.error("Account deletion stopped because billing key deletion failed", {
          uid,
          error: error instanceof Error ? error.name : "unknown",
        });
        throw new HttpsError("unavailable", "자동결제 해지를 확인하지 못해 탈퇴를 중단했습니다. 잠시 후 다시 시도해주세요.");
      }
    }

    const userRef = db.collection("users").doc(uid);
    const [userSnapshot, usernameSnapshot, publicProfileSnapshot, identitySnapshot, bugReportSnapshot, instagramSnapshot, kakaoSnapshot] = await Promise.all([
      userRef.get(),
      db.collection("usernames").where("uid", "==", uid).get(),
      db.collection("publicProfiles").where("ownerUid", "==", uid).get(),
      db.collection("oauthIdentities").where("uid", "==", uid).get(),
      db.collection("bugReports").where("uid", "==", uid).get(),
      db.collection("instagramConnections").where("uid", "==", uid).get(),
      db.collection("kakaoAlimtalkConnections").where("uid", "==", uid).get(),
    ]);

    const profileIds = new Set<string>([uid]);
    const profileUsernames = new Set<string>();
    const workspaces = Array.isArray(userSnapshot.data()?.profileWorkspaces)
      ? userSnapshot.data()?.profileWorkspaces as Array<{id?: unknown; profile?: {username?: unknown}}>
      : [];
    for (const workspace of workspaces) {
      if (typeof workspace.id === "string" && workspace.id) profileIds.add(`${uid}_${workspace.id}`);
      if (typeof workspace.profile?.username === "string" && workspace.profile.username) {
        profileUsernames.add(workspace.profile.username.trim().toLowerCase());
      }
    }
    const primaryUsername = userSnapshot.data()?.profile?.username;
    if (typeof primaryUsername === "string" && primaryUsername) profileUsernames.add(primaryUsername.trim().toLowerCase());
    usernameSnapshot.docs.forEach((document) => profileUsernames.add(document.id.trim().toLowerCase()));
    publicProfileSnapshot.docs.forEach((document) => profileIds.add(document.id));

    const batch = db.batch();
    usernameSnapshot.docs.forEach((document) => batch.delete(document.ref));
    publicProfileSnapshot.docs.forEach((document) => batch.delete(document.ref));
    identitySnapshot.docs.forEach((document) => batch.delete(document.ref));
    bugReportSnapshot.docs.forEach((document) => batch.delete(document.ref));
    for (const profileId of profileIds) batch.delete(db.collection("publicProfiles").doc(profileId));
    instagramSnapshot.docs.forEach((document) => batch.delete(document.ref));
    kakaoSnapshot.docs.forEach((document) => batch.delete(document.ref));
    batch.delete(db.collection("kakaoAlimtalkConnections").doc(uid));
    batch.delete(db.collection("instagramConnections").doc(uid));
    batch.delete(db.collection("customerDataUsage").doc(uid));
    batch.delete(db.collection("betaMembers").doc(uid));
    batch.delete(subscriptionRef);
    await batch.commit();

    // Guestbook content lives in top-level collections rather than beneath the
    // user document. Remove content owned by or authored by the departing user,
    // together with password/challenge records that would otherwise be orphaned.
    const guestbookQueries: Array<Promise<FirebaseFirestore.QuerySnapshot>> = [
      db.collection("guestbooks").where("targetOwnerUid", "==", uid).get(),
      db.collection("guestbooks").where("authorUid", "==", uid).get(),
      db.collection("guestbookReplies").where("authorUid", "==", uid).get(),
    ];
    for (const username of profileUsernames) {
      guestbookQueries.push(
        db.collection("guestbooks").where("targetUsername", "==", username).get(),
        db.collection("guestbookReplies").where("targetUsername", "==", username).get(),
        db.collection("guestbookEditChallenges").where("targetUsername", "==", username).get(),
        db.collection("guestbookDeleteChallenges").where("targetUsername", "==", username).get(),
        db.collection("guestbookReplyEditChallenges").where("targetUsername", "==", username).get(),
        db.collection("guestbookReplyDeleteChallenges").where("targetUsername", "==", username).get(),
      );
    }
    const guestbookSnapshots = await Promise.all(guestbookQueries);
    const guestbookDocuments = new Map<string, DocumentReference>();
    for (const snapshot of guestbookSnapshots) {
      snapshot.docs.forEach((document) => guestbookDocuments.set(document.ref.path, document.ref));
    }
    for (const document of guestbookDocuments.values()) {
      if (document.parent.id === "guestbooks") {
        const secretRef = db.collection("guestbookSecrets").doc(document.id);
        guestbookDocuments.set(secretRef.path, secretRef);
      }
      if (document.parent.id === "guestbookReplies") {
        const secretRef = db.collection("guestbookReplySecrets").doc(document.id);
        guestbookDocuments.set(secretRef.path, secretRef);
      }
    }
    const guestbookWriter = db.bulkWriter();
    guestbookDocuments.forEach((document) => guestbookWriter.delete(document));
    await guestbookWriter.close();

    await Promise.all([
      db.recursiveDelete(userRef),
      db.recursiveDelete(db.collection("analytics").doc(uid)),
      db.recursiveDelete(db.collection("customerDataUsage").doc(uid)),
    ]);

    const bucket = getStorage().bucket();
    const storagePrefixes = [
      `avatars/${uid}/`,
      `profiles/${uid}/`,
      `thumbnails/${uid}/`,
      `affiliate-products/${uid}/`,
      `shared-files/${uid}/`,
      `digital-products/${uid}/`,
    ];
    await Promise.all(storagePrefixes.map(async (prefix) => {
      try {
        await bucket.deleteFiles({prefix, force: true});
      } catch (error) {
        logger.warn("Account storage cleanup failed", {uid, prefix, error});
        throw error;
      }
    }));

    await getAuth().deleteUser(uid);
    logger.info("Account deletion completed", {uid});
    return {deleted: true};
  },
);

export const listCustomerData = onCall(
  {region: "asia-northeast3", memory: "256MiB", timeoutSeconds: 20},
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
    const {profileId, userData} = await requireProfile(request.auth.uid, request.data?.profileId);
    const {entitlements} = entitlementsForUser(userData);
    const snapshot = await db.doc(privateProfilePath(request.auth.uid, profileId))
      .collection("collected_customer_data")
      .limit(entitlements.maxCustomerRecords)
      .get();
    return {
      records: snapshot.docs.map((document) => {
        const data = document.data();
        return {
          id: document.id,
          blockId: cleanString(data.blockId, 128),
          email: cleanString(data.email, 200),
          phone: cleanString(data.phone, 50),
          name: cleanString(data.name, 100),
          createdAt: data.createdAt instanceof Timestamp
            ? data.createdAt.toDate().toISOString()
            : cleanString(data.createdAt, 64),
        };
      }),
      limit: entitlements.maxCustomerRecords,
      canExport: entitlements.canExportCustomerData,
    };
  },
);

export const removeCustomerData = onCall(
  {region: "asia-northeast3", memory: "256MiB", timeoutSeconds: 20},
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
    const {profileId} = await requireProfile(request.auth.uid, request.data?.profileId);
    const id = cleanString(request.data?.id, 128);
    if (!/^[A-Za-z0-9]{6,128}$/.test(id)) throw new HttpsError("invalid-argument", "삭제할 고객 정보를 확인해주세요.");
    const entryRef = db.doc(privateProfilePath(request.auth.uid, profileId)).collection("collected_customer_data").doc(id);
    const usageRef = db.doc(profileDocumentPath("customerDataUsage", request.auth.uid, profileId));
    await db.runTransaction(async (transaction) => {
      const [entrySnapshot, usageSnapshot] = await Promise.all([
        transaction.get(entryRef),
        transaction.get(usageRef),
      ]);
      if (!entrySnapshot.exists) return;
      transaction.delete(entryRef);
      transaction.set(usageRef, {
        uid: request.auth?.uid,
        count: Math.max(0, Number(usageSnapshot.data()?.count || 1) - 1),
        updatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
    });
    return {removed: true};
  },
);

const requireProfile = async (uid: string, requestedProfileId: unknown) => {
  let profileId: string;
  try {
    profileId = profileIdFromRequest(requestedProfileId);
  } catch (error) {
    throw new HttpsError("invalid-argument", (error as Error).message);
  }
  const snapshot = await db.collection("users").doc(uid).get();
  if (!ownsProfile(snapshot.data(), profileId)) {
    throw new HttpsError("not-found", "프로필을 찾을 수 없습니다. 프로필을 먼저 저장해주세요.");
  }
  return {profileId, userData: snapshot.data()};
};

// Never derive this scope from the account's activeProfileId; another tab can
// change it while OAuth or a data request is still in flight.
const requireInstagramProfile = async (uid: string, requestedProfileId: unknown) => {
  const {profileId} = await requireProfile(uid, requestedProfileId);
  return {profileId, connectionRef: db.collection("instagramConnections").doc(instagramConnectionId(uid, profileId))};
};

const publicProfileScope = async (uid: string, targetUsername: unknown) => {
  const username = cleanString(targetUsername, 30).toLowerCase();
  let profileId = "primary";
  let publicId = `${uid}_primary`;
  if (targetUsername !== undefined) {
    if (!/^[\p{L}\p{N}._-]{3,30}$/u.test(username)) throw new HttpsError("invalid-argument", "프로필 주소를 확인해주세요.");
    const index = await db.collection("usernames").doc(username).get();
    if (!index.exists || index.data()?.uid !== uid) {
      throw new HttpsError("not-found", "공개 프로필을 찾을 수 없습니다.");
    }
    profileId = profileIdFromRequest(index.data()?.profileId);
    publicId = cleanString(index.data()?.publicProfileId || uid, 256);
  }
  let snapshot = await db.collection("publicProfiles").doc(publicId).get();
  if (!snapshot.exists && targetUsername === undefined) {
    snapshot = await db.collection("publicProfiles").doc(uid).get();
  }
  if (!snapshot.exists || snapshot.data()?.ownerUid !== uid || snapshot.data()?.planPaused === true) {
    throw new HttpsError("not-found", "공개 프로필을 찾을 수 없습니다.");
  }
  return {profileId, data: snapshot.data()!};
};

const requireInstagramPlan = async (uid: string) => {
  return instagramEntitlementsForUid(uid);
};

const reserveInstagramDelivery = async (uid: string, monthlyLimit: number | null, profileId: string) => {
  const month = new Date().toISOString().slice(0, 7);
  const usageRef = db.doc(profileDocumentPath("instagramAutomationUsage", `${uid}_${month}`, profileId));
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(usageRef);
    const count = Number(snapshot.data()?.count || 0);
    if (monthlyLimit !== null && count >= monthlyLimit) return false;
    transaction.set(usageRef, {
      uid,
      month,
      count: count + 1,
      ...(monthlyLimit !== null ? {limit: monthlyLimit} : {}),
      updatedAt: FieldValue.serverTimestamp(),
    }, {merge: true});
    return true;
  });
};

const syncProfilePlanVisibility = async (uid: string, plan: MembershipPlan) => {
  const userSnapshot = await db.collection("users").doc(uid).get();
  const workspaces = Array.isArray(userSnapshot.data()?.profileWorkspaces)
    ? userSnapshot.data()?.profileWorkspaces as Array<{id?: unknown}>
    : [];
  if (workspaces.length === 0) return;
  const batch = db.batch();
  const maxProfiles = PLAN_ENTITLEMENTS[plan].maxProfiles;
  workspaces.forEach((workspace, index) => {
    if (typeof workspace.id !== "string") return;
    batch.set(db.collection("publicProfiles").doc(`${uid}_${workspace.id}`), {
      planPaused: index >= maxProfiles,
      forceWatermark: !PLAN_ENTITLEMENTS[plan].canHideBranding,
      planVisibilityUpdatedAt: FieldValue.serverTimestamp(),
    }, {merge: true});
  });
  await batch.commit();
};

// Clients cannot write planPaused/forceWatermark — the rules reject them on
// create — so a profile created from the editor starts without any enforcement
// fields. Stamp them here from the owner's current plan.
export const applyPlanVisibilityOnProfileCreate = onDocumentCreated(
  {region: "asia-northeast3", document: "publicProfiles/{profileId}"},
  async (event) => {
    const created = event.data?.data();
    const ownerUid = created?.ownerUid;
    if (typeof ownerUid !== "string" || !ownerUid) return;
    // syncProfilePlanVisibility itself creates any missing profile document,
    // and those already carry both fields. Skipping them stops the recursion.
    if (created?.planPaused !== undefined && created?.forceWatermark !== undefined) return;

    const userSnapshot = await db.collection("users").doc(ownerUid).get();
    if (!userSnapshot.exists) return;
    await syncProfilePlanVisibility(ownerUid, resolveActiveMembershipPlan(userSnapshot.data()));
  },
);

interface BankTransferAccount {
  bankName: string;
  accountNumber: string;
  accountOwnerName: string;
}

const findVerifiedAccount = (
  userData: FirebaseFirestore.DocumentData | undefined,
  username?: string,
): BankTransferAccount | null => {
  if (!userData) return null;
  const account = username
    ? privateWorkspaceForUsername(userData, username)?.profile?.verifiedAccount
    : userData.profile?.verifiedAccount;
  const bankName = cleanString(account?.bankName, 50);
  const accountNumber = cleanString(account?.accountNumber, 40).replace(/[^0-9-]/g, "");
  const accountOwnerName = cleanString(account?.accountOwnerName, 50);
  if (!bankName || !accountNumber || !accountOwnerName || account?.accountConnected !== true) return null;
  return {bankName, accountNumber, accountOwnerName};
};

const bankTransferExpiresAt = () => Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000);

const bankTransferResponse = (
  account: BankTransferAccount,
  depositorName: string,
  expiresAt: Timestamp,
) => ({
  paymentProvider: "bank_transfer",
  bankTransfer: {
    ...account,
    depositorName,
    expiresAt: expiresAt.toDate().toISOString(),
  },
});

interface TossBankVerificationResponse {
  holderName?: unknown;
  isValid?: unknown;
  code?: unknown;
  message?: unknown;
  entityBody?: {
    holderName?: unknown;
    isValid?: unknown;
  };
  error?: {
    code?: unknown;
    message?: unknown;
  } | null;
}

const requestTossBankVerification = async (
  path: string,
  body: Record<string, string>,
): Promise<TossBankVerificationResponse> => {
  const secretKey = tossAccountVerificationSecretKey.value();
  if (!secretKey) throw new HttpsError("failed-precondition", "토스 계좌인증 키가 설정되지 않았습니다.");
  const authorization = Buffer.from(`${secretKey}:`, "utf8").toString("base64");
  const tossResponse = await fetch(`https://api.tosspayments.com${path}`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${authorization}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const payload = await tossResponse.json().catch(() => ({})) as TossBankVerificationResponse;
  if (tossResponse.ok) return payload;

  const errorCode = cleanString(payload.error?.code ?? payload.code, 100);
  logger.warn("Toss bank account verification failed", {
    status: tossResponse.status,
    code: errorCode,
  });
  if (errorCode === "NOT_AVAILABLE_BANK_ACCOUNT_VERIFICATION") {
    throw new HttpsError("unavailable", "은행 점검 시간입니다. 잠시 후 다시 시도해주세요.");
  }
  if (tossResponse.status === 401 || tossResponse.status === 403) {
    throw new HttpsError("failed-precondition", "토스페이먼츠 계좌인증 서비스 계약 또는 API 키를 확인해주세요.");
  }
  throw new HttpsError(
    "failed-precondition",
    cleanString(payload.error?.message ?? payload.message, 200) || "계좌 정보가 일치하지 않습니다.",
  );
};

export const verifyTossBankAccount = onCall(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 20,
    secrets: [tossAccountVerificationSecretKey],
  },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");

    const bankName = cleanString(request.data?.bankName, 50);
    const bankCode = tossBankCodes[bankName];
    const accountNumber = cleanString(request.data?.accountNumber, 30).replace(/\D/g, "");
    const holderName = cleanString(request.data?.holderName, 50);
    const identityNumber = cleanString(request.data?.identityNumber, 20).replace(/\D/g, "");
    if (!bankCode || !holderName || accountNumber.length < 8 || accountNumber.length > 14) {
      throw new HttpsError("invalid-argument", "은행, 계좌번호, 예금주명을 확인해주세요.");
    }
    if (identityNumber.length !== 6 && identityNumber.length !== 10) {
      throw new HttpsError("invalid-argument", "생년월일 6자리 또는 사업자등록번호 10자리를 입력해주세요.");
    }

    const verification = await requestTossBankVerification("/v2/bank-accounts/verify-holder-real-name", {
      bankCode,
      accountNumber,
      holderName,
      identityNumber,
    });
    if ((verification.entityBody?.isValid ?? verification.isValid) !== true) {
      throw new HttpsError("failed-precondition", "계좌번호와 소유자 정보가 일치하지 않습니다.");
    }
    // verify-holder-real-name validates the submitted holder name and identity
    // together, but its success response only guarantees `isValid: true`.
    // It does not guarantee that a canonical holderName is returned.
    const verifiedHolderName = holderName;

    await db.collection("users").doc(request.auth.uid).set({
      payoutAccountVerification: {
        bankName,
        accountNumber,
        holderName: verifiedHolderName,
        verifiedAt: FieldValue.serverTimestamp(),
      },
    }, {merge: true});

    return {holderName: verifiedHolderName};
  },
);

const sellerVerificationResponse = (data: FirebaseFirestore.DocumentData | undefined) => {
  const verification = data?.sellerVerification || {};
  return {
    status: ["pending", "approved", "rejected"].includes(verification.status)
      ? verification.status
      : "not_submitted",
    sellerType: "individual_creator" as const,
    businessRegistrationNumber: cleanString(verification.businessRegistrationNumber, 10),
    businessName: cleanString(verification.businessName, 100),
    representativeName: cleanString(verification.representativeName, 50),
    businessAddress: cleanString(verification.businessAddress, 300),
    contactPhone: cleanString(verification.contactPhone, 30),
    contactEmail: cleanString(verification.contactEmail, 100),
    mailOrderRegistrationNumber: cleanString(verification.mailOrderRegistrationNumber, 100),
    mailOrderExemptionReason: cleanString(verification.mailOrderExemptionReason, 300),
    bankName: cleanString(verification.bankName, 50),
    accountHolder: cleanString(verification.accountHolder, 50),
    accountNumber: cleanString(verification.accountNumber, 30),
    shippingPolicy: cleanString(verification.shippingPolicy, 1000),
    prohibitedGoodsAgreed: verification.prohibitedGoodsAgreed === true,
    privacyTermsAgreed: verification.privacyTermsAgreed === true,
    sellerTermsAgreed: verification.sellerTermsAgreed === true,
    creatorDigitalOnlyAgreed: verification.creatorDigitalOnlyAgreed === true,
    creatorBusinessTransitionAgreed: verification.creatorBusinessTransitionAgreed === true,
    creatorTaxResponsibilityAgreed: verification.creatorTaxResponsibilityAgreed === true,
    submittedAt: serializeTimestamp(verification.submittedAt),
    reviewedAt: serializeTimestamp(verification.reviewedAt),
    rejectionReason: cleanString(verification.rejectionReason, 300),
  };
};

export const getSellerVerification = onCall(betaCallableOptions, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
  const snapshot = await db.collection("users").doc(request.auth.uid).get();
  const verification = sellerVerificationResponse(snapshot.data());
  const checkoutAvailability = verification.status === "approved" ? "internal" : "external_only";
  const publicProfiles = await db.collection("publicProfiles").where("ownerUid", "==", request.auth.uid).get();
  if (!publicProfiles.empty) {
    const batch = db.batch();
    publicProfiles.docs.forEach((profile) => {
      if (profile.data()?.profile?.storefront) {
        batch.update(profile.ref, {
          "profile.storefront.checkoutAvailability": checkoutAvailability,
          "profile.storefront.sellerVerificationStatus": verification.status,
        });
      }
    });
    await batch.commit();
  }
  return verification;
});

export const submitSellerVerification = onCall(betaCallableOptions, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
  const application = {
    sellerType: "individual_creator" as const,
    businessRegistrationNumber: "",
    businessName: "",
    representativeName: cleanString(request.data?.representativeName, 50),
    businessAddress: "",
    contactPhone: cleanString(request.data?.contactPhone, 30),
    contactEmail: cleanString(request.data?.contactEmail, 100),
    mailOrderRegistrationNumber: "",
    mailOrderExemptionReason: "",
    bankName: cleanString(request.data?.bankName, 50),
    accountHolder: cleanString(request.data?.accountHolder, 50),
    accountNumber: cleanString(request.data?.accountNumber, 30).replace(/\D/g, ""),
    shippingPolicy: cleanString(request.data?.shippingPolicy, 1000),
    prohibitedGoodsAgreed: request.data?.prohibitedGoodsAgreed === true,
    privacyTermsAgreed: request.data?.privacyTermsAgreed === true,
    sellerTermsAgreed: request.data?.sellerTermsAgreed === true,
    creatorDigitalOnlyAgreed: request.data?.creatorDigitalOnlyAgreed === true,
    creatorBusinessTransitionAgreed: request.data?.creatorBusinessTransitionAgreed === true,
    creatorTaxResponsibilityAgreed: request.data?.creatorTaxResponsibilityAgreed === true,
  };
  if (!application.representativeName || !/^\S+@\S+\.\S+$/.test(application.contactEmail)
    || !/^\d{9,15}$/.test(application.contactPhone.replace(/\D/g, ""))
    || !application.bankName || !application.accountHolder || application.accountNumber.length < 8
    || !application.shippingPolicy) {
    throw new HttpsError("invalid-argument", "판매자, 연락처, 정산 및 판매 정책 정보를 모두 확인해주세요.");
  }
  if (!application.creatorDigitalOnlyAgreed
    || !application.creatorBusinessTransitionAgreed || !application.creatorTaxResponsibilityAgreed) {
    throw new HttpsError("failed-precondition", "크리에이터 판매 조건을 모두 확인해주세요.");
  }
  if (!application.prohibitedGoodsAgreed || !application.privacyTermsAgreed || !application.sellerTermsAgreed) {
    throw new HttpsError("failed-precondition", "판매자 필수 동의 항목을 모두 확인해주세요.");
  }
  const ref = db.collection("users").doc(request.auth.uid);
  const current = await ref.get();
  const userData = current.data() || {};
  const verifiedAccount = userData.payoutAccountVerification || {};
  const normalizeAccountHolder = (value: unknown) => cleanString(value, 50).replace(/\s+/g, "").toLocaleLowerCase("ko-KR");
  if (cleanString(verifiedAccount.bankName, 50) !== application.bankName
    || cleanString(verifiedAccount.accountNumber, 30).replace(/\D/g, "") !== application.accountNumber
    || normalizeAccountHolder(verifiedAccount.holderName) !== normalizeAccountHolder(application.accountHolder)) {
    throw new HttpsError("failed-precondition", "정산 계좌의 예금주 인증을 완료해주세요.");
  }
  const approvedSellerFields = {
    sellerName: application.representativeName,
    sellerType: application.sellerType,
    representativeName: application.representativeName,
    businessRegistrationNumber: "",
    businessAddress: "",
    mailOrderRegistrationNumber: "",
    mailOrderExemptionReason: "",
    contactEmail: application.contactEmail,
    contactPhone: application.contactPhone,
    shippingPolicy: application.shippingPolicy,
    checkoutAvailability: "internal",
    sellerVerificationStatus: "approved",
  };
  const profileWorkspaces = Array.isArray(userData.profileWorkspaces)
    ? userData.profileWorkspaces.map((workspace: FirebaseFirestore.DocumentData) => ({
      ...workspace,
      profile: workspace?.profile?.storefront ? {
        ...workspace.profile,
        storefront: {...workspace.profile.storefront, ...approvedSellerFields},
      } : workspace?.profile,
    }))
    : [];
  const batch = db.batch();
  batch.set(ref, {
    sellerVerification: {
      ...application,
      status: "approved",
      submittedAt: FieldValue.serverTimestamp(),
      reviewedAt: FieldValue.serverTimestamp(),
      rejectionReason: FieldValue.delete(),
    },
    ...(userData.tossPayoutSeller?.id ? {tossPayoutSeller: {
      ...userData.tossPayoutSeller,
      needsSync: true,
      updatedAt: FieldValue.serverTimestamp(),
    }} : {}),
    ...(profileWorkspaces.length > 0 ? {profileWorkspaces} : {}),
    ...(userData.profile?.storefront ? {profile: {
      ...userData.profile,
      storefront: {...userData.profile.storefront, ...approvedSellerFields},
    }} : {}),
  }, {merge: true});
  const publicProfiles = await db.collection("publicProfiles").where("ownerUid", "==", request.auth.uid).get();
  publicProfiles.docs.forEach((profile) => {
    if (profile.data()?.profile?.storefront) {
      batch.update(profile.ref, {"profile.storefront": {
        ...profile.data().profile.storefront,
        ...approvedSellerFields,
      }});
    }
  });
  await batch.commit();
  const updated = await ref.get();
  return sellerVerificationResponse(updated.data());
});

const encryptedPayoutResponse = <T>(payload: unknown, securityKey: string): T => {
  const encrypted = typeof payload === "string"
    ? payload
    : cleanString((payload as {data?: unknown} | null)?.data, 20000);
  if (!encrypted) throw new Error("INVALID_ENCRYPTED_PAYOUT_RESPONSE");
  return decryptTossPayoutBody<T>(encrypted, securityKey);
};

const requestEncryptedPayoutApi = async <T>(
  path: string,
  body: unknown,
  secretKey: string,
  securityKey: string,
  idempotencyKey?: string,
): Promise<T> => {
  const encrypted = encryptTossPayoutBody(body, securityKey);
  const tossResponse = await fetch(`${TOSS_PAYOUT_API_ORIGIN}${path}`, {
    method: "POST",
    headers: {
      Authorization: basicAuthorization(secretKey),
      "Content-Type": "application/json",
      "TossPayments-api-security-mode": "ENCRYPTION",
      ...(idempotencyKey ? {"Idempotency-Key": idempotencyKey} : {}),
    },
    body: JSON.stringify({data: encrypted}),
  });
  const raw = await tossResponse.text();
  let parsed: unknown = raw;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Some payout responses can contain the compact JWE as plain text.
  }
  let result: T;
  try {
    result = encryptedPayoutResponse<T>(parsed, securityKey);
  } catch (error) {
    logger.error("Unable to decrypt Toss payout response", {path, status: tossResponse.status, error});
    throw new Error(tossResponse.ok ? "INVALID_PAYOUT_RESPONSE" : "PAYOUT_API_ERROR");
  }
  if (!tossResponse.ok) {
    const apiError = result as {code?: unknown; message?: unknown; error?: {code?: unknown; message?: unknown}};
    const code = cleanString(apiError.error?.code ?? apiError.code, 100) || "PAYOUT_API_ERROR";
    const message = cleanString(apiError.error?.message ?? apiError.message, 300) || "토스 지급대행 요청을 처리하지 못했습니다.";
    const cause = new Error(code);
    Object.assign(cause, {userMessage: message, httpStatus: tossResponse.status});
    throw cause;
  }
  return result;
};

const payoutStatusResponse = async (uid: string) => {
  const userSnapshot = await db.collection("users").doc(uid).get();
  const seller = userSnapshot.data()?.tossPayoutSeller || {};
  const ledgerSnapshot = await db.collection("platformFeeLedger").where("ownerUid", "==", uid).get();
  const summary = {holding: 0, ready: 0, processing: 0, completed: 0, reviewRequired: 0};
  const now = Date.now();
  ledgerSnapshot.docs.forEach((document) => {
    const data = document.data();
    const amount = Number(data.payoutAmount ?? data.sellerNetAmount ?? 0);
    if (!Number.isSafeInteger(amount) || amount < 1) return;
    if (data.payoutStatus === "completed") summary.completed += amount;
    else if (["requested", "in_progress"].includes(data.payoutStatus)) summary.processing += amount;
    else if (data.payoutStatus === "review_required") summary.reviewRequired += amount;
    else if (data.payoutStatus === "holding") {
      const eligibleAt = data.payoutEligibleAt instanceof Timestamp ? data.payoutEligibleAt.toMillis() : Number.POSITIVE_INFINITY;
      if (eligibleAt <= now) summary.ready += amount;
      else summary.holding += amount;
    }
  });
  return {
    configured: seller.id ? true : false,
    sellerId: cleanString(seller.id, 40),
    refSellerId: cleanString(seller.refSellerId, 20),
    status: cleanString(seller.status, 30) || "NOT_REGISTERED",
    needsSync: seller.needsSync === true,
    identityVerificationRequired: seller.status === "APPROVAL_REQUIRED",
    canReceivePayout: sellerCanReceivePayout(seller.status),
    summary,
  };
};

export const getTossPayoutStatus = onCall(betaCallableOptions, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
  return payoutStatusResponse(request.auth.uid);
});

export const registerTossPayoutSeller = onCall(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 30,
    secrets: [tossPayoutSecretKey, tossPayoutSecurityKey],
  },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
    const ref = db.collection("users").doc(request.auth.uid);
    const snapshot = await ref.get();
    const userData = snapshot.data() || {};
    const verification = sellerVerificationResponse(userData);
    if (verification.status !== "approved") {
      throw new HttpsError("failed-precondition", "판매자 정보와 정산 계좌 인증을 먼저 완료해주세요.");
    }
    if (userData.tossPayoutSeller?.id && userData.tossPayoutSeller?.needsSync !== true) {
      return payoutStatusResponse(request.auth.uid);
    }
    if (userData.tossPayoutSeller?.id) {
      throw new HttpsError("failed-precondition", "변경된 판매자 정보는 토스 셀러 수정 연동이 필요합니다. 관리자에게 문의해주세요.");
    }
    const bankCode = tossBankCodes[verification.bankName];
    if (!bankCode) throw new HttpsError("failed-precondition", "지급대행에서 지원하는 정산 은행인지 확인해주세요.");

    type TossSeller = {id?: string; refSellerId?: string; status?: string};
    let response: TossSeller | {entityBody?: TossSeller};
    try {
      response = await requestEncryptedPayoutApi<TossSeller | {entityBody?: TossSeller}>(
        "/v2/sellers",
        {
          refSellerId: refSellerIdFor(request.auth.uid),
          businessType: "INDIVIDUAL",
          individual: {
            name: verification.representativeName,
            email: verification.contactEmail,
            phone: verification.contactPhone.replace(/\D/g, ""),
          },
          account: {
            bankCode,
            accountNumber: verification.accountNumber.replace(/\D/g, ""),
            holderName: verification.accountHolder,
          },
          metadata: {linkzipUid: request.auth.uid},
        },
        tossPayoutSecretKey.value(),
        tossPayoutSecurityKey.value(),
        `seller-${refSellerIdFor(request.auth.uid)}`,
      );
    } catch (error) {
      logger.error("Toss payout seller registration failed", {uid: request.auth.uid, error});
      const message = cleanString((error as {userMessage?: unknown})?.userMessage, 300);
      throw new HttpsError("failed-precondition", message || "지급대행 셀러를 등록하지 못했습니다. 계약과 지급대행 API 키를 확인해주세요.");
    }
    const seller: TossSeller | undefined = "entityBody" in response
      ? response.entityBody
      : response as TossSeller;
    if (!seller?.id || !seller.status) throw new HttpsError("internal", "토스 셀러 등록 결과를 확인하지 못했습니다.");
    await ref.set({
      tossPayoutSeller: {
        id: seller.id,
        refSellerId: seller.refSellerId || refSellerIdFor(request.auth.uid),
        status: seller.status,
        needsSync: false,
        registeredAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
    }, {merge: true});
    return payoutStatusResponse(request.auth.uid);
  },
);

export const requestTossPayoutForOrder = onCall(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 30,
    secrets: [tossPayoutSecretKey, tossPayoutSecurityKey],
  },
  async (request) => {
    requireSiteAdmin(request);
    const orderNumber = cleanString(request.data?.orderNumber, 64).toUpperCase();
    if (!/^LZ-\d{8}-[A-F0-9]{10}$/.test(orderNumber)) throw new HttpsError("invalid-argument", "주문번호를 확인해주세요.");
    const ledgerRef = db.collection("platformFeeLedger").doc(orderNumber);
    const ledgerSnapshot = await ledgerRef.get();
    const ledger = ledgerSnapshot.data();
    if (!ledgerSnapshot.exists || !ledger || ledger.paymentProvider !== "toss" || ledger.kind !== "sales") {
      throw new HttpsError("not-found", "지급 가능한 주문 정산 원장을 찾지 못했습니다.");
    }
    if (!["holding", "failed"].includes(ledger.payoutStatus)) {
      throw new HttpsError("failed-precondition", "이미 지급이 진행됐거나 별도 확인이 필요한 주문입니다.");
    }
    const eligibleAt = ledger.payoutEligibleAt instanceof Timestamp ? ledger.payoutEligibleAt.toMillis() : Number.POSITIVE_INFINITY;
    if (eligibleAt > Date.now()) throw new HttpsError("failed-precondition", "환불 보호기간이 끝난 뒤 지급할 수 있습니다.");
    const ownerUid = cleanString(ledger.ownerUid, 128);
    const sellerSnapshot = await db.collection("users").doc(ownerUid).get();
    const seller = sellerSnapshot.data()?.tossPayoutSeller || {};
    if (!seller.id || !sellerCanReceivePayout(seller.status) || seller.needsSync === true) {
      throw new HttpsError("failed-precondition", "셀러 본인인증과 최신 정산정보 연동을 완료해주세요.");
    }
    let payoutAmount: number;
    try {
      payoutAmount = payoutAmountAfterRefund(
        Number(ledger.sellerNetAmount || 0),
        Number(ledger.grossAmount || 0),
        Number(ledger.refundedAmount || 0),
      );
    } catch {
      throw new HttpsError("failed-precondition", "정산 금액 원장을 확인해주세요.");
    }
    if (payoutAmount < 1) throw new HttpsError("failed-precondition", "지급할 정산금이 없습니다.");
    const refPayoutId = refPayoutIdFor(orderNumber);
    const balanceResponse = await fetch(`${TOSS_PAYOUT_API_ORIGIN}/v2/balances`, {
      headers: {Authorization: basicAuthorization(tossPayoutSecretKey.value())},
    });
    const balancePayload = await balanceResponse.json().catch(() => ({})) as {
      entityBody?: {availableAmount?: {value?: unknown}};
      availableAmount?: {value?: unknown};
      message?: unknown;
    };
    if (!balanceResponse.ok) {
      throw new HttpsError("failed-precondition", cleanString(balancePayload.message, 300) || "토스 정산 잔액을 확인하지 못했습니다.");
    }
    const availableAmount = Number(balancePayload.entityBody?.availableAmount?.value ?? balancePayload.availableAmount?.value ?? 0);
    if (!Number.isSafeInteger(availableAmount) || availableAmount < payoutAmount) {
      throw new HttpsError("failed-precondition", "현재 지급 가능한 토스 정산 잔액이 부족합니다.");
    }
    try {
      await db.runTransaction(async (transaction) => {
        const current = await transaction.get(ledgerRef);
        const data = current.data();
        if (!current.exists || !data || !["holding", "failed"].includes(data.payoutStatus)) {
          throw new Error("PAYOUT_ALREADY_CLAIMED");
        }
        const currentAmount = payoutAmountAfterRefund(
          Number(data.sellerNetAmount || 0),
          Number(data.grossAmount || 0),
          Number(data.refundedAmount || 0),
        );
        if (currentAmount !== payoutAmount || currentAmount < 1) throw new Error("PAYOUT_LEDGER_CHANGED");
        transaction.set(ledgerRef, {
          payoutStatus: "requesting",
          payoutAmount,
          refPayoutId,
          payoutRequestedAt: FieldValue.serverTimestamp(),
        }, {merge: true});
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (code === "PAYOUT_ALREADY_CLAIMED") {
        throw new HttpsError("aborted", "다른 정산 요청이 이미 이 주문을 처리하고 있습니다.");
      }
      if (code === "PAYOUT_LEDGER_CHANGED" || code === "INVALID_PAYOUT_AMOUNTS") {
        throw new HttpsError("failed-precondition", "환불 반영 후 정산 금액이 변경되었습니다. 새로고침 후 다시 확인해주세요.");
      }
      throw error;
    }
    type TossPayout = {id?: string; refPayoutId?: string; status?: string; payoutDate?: string};
    try {
      const response = await requestEncryptedPayoutApi<TossPayout | {entityBody?: {items?: TossPayout[]}}>(
        "/v2/payouts",
        [{
          refPayoutId,
          destination: seller.id,
          scheduleType: "EXPRESS",
          amount: {currency: "KRW", value: payoutAmount},
          transactionDescription: "링크집정산",
          metadata: {orderNumber, ownerUid},
        }],
        tossPayoutSecretKey.value(),
        tossPayoutSecurityKey.value(),
        refPayoutId,
      );
      const payout: TossPayout | undefined = "entityBody" in response
        ? response.entityBody?.items?.[0]
        : response as TossPayout;
      if (!payout?.id || !payout.status) throw new Error("INVALID_PAYOUT_RESPONSE");
      await ledgerRef.set({
        tossPayoutId: payout.id,
        payoutStatus: payout.status === "IN_PROGRESS" ? "in_progress" : "requested",
        payoutProviderStatus: payout.status,
        payoutDate: payout.payoutDate || null,
        payoutUpdatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      return {orderNumber, payoutAmount, status: payout.status};
    } catch (error) {
      await ledgerRef.set({
        payoutStatus: "failed",
        payoutLastError: cleanString((error as {userMessage?: unknown})?.userMessage, 300) || "지급대행 요청 실패",
        payoutUpdatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      throw new HttpsError("failed-precondition", cleanString((error as {userMessage?: unknown})?.userMessage, 300) || "지급대행 요청에 실패했습니다. 원인을 확인한 뒤 같은 주문번호로 다시 시도해주세요.");
    }
  },
);

export const tossPayoutWebhook = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 20,
    invoker: "public",
    secrets: [tossPayoutSecurityKey],
  },
  async (request, response) => {
    if (request.method !== "POST") {
      response.status(405).send("Method Not Allowed");
      return;
    }
    const transmissionTime = cleanString(request.header("tosspayments-webhook-transmission-time"), 100);
    const signature = cleanString(request.header("tosspayments-webhook-signature"), 1000);
    if (!verifyTossPayoutWebhook({
      rawBody: request.rawBody,
      transmissionTime,
      signature,
      hexKey: tossPayoutSecurityKey.value(),
    })) {
      response.status(401).send("Invalid signature");
      return;
    }
    const eventType = cleanString(request.body?.eventType, 40);
    const eventId = cleanString(request.body?.eventId, 100);
    const entity = request.body?.entityBody || {};
    if (!eventId || !["seller.changed", "payout.changed"].includes(eventType)) {
      response.status(400).send("Unsupported event");
      return;
    }
    const eventRef = db.collection("tossPayoutWebhookEvents").doc(eventId);
    if ((await eventRef.get()).exists) {
      response.status(200).send("OK");
      return;
    }
    if (eventType === "seller.changed") {
      const sellerId = cleanString(entity.id, 40);
      const users = await db.collection("users").where("tossPayoutSeller.id", "==", sellerId).limit(1).get();
      if (!users.empty) {
        await users.docs[0].ref.set({tossPayoutSeller: {
          ...users.docs[0].data().tossPayoutSeller,
          status: cleanString(entity.status, 30),
          updatedAt: FieldValue.serverTimestamp(),
        }}, {merge: true});
      }
    } else {
      const payoutId = cleanString(entity.id, 40);
      const refPayoutId = cleanString(entity.refPayoutId, 64);
      let ledgers = payoutId
        ? await db.collection("platformFeeLedger").where("tossPayoutId", "==", payoutId).limit(1).get()
        : null;
      if ((!ledgers || ledgers.empty) && refPayoutId) {
        ledgers = await db.collection("platformFeeLedger").where("refPayoutId", "==", refPayoutId).limit(1).get();
      }
      if (ledgers && !ledgers.empty) {
        const providerStatus = cleanString(entity.status, 30);
        const payoutStatus = providerStatus === "COMPLETED" ? "completed" : providerStatus === "FAILED" ? "failed" : providerStatus.toLowerCase();
        await ledgers.docs[0].ref.set({
          payoutStatus,
          payoutProviderStatus: providerStatus,
          payoutLastError: cleanString(entity.error?.message, 300),
          payoutUpdatedAt: FieldValue.serverTimestamp(),
          ...(providerStatus === "COMPLETED" ? {collectionStatus: "settled", payoutCompletedAt: FieldValue.serverTimestamp()} : {}),
        }, {merge: true});
      }
    }
    await eventRef.set({eventType, receivedAt: FieldValue.serverTimestamp()});
    response.status(200).send("OK");
  },
);

export const setSellerVerificationStatus = onCall(betaCallableOptions, async (request) => {
  requireSiteAdmin(request);
  const uid = cleanString(request.data?.uid, 128);
  const status = cleanString(request.data?.status, 20);
  const rejectionReason = cleanString(request.data?.rejectionReason, 300);
  if (!uid || !["approved", "rejected"].includes(status) || (status === "rejected" && !rejectionReason)) {
    throw new HttpsError("invalid-argument", "판매자와 심사 상태를 확인해주세요.");
  }
  const ref = db.collection("users").doc(uid);
  const current = await ref.get();
  if (!current.exists || !["pending", "approved", "rejected"].includes(current.data()?.sellerVerification?.status)) {
    throw new HttpsError("failed-precondition", "접수된 판매자 신청을 찾을 수 없습니다.");
  }
  const batch = db.batch();
  batch.update(ref, {
    "sellerVerification.status": status,
    "sellerVerification.reviewedAt": FieldValue.serverTimestamp(),
    "sellerVerification.rejectionReason": status === "rejected" ? rejectionReason : "",
  });
  {
    const userData = current.data() || {};
    const verification = sellerVerificationResponse(userData);
    const approvedSellerFields = status === "approved" ? {
      sellerName: verification.representativeName,
      sellerType: verification.sellerType,
      representativeName: verification.representativeName,
      businessRegistrationNumber: verification.businessRegistrationNumber,
      businessAddress: verification.businessAddress,
      mailOrderRegistrationNumber: verification.mailOrderRegistrationNumber,
      mailOrderExemptionReason: verification.mailOrderExemptionReason,
      contactEmail: verification.contactEmail,
      contactPhone: verification.contactPhone,
      shippingPolicy: verification.shippingPolicy,
    } : {};
    const checkoutAvailability = status === "approved" ? "internal" : "external_only";
    const profileWorkspaces = Array.isArray(userData.profileWorkspaces)
      ? userData.profileWorkspaces.map((workspace: FirebaseFirestore.DocumentData) => ({
        ...workspace,
        profile: workspace?.profile?.storefront ? {
          ...workspace.profile,
          storefront: {...workspace.profile.storefront, ...approvedSellerFields, checkoutAvailability, sellerVerificationStatus: status},
        } : workspace?.profile,
      }))
      : [];
    const privateUpdates: FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData> = {};
    if (profileWorkspaces.length > 0) privateUpdates.profileWorkspaces = profileWorkspaces;
    if (userData.profile?.storefront) {
      privateUpdates["profile.storefront"] = {
        ...userData.profile.storefront,
        ...approvedSellerFields,
        checkoutAvailability,
        sellerVerificationStatus: status,
      };
    }
    if (Object.keys(privateUpdates).length > 0) batch.update(ref, privateUpdates);
    const publicProfiles = await db.collection("publicProfiles").where("ownerUid", "==", uid).get();
    publicProfiles.docs.forEach((profile) => {
      if (profile.data()?.profile?.storefront) {
        batch.update(profile.ref, {"profile.storefront": {
          ...profile.data().profile.storefront,
          ...approvedSellerFields,
          checkoutAvailability,
          sellerVerificationStatus: status,
        }});
      }
    });
  }
  await batch.commit();
  return {ok: true};
});

const createDigitalDownload = async (
  orderData: FirebaseFirestore.DocumentData,
  orderRef: FirebaseFirestore.DocumentReference,
  orderId: string,
) => {
  if (orderData.salesType !== "digital_file") return {};
  const ownerUid = cleanString(orderData.ownerUid, 128);
  const filePath = cleanString(orderData.filePath, 1024);
  if (!ownerUid || !filePath.startsWith(`digital-products/${ownerUid}/`)) {
    logger.error("Digital order is missing a valid private file path", {orderNumber: orderData.orderNumber});
    return {downloadError: "다운로드 파일 정보를 확인하지 못했습니다. 판매자에게 문의해주세요."};
  }
  const expiresAt = Date.now() + 15 * 60 * 1000;
  const token = randomBytes(32).toString("hex");
  await orderRef.update({
    downloadTokenHash: createHash("sha256").update(token).digest("hex"),
    downloadExpiresAt: Timestamp.fromMillis(expiresAt),
  });
  return {
    downloadUrl: `https://asia-northeast3-profilelinks-d81ec.cloudfunctions.net/downloadDigitalOrder?orderId=${encodeURIComponent(orderId)}&token=${token}`,
    downloadFileName: cleanString(orderData.fileName, 255) || "디지털 상품",
    downloadExpiresAt: new Date(expiresAt).toISOString(),
  };
};

const cleanString = (value: unknown, maxLength: number) =>
  typeof value === "string" ? value.trim().slice(0, maxLength) : "";

const cspDocumentHosts = new Set([
  "linkzip.kr",
  "www.linkzip.kr",
  "profilelinks-d81ec.web.app",
  "profilelinks-d81ec.firebaseapp.com",
]);

const parseCspRequestBody = (request: Request): unknown => {
  if (request.rawBody.length > 32 * 1024) throw new Error("payload-too-large");
  return parseCspReportRequestBody(request.body, request.rawBody);
};

export const reportCspViolation = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 10,
    cors: false,
  },
  async (request, response) => {
    response.set("Cache-Control", "no-store");
    if (request.method !== "POST") {
      response.set("Allow", "POST").status(405).send("");
      return;
    }
    const contentType = (request.get("content-type") || "").split(";", 1)[0].toLowerCase();
    if (!["application/csp-report", "application/reports+json", "application/json"].includes(contentType)) {
      response.status(415).send("");
      return;
    }

    let payload: unknown;
    try {
      payload = parseCspRequestBody(request);
    } catch (error) {
      response.status(error instanceof Error && error.message === "payload-too-large" ? 413 : 400).send("");
      return;
    }

    const reports = sanitizeCspReportPayload(payload, cspDocumentHosts);
    if (reports.length === 0) {
      response.status(204).send("");
      return;
    }

    try {
      const rateLimit = await enforcePublicRateLimit({
        scope: "csp-violation-report",
        subject: requestIpAddress(request),
        maxRequests: 120,
        windowMs: 10 * 60 * 1000,
      });
      // Dropping excess reports with 204 avoids browser retry storms and does
      // not expose whether a particular document URL was accepted.
      if (!rateLimit.allowed) {
        response.status(204).send("");
        return;
      }

      const day = new Date().toISOString().slice(0, 10);
      const grouped = new Map<string, {report: typeof reports[number]; count: number}>();
      for (const report of reports) {
        const signature = JSON.stringify([
          day,
          report.documentUrl,
          report.blockedUrl,
          report.effectiveDirective,
          report.sourceFile,
          report.lineNumber,
          report.columnNumber,
        ]);
        const documentId = `${day}-${createHash("sha256").update(signature).digest("hex").slice(0, 32)}`;
        const current = grouped.get(documentId);
        grouped.set(documentId, {report, count: (current?.count || 0) + 1});
      }
      await Promise.all([...grouped].map(([documentId, {report, count}]) =>
        db.collection("cspViolationReports").doc(documentId).set({
          ...report,
          day,
          count: FieldValue.increment(count),
          lastSeenAt: FieldValue.serverTimestamp(),
          expiresAt: Timestamp.fromMillis(Date.now() + 35 * 24 * 60 * 60 * 1000),
        }, {merge: true}),
      ));
      response.status(204).send("");
    } catch (error) {
      logger.error("CSP violation report collection failed", {error});
      response.status(503).send("");
    }
  },
);

const clientErrorOrigins = new Set([
  "https://linkzip.kr",
  "https://www.linkzip.kr",
  "https://profilelinks-d81ec.web.app",
  "https://profilelinks-d81ec.firebaseapp.com",
]);

export const reportClientError = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 10,
    cors: false,
  },
  async (request, response) => {
    response.set("Cache-Control", "no-store");
    if (request.method !== "POST") {
      response.set("Allow", "POST").status(405).send("");
      return;
    }
    const origin = request.get("origin") || "";
    if (!clientErrorOrigins.has(origin)) {
      response.status(403).send("");
      return;
    }
    if (request.rawBody.length > 16 * 1024) {
      response.status(413).send("");
      return;
    }
    const contentType = (request.get("content-type") || "").split(";", 1)[0].toLowerCase();
    if (contentType !== "application/json") {
      response.status(415).send("");
      return;
    }
    const report = sanitizeClientErrorPayload(request.body);
    if (!report) {
      response.status(204).send("");
      return;
    }

    try {
      const rateLimit = await enforcePublicRateLimit({
        scope: "client-error-report",
        subject: requestIpAddress(request),
        maxRequests: 30,
        windowMs: 10 * 60 * 1000,
      });
      if (!rateLimit.allowed) {
        response.status(204).send("");
        return;
      }
      const day = new Date().toISOString().slice(0, 10);
      const fingerprint = JSON.stringify([
        day,
        report.release,
        report.kind,
        report.name,
        report.message,
        report.route,
      ]);
      const signature = createHash("sha256").update(fingerprint).digest("hex").slice(0, 32);
      await db.collection("clientErrorReports").doc(`${day}-${signature}`).set({
        ...report,
        day,
        signature,
        count: FieldValue.increment(1),
        lastSeenAt: FieldValue.serverTimestamp(),
        expiresAt: Timestamp.fromMillis(Date.now() + 35 * 24 * 60 * 60 * 1000),
      }, {merge: true});
      // A structured error log can drive Cloud Monitoring alerts without
      // placing the sanitized message or stack in log storage.
      logger.error("Client application error reported", {
        signature,
        kind: report.kind,
        route: report.route,
        release: report.release,
      });
      response.status(204).send("");
    } catch (error) {
      logger.error("Client error report collection failed", {error});
      response.status(503).send("");
    }
  },
);

const seoulDayKey = (date = new Date()) => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(date);

const safeStorageFileName = (value: unknown) => {
  const cleaned = cleanString(value, 180).replace(/[^a-zA-Z0-9._-]/g, "_");
  return cleaned || "file";
};

export const reserveSharedFileUpload = onCall(betaCallableOptions, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
  const uid = request.auth.uid;
  const size = Number(request.data?.size || 0);
  if (!Number.isSafeInteger(size) || size <= 0) {
    throw new HttpsError("invalid-argument", "파일 크기를 확인할 수 없습니다.");
  }

  const userSnapshot = await db.collection("users").doc(uid).get();
  const userData = userSnapshot.data();
  const maxBytes = sharedFileBytesForUser(userData);
  if (size > maxBytes) {
    throw new HttpsError(
      "resource-exhausted",
      `파일당 업로드 용량(${Math.round(maxBytes / 1024 / 1024)}MB)을 초과했습니다.`,
    );
  }

  const fileName = `${Date.now()}_${randomUUID()}_${safeStorageFileName(request.data?.fileName)}`;
  const filePath = `shared-files/${uid}/${fileName}`;
  if (!isBetaLifetimePremium(userData)) {
    return {filePath, reservationId: null, dailyLimitBytes: null};
  }

  const day = seoulDayKey();
  const usageRef = db.collection("sharedFileUploadUsage").doc(`${uid}_${day}`);
  const reservationRef = db.collection("sharedFileUploadReservations").doc();
  await db.runTransaction(async (transaction) => {
    const usageSnapshot = await transaction.get(usageRef);
    const currentBytes = Number(usageSnapshot.data()?.bytes || 0);
    if (currentBytes + size > BETA_SHARED_FILE_UPLOAD_BYTES_PER_DAY) {
      throw new HttpsError(
        "resource-exhausted",
        "베타 계정의 오늘 파일 업로드 용량 100MB를 모두 사용했습니다. 내일 다시 시도해주세요.",
      );
    }
    transaction.set(usageRef, {
      uid,
      day,
      bytes: currentBytes + size,
      count: Number(usageSnapshot.data()?.count || 0) + 1,
      updatedAt: FieldValue.serverTimestamp(),
    }, {merge: true});
    transaction.set(reservationRef, {
      uid,
      day,
      fileName,
      filePath,
      size,
      status: "reserved",
      expiresAt: Timestamp.fromMillis(Date.now() + 10 * 60 * 1000),
      createdAt: FieldValue.serverTimestamp(),
    });
  });

  return {
    filePath,
    reservationId: reservationRef.id,
    dailyLimitBytes: BETA_SHARED_FILE_UPLOAD_BYTES_PER_DAY,
  };
});

// Storage triggers must sit in the default bucket's region, not the region the
// rest of this codebase uses. Deploying the whole codebase fails otherwise.
export const finalizeSharedFileUpload = onObjectFinalized(
  {region: "us-east1"},
  async (event) => {
    const filePath = event.data.name || "";
    if (!filePath.startsWith("shared-files/")) return;
    const reservationId = cleanString(event.data.metadata?.linkzipUploadReservation, 128);
    if (!reservationId) return;
    const reservationRef = db.collection("sharedFileUploadReservations").doc(reservationId);
    const reservation = await reservationRef.get();
    if (!reservation.exists || reservation.data()?.filePath !== filePath) return;
    await reservationRef.set({
      status: "used",
      usedAt: FieldValue.serverTimestamp(),
    }, {merge: true});
  },
);

const createOrderNumber = () => {
  const now = new Date();
  const date = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}${String(now.getUTCDate()).padStart(2, "0")}`;
  return `LZ-${date}-${randomBytes(5).toString("hex").toUpperCase()}`;
};

const createDonationOrderNumber = () => {
  const now = new Date();
  const date = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}${String(now.getUTCDate()).padStart(2, "0")}`;
  return `DN-${date}-${randomBytes(5).toString("hex").toUpperCase()}`;
};

type PaidMembershipPlan = "standard" | "premium";
type MembershipBillingCycle = "monthly" | "annual";

const paidMembershipPlans: Record<PaidMembershipPlan, {name: string; monthlyPrice: number}> = {
  standard: {name: "크리에이터", monthlyPrice: 1900},
  premium: {name: "비즈니스", monthlyPrice: 5900},
};
const INSTAGRAM_DM_ADDON_AMOUNT = 1900;
const INSTAGRAM_DM_ADDON_DELIVERIES = 2000;
const INSTAGRAM_DM_ADDON_DURATION_MS = 30 * 24 * 60 * 60 * 1000;

const createMembershipOrderNumber = () => {
  const now = new Date();
  const date = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}${String(now.getUTCDate()).padStart(2, "0")}`;
  return `MB-${date}-${randomBytes(5).toString("hex").toUpperCase()}`;
};

const createInstagramDmAddonOrderNumber = () => {
  const now = new Date();
  const date = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}${String(now.getUTCDate()).padStart(2, "0")}`;
  return `DA-${date}-${randomBytes(5).toString("hex").toUpperCase()}`;
};

const requireAuthenticatedUid = async (request: Request) => {
  const authorization = request.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new Error("UNAUTHENTICATED");
  return (await getAuth().verifyIdToken(match[1])).uid;
};

const requireAuthenticatedUser = async (request: Request) => {
  const authorization = request.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new Error("UNAUTHENTICATED");
  return getAuth().verifyIdToken(match[1]);
};

const optionalAuthenticatedUser = async (request: Request) => {
  const authorization = request.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  try {
    return await getAuth().verifyIdToken(match[1]);
  } catch {
    return null;
  }
};

const membershipPeriodEnd = (billingCycle: MembershipBillingCycle) => {
  return addBillingPeriodUtc(new Date(), billingCycle);
};

const membershipBillingAmount = (plan: {monthlyPrice: number}, billingCycle: MembershipBillingCycle) =>
  billingCycle === "annual" ? plan.monthlyPrice * 10 : plan.monthlyPrice;

const membershipBillingLabel = (billingCycle: MembershipBillingCycle) => billingCycle === "annual" ? "연간" : "월간";

const tossBillingBasicAuthorization = () =>
  `Basic ${Buffer.from(`${tossBillingSecretKey.value()}:`, "utf8").toString("base64")}`;

const tossErrorDetails = (value: unknown) => {
  const result = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    code: cleanString(result.code, 80) || "UNKNOWN",
    message: cleanString(result.message, 300) || "자동결제를 처리하지 못했습니다.",
  };
};

const billingPaymentSummary = (billing: Record<string, unknown>) => {
  const card = billing.card && typeof billing.card === "object" ? billing.card as Record<string, unknown> : {};
  const company = cleanString(card.company || billing.cardCompany, 40);
  const number = cleanString(card.number || billing.cardNumber, 30);
  const lastFour = number.replace(/[^0-9]/g, "").slice(-4);
  return [company, lastFour ? `끝 ${lastFour}` : ""].filter(Boolean).join(" · ") || "등록된 카드";
};

const requestTossBillingCharge = async (input: {
  billingKey: string;
  customerKey: string;
  amount: number;
  orderId: string;
  orderName: string;
  idempotencyKey: string;
  customerEmail?: string;
  customerName?: string;
}) => {
  let response: globalThis.Response;
  try {
    response = await fetch(`https://api.tosspayments.com/v1/billing/${encodeURIComponent(input.billingKey)}`, {
      method: "POST",
      headers: {
        Authorization: tossBillingBasicAuthorization(),
        "Content-Type": "application/json",
        "Idempotency-Key": input.idempotencyKey,
      },
      body: JSON.stringify({
        customerKey: input.customerKey,
        amount: input.amount,
        orderId: input.orderId,
        orderName: input.orderName,
        ...(input.customerEmail ? {customerEmail: input.customerEmail} : {}),
        ...(input.customerName ? {customerName: input.customerName} : {}),
      }),
      signal: AbortSignal.timeout(65_000),
    });
  } catch (error) {
    return {ok: false as const, retryable: true, status: 502, result: {}, error};
  }
  const result = await response.json().catch(() => ({})) as Record<string, unknown>;
  return {
    ok: response.ok,
    retryable: isTossConfirmationOutcomeUncertain(response.status, result.code),
    status: response.status,
    result,
  };
};

export const createTossMembershipBillingAuthorization = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 20,
    invoker: "public",
    secrets: [tossBillingSecretKey],
  },
  async (request, response) => {
    if (!setPublicPostCors(request, response)) return;
    let user: Awaited<ReturnType<typeof requireAuthenticatedUser>>;
    try {
      user = await requireAuthenticatedUser(request);
    } catch {
      response.status(401).json({message: "로그인 후 플랜을 신청해주세요."});
      return;
    }
    if (!canUseTossSecretForOrigin(request.get("origin") || "", tossBillingSecretKey.value())) {
      response.status(503).json({message: "현재 환경의 자동결제 키 설정이 올바르지 않습니다."});
      return;
    }
    const planId = cleanString(request.body?.planId, 20) as PaidMembershipPlan;
    const requestedBillingCycle = cleanString(request.body?.billingCycle, 20) as MembershipBillingCycle;
    const billingCycle: MembershipBillingCycle = requestedBillingCycle === "annual" ? "annual" : "monthly";
    const plan = paidMembershipPlans[planId];
    if (!plan) {
      response.status(400).json({message: "신청할 플랜을 확인해주세요."});
      return;
    }
    const subscriptionRef = db.collection("membershipSubscriptions").doc(user.uid);
    const authorization = await db.runTransaction(async (transaction) => {
      const subscriptionSnapshot = await transaction.get(subscriptionRef);
      const existing = subscriptionSnapshot.data();
      const customerKey = cleanString(existing?.customerKey, 300) || `lz_${randomUUID()}`;
      const amount = membershipBillingAmount(plan, billingCycle);
      transaction.set(subscriptionRef, {
        ownerUid: user.uid,
        customerKey,
        pendingPlanId: planId,
        pendingPlanName: plan.name,
        pendingAmount: amount,
        pendingBillingCycle: billingCycle,
        billingAuthorizationState: "authorizing",
        authorizationCreatedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      return {customerKey, amount};
    });
    response.status(201).json(authorization);
  },
);

export const confirmTossMembershipBillingAuthorization = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 120,
    invoker: "public",
    secrets: [tossBillingSecretKey, tossBillingEncryptionKey],
  },
  async (request, response) => {
    if (!setPublicPostCors(request, response)) return;
    let user: Awaited<ReturnType<typeof requireAuthenticatedUser>>;
    try {
      user = await requireAuthenticatedUser(request);
    } catch {
      response.status(401).json({message: "로그인 정보가 만료되었습니다. 다시 로그인해주세요."});
      return;
    }
    if (!canUseTossSecretForOrigin(request.get("origin") || "", tossBillingSecretKey.value())) {
      response.status(503).json({message: "현재 환경의 자동결제 키 설정이 올바르지 않습니다."});
      return;
    }
    const authKey = cleanString(request.body?.authKey, 300);
    const customerKey = cleanString(request.body?.customerKey, 300);
    if (!authKey || !customerKey) {
      response.status(400).json({message: "카드 등록 정보를 확인해주세요."});
      return;
    }
    const authKeyHash = createHash("sha256").update(authKey).digest("hex");
    const subscriptionRef = db.collection("membershipSubscriptions").doc(user.uid);
    let subscription = (await subscriptionRef.get()).data();
    if (!subscription || subscription.customerKey !== customerKey) {
      response.status(403).json({message: "본인의 카드 등록 요청만 완료할 수 있습니다."});
      return;
    }
    if (subscription.lastBillingAuthKeyHash === authKeyHash && subscription.status === "active") {
      const billingCycle: MembershipBillingCycle = subscription.billingCycle === "annual" ? "annual" : "monthly";
      response.status(200).json({
        planId: subscription.planId,
        planName: subscription.planName,
        billingCycle,
        amount: subscription.amount,
        orderNumber: subscription.lastOrderNumber,
        periodEndsAt: serializeTimestamp(subscription.periodEndsAt),
        approvedAt: subscription.lastApprovedAt || null,
        subscriptionStatus: "active",
        nextBillingAt: serializeTimestamp(subscription.nextBillingAt),
        paymentMethodSummary: subscription.paymentMethodSummary || "등록된 카드",
      });
      return;
    }
    if (!paidMembershipPlans[subscription.pendingPlanId as PaidMembershipPlan]) {
      response.status(403).json({message: "본인의 카드 등록 요청만 완료할 수 있습니다."});
      return;
    }

    let billingKey = "";
    let paymentMethodSummary = "등록된 카드";
    if (subscription.pendingAuthKeyHash === authKeyHash && subscription.pendingBillingKey) {
      try {
        billingKey = decryptSecret(subscription.pendingBillingKey as EncryptedSecret, tossBillingEncryptionKey.value());
        paymentMethodSummary = cleanString(subscription.pendingPaymentMethodSummary, 80) || paymentMethodSummary;
      } catch {
        response.status(500).json({message: "등록된 결제수단을 안전하게 불러오지 못했습니다."});
        return;
      }
    } else {
      let issueResponse: globalThis.Response;
      try {
        issueResponse = await fetch("https://api.tosspayments.com/v1/billing/authorizations/issue", {
          method: "POST",
          headers: {Authorization: tossBillingBasicAuthorization(), "Content-Type": "application/json"},
          body: JSON.stringify({authKey, customerKey}),
          signal: AbortSignal.timeout(30_000),
        });
      } catch {
        response.status(502).json({message: "카드 등록 결과를 확인하지 못했습니다. 잠시 후 다시 시도해주세요."});
        return;
      }
      const billing = await issueResponse.json().catch(() => ({})) as Record<string, unknown>;
      if (!issueResponse.ok || typeof billing.billingKey !== "string") {
        const details = tossErrorDetails(billing);
        await subscriptionRef.set({billingAuthorizationState: "failed", lastErrorCode: details.code, updatedAt: FieldValue.serverTimestamp()}, {merge: true});
        response.status(issueResponse.status >= 500 ? 502 : 400).json({message: details.message});
        return;
      }
      billingKey = billing.billingKey;
      paymentMethodSummary = billingPaymentSummary(billing);
      await subscriptionRef.set({
        pendingAuthKeyHash: authKeyHash,
        pendingBillingKey: encryptSecret(billingKey, tossBillingEncryptionKey.value()),
        pendingPaymentMethodSummary: paymentMethodSummary,
        billingAuthorizationState: "card_registered",
        updatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      subscription = (await subscriptionRef.get()).data();
    }

    const planId = subscription?.pendingPlanId as PaidMembershipPlan;
    const plan = paidMembershipPlans[planId];
    if (!plan) {
      response.status(400).json({message: "신청한 플랜을 찾을 수 없습니다."});
      return;
    }
    const billingCycle: MembershipBillingCycle = subscription?.pendingBillingCycle === "annual" ? "annual" : "monthly";
    const pendingAmount = Number(subscription?.pendingAmount);
    const amount = Number.isSafeInteger(pendingAmount) && pendingAmount > 0
      ? pendingAmount
      : membershipBillingAmount(plan, billingCycle);
    const billingLabel = membershipBillingLabel(billingCycle);
    const attemptRef = db.collection("membershipBillingAttempts").doc(`${user.uid}_initial_${authKeyHash.slice(0, 20)}`);
    let attempt = (await attemptRef.get()).data();
    if (!attempt) {
      attempt = {
        ownerUid: user.uid,
        planId,
        billingCycle,
        amount,
        orderNumber: createMembershipOrderNumber(),
        idempotencyKey: randomUUID(),
        authKeyHash,
        kind: "initial",
        status: "PROCESSING",
        createdAt: FieldValue.serverTimestamp(),
      };
      await attemptRef.create(attempt);
    }
    const charge = await requestTossBillingCharge({
      billingKey,
      customerKey,
      amount,
      orderId: String(attempt.orderNumber),
      orderName: `LinkZip ${plan.name} ${billingLabel} 구독`,
      idempotencyKey: String(attempt.idempotencyKey),
      customerEmail: user.email,
      customerName: user.name,
    });
    if (!charge.ok) {
      const details = tossErrorDetails(charge.result);
      await Promise.all([
        attemptRef.set({status: charge.retryable ? "PROCESSING" : "FAILED", lastErrorCode: details.code, updatedAt: FieldValue.serverTimestamp()}, {merge: true}),
        subscriptionRef.set({billingAuthorizationState: charge.retryable ? "card_registered" : "payment_failed", lastErrorCode: details.code, updatedAt: FieldValue.serverTimestamp()}, {merge: true}),
      ]);
      response.status(charge.retryable ? 502 : 400).json({message: charge.retryable ? "최초 결제 결과를 확인 중입니다. 잠시 후 다시 시도해주세요." : details.message});
      return;
    }
    const paymentKey = cleanString(charge.result.paymentKey, 200);
    if (!providerPaymentMatches({
      orderId: String(attempt.orderNumber),
      amount,
      paymentKey,
      provider: charge.result,
    })) {
      response.status(502).json({message: "자동결제 승인 결과가 신청 내용과 일치하지 않습니다. 고객센터에 문의해주세요."});
      return;
    }
    const periodStartedAt = new Date();
    const periodEndsAt = addBillingPeriodUtc(periodStartedAt, billingCycle);
    const approvedAt = cleanString(charge.result.approvedAt, 80) || null;
    const orderNumber = String(attempt.orderNumber);
    await db.runTransaction(async (transaction) => {
      transaction.set(attemptRef, {status: "PAID", paymentKey, approvedAt, paidAt: FieldValue.serverTimestamp()}, {merge: true});
      transaction.set(db.collection("tossPaymentOrders").doc(orderNumber), {
        kind: "membership",
        ownerUid: user.uid,
        planId,
        planName: plan.name,
        billingCycle,
        productName: `LinkZip ${plan.name} ${billingLabel} 구독`,
        amount,
        paymentProvider: "toss_billing",
        status: "PAID",
        paymentKey,
        paymentMethod: paymentMethodSummary,
        approvedAt,
        periodStartedAt: Timestamp.fromDate(periodStartedAt),
        periodEndsAt: Timestamp.fromDate(periodEndsAt),
        paidAt: FieldValue.serverTimestamp(),
        createdAt: FieldValue.serverTimestamp(),
      });
      transaction.set(subscriptionRef, {
        ownerUid: user.uid,
        customerKey,
        billingKey: encryptSecret(billingKey, tossBillingEncryptionKey.value()),
        planId,
        planName: plan.name,
        amount,
        billingCycle,
        status: "active",
        cancelAtPeriodEnd: false,
        paymentMethodSummary,
        periodStartedAt: Timestamp.fromDate(periodStartedAt),
        periodEndsAt: Timestamp.fromDate(periodEndsAt),
        nextBillingAt: Timestamp.fromDate(periodEndsAt),
        billingAttemptAt: Timestamp.fromDate(periodEndsAt),
        consecutiveFailures: 0,
        lastOrderNumber: orderNumber,
        lastApprovedAt: approvedAt,
        lastBillingAuthKeyHash: authKeyHash,
        pendingBillingKey: FieldValue.delete(),
        pendingAuthKeyHash: FieldValue.delete(),
        pendingPlanId: FieldValue.delete(),
        pendingPlanName: FieldValue.delete(),
        pendingAmount: FieldValue.delete(),
        pendingBillingCycle: FieldValue.delete(),
        billingAuthorizationState: "complete",
        updatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      transaction.set(db.collection("users").doc(user.uid), {
        membershipPlan: planId,
        membershipBillingCycle: billingCycle,
        membershipSubscriptionStatus: "active",
        membershipPeriodStartedAt: Timestamp.fromDate(periodStartedAt),
        membershipPeriodEndsAt: Timestamp.fromDate(periodEndsAt),
        membershipNextBillingAt: Timestamp.fromDate(periodEndsAt),
        membershipPaymentProvider: "toss_billing",
        membershipUpdatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
    });
    await syncProfilePlanVisibility(user.uid, planId);
    response.status(200).json({
      planId,
      planName: plan.name,
      billingCycle,
      amount,
      orderNumber,
      periodEndsAt: periodEndsAt.toISOString(),
      approvedAt,
      subscriptionStatus: "active",
      nextBillingAt: periodEndsAt.toISOString(),
      paymentMethodSummary,
    });
  },
);

const safeMembershipSubscriptionResponse = (data: FirebaseFirestore.DocumentData | undefined) => ({
  status: ["trialing", "active", "cancel_at_period_end", "past_due", "canceled", "expired"].includes(data?.status) ? data?.status : "none",
  planId: data?.planId === "standard" || data?.planId === "premium" ? data.planId : "basic",
  planName: cleanString(data?.planName, 50),
  amount: Number.isSafeInteger(data?.amount) ? Number(data?.amount) : 0,
  billingCycle: data?.billingCycle === "annual" ? "annual" : data?.billingCycle === "monthly" ? "monthly" : "",
  periodStartedAt: serializeTimestamp(data?.periodStartedAt),
  periodEndsAt: serializeTimestamp(data?.periodEndsAt),
  nextBillingAt: data?.cancelAtPeriodEnd === true ? null : serializeTimestamp(data?.nextBillingAt),
  cancelAtPeriodEnd: data?.cancelAtPeriodEnd === true,
  paymentMethodRegistered: Boolean(data?.billingKey),
  paymentMethodSummary: cleanString(data?.paymentMethodSummary, 80),
  lastErrorCode: cleanString(data?.lastErrorCode, 80),
});

export const getTossMembershipSubscription = onRequest(
  {region: "asia-northeast3", memory: "256MiB", timeoutSeconds: 20, invoker: "public"},
  async (request, response) => {
    if (!setPublicPostCors(request, response)) return;
    let uid = "";
    try {
      uid = await requireAuthenticatedUid(request);
    } catch {
      response.status(401).json({message: "로그인이 필요합니다."});
      return;
    }
    const snapshot = await db.collection("membershipSubscriptions").doc(uid).get();
    response.status(200).json(safeMembershipSubscriptionResponse(snapshot.data()));
  },
);

export const purchaseInstagramDmAddon = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 120,
    invoker: "public",
    secrets: [tossBillingSecretKey, tossBillingEncryptionKey],
  },
  async (request, response) => {
    if (!setPublicPostCors(request, response)) return;
    let user: Awaited<ReturnType<typeof requireAuthenticatedUser>>;
    try {
      user = await requireAuthenticatedUser(request);
    } catch {
      response.status(401).json({message: "로그인 후 추가 DM을 구매해주세요."});
      return;
    }
    if (!canUseTossSecretForOrigin(request.get("origin") || "", tossBillingSecretKey.value())) {
      response.status(503).json({message: "현재 환경의 자동결제 키 설정이 올바르지 않습니다."});
      return;
    }
    const requestId = cleanString(request.body?.requestId, 80);
    if (!/^[0-9a-f-]{36}$/i.test(requestId)) {
      response.status(400).json({message: "추가 DM 구매 요청을 다시 시작해주세요."});
      return;
    }
    const subscriptionRef = db.collection("membershipSubscriptions").doc(user.uid);
    const userRef = db.collection("users").doc(user.uid);
    const attemptId = createHash("sha256").update(`${user.uid}:${requestId}`).digest("hex");
    const attemptRef = db.collection("instagramDmAddonPurchases").doc(attemptId);
    let subscription: FirebaseFirestore.DocumentData | undefined;
    let attempt: FirebaseFirestore.DocumentData | undefined;
    try {
      await db.runTransaction(async (transaction) => {
        const [subscriptionSnapshot, attemptSnapshot] = await Promise.all([
          transaction.get(subscriptionRef),
          transaction.get(attemptRef),
        ]);
        subscription = subscriptionSnapshot.data();
        attempt = attemptSnapshot.data();
        if (!subscriptionSnapshot.exists || !subscription?.billingKey
          || !["active", "cancel_at_period_end"].includes(subscription?.status)) {
          throw new Error("NO_ACTIVE_SUBSCRIPTION");
        }
        if (!attemptSnapshot.exists) {
          attempt = {
            ownerUid: user.uid,
            requestId,
            orderNumber: createInstagramDmAddonOrderNumber(),
            idempotencyKey: requestId,
            amount: INSTAGRAM_DM_ADDON_AMOUNT,
            deliveries: INSTAGRAM_DM_ADDON_DELIVERIES,
            status: "PROCESSING",
            createdAt: FieldValue.serverTimestamp(),
          };
          transaction.create(attemptRef, attempt);
        }
      });
    } catch (error) {
      if (error instanceof Error && error.message === "NO_ACTIVE_SUBSCRIPTION") {
        response.status(409).json({message: "유료 플랜의 등록 카드가 있어야 추가 DM을 구매할 수 있습니다."});
        return;
      }
      throw error;
    }
    if (attempt?.status === "PAID") {
      response.status(200).json({
        orderNumber: attempt.orderNumber,
        amount: INSTAGRAM_DM_ADDON_AMOUNT,
        addedDeliveries: INSTAGRAM_DM_ADDON_DELIVERIES,
        expiresAt: serializeTimestamp(attempt.addonExpiresAt),
      });
      return;
    }
    let billingKey = "";
    try {
      billingKey = decryptSecret(subscription?.billingKey as EncryptedSecret, tossBillingEncryptionKey.value());
    } catch {
      response.status(500).json({message: "등록된 결제수단을 안전하게 불러오지 못했습니다."});
      return;
    }
    const charge = await requestTossBillingCharge({
      billingKey,
      customerKey: String(subscription?.customerKey || ""),
      amount: INSTAGRAM_DM_ADDON_AMOUNT,
      orderId: String(attempt?.orderNumber || ""),
      orderName: "LinkZip 자동 DM 2,000건 추가",
      idempotencyKey: requestId,
      customerEmail: user.email,
      customerName: user.name,
    });
    if (!charge.ok) {
      const details = tossErrorDetails(charge.result);
      await attemptRef.set({
        status: charge.retryable ? "PROCESSING" : "FAILED",
        lastErrorCode: details.code,
        updatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      response.status(charge.retryable ? 502 : 400).json({
        message: charge.retryable ? "추가 DM 결제 결과를 확인 중입니다. 같은 화면에서 다시 시도해주세요." : details.message,
      });
      return;
    }
    const paymentKey = cleanString(charge.result.paymentKey, 200);
    if (!providerPaymentMatches({
      orderId: String(attempt?.orderNumber || ""),
      amount: INSTAGRAM_DM_ADDON_AMOUNT,
      paymentKey,
      provider: charge.result,
    })) {
      response.status(502).json({message: "추가 DM 결제 결과가 신청 내용과 일치하지 않습니다."});
      return;
    }
    let addonExpiresAt = new Date(Date.now() + INSTAGRAM_DM_ADDON_DURATION_MS);
    await db.runTransaction(async (transaction) => {
      const [currentAttempt, userSnapshot] = await Promise.all([
        transaction.get(attemptRef),
        transaction.get(userRef),
      ]);
      if (currentAttempt.data()?.status === "PAID") {
        addonExpiresAt = currentAttempt.data()?.addonExpiresAt?.toDate?.() || addonExpiresAt;
        return;
      }
      const userData = userSnapshot.data();
      const currentExpiry = userData?.instagramDmAddonExpiresAt instanceof Timestamp
        ? userData.instagramDmAddonExpiresAt.toMillis()
        : 0;
      const currentCredits = currentExpiry > Date.now()
        ? Math.max(0, Math.floor(Number(userData?.instagramDmAddonCredits || 0)))
        : 0;
      addonExpiresAt = new Date(Math.max(Date.now(), currentExpiry) + INSTAGRAM_DM_ADDON_DURATION_MS);
      transaction.set(userRef, {
        instagramDmAddonCredits: currentCredits + INSTAGRAM_DM_ADDON_DELIVERIES,
        instagramDmAddonExpiresAt: Timestamp.fromDate(addonExpiresAt),
        membershipUpdatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      transaction.set(attemptRef, {
        status: "PAID",
        paymentKey,
        approvedAt: cleanString(charge.result.approvedAt, 80) || null,
        addonExpiresAt: Timestamp.fromDate(addonExpiresAt),
        paidAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      transaction.set(db.collection("tossPaymentOrders").doc(String(attempt?.orderNumber || "")), {
        kind: "instagram_dm_addon",
        ownerUid: user.uid,
        productName: "LinkZip 자동 DM 2,000건 추가",
        amount: INSTAGRAM_DM_ADDON_AMOUNT,
        deliveries: INSTAGRAM_DM_ADDON_DELIVERIES,
        paymentProvider: "toss_billing",
        paymentKey,
        status: "PAID",
        addonExpiresAt: Timestamp.fromDate(addonExpiresAt),
        paidAt: FieldValue.serverTimestamp(),
        createdAt: FieldValue.serverTimestamp(),
      }, {merge: true});
    });
    response.status(200).json({
      orderNumber: attempt?.orderNumber,
      amount: INSTAGRAM_DM_ADDON_AMOUNT,
      addedDeliveries: INSTAGRAM_DM_ADDON_DELIVERIES,
      expiresAt: addonExpiresAt.toISOString(),
    });
  },
);

export const cancelTossMembershipSubscription = onRequest(
  {region: "asia-northeast3", memory: "256MiB", timeoutSeconds: 20, invoker: "public"},
  async (request, response) => {
    if (!setPublicPostCors(request, response)) return;
    let uid = "";
    try {
      uid = await requireAuthenticatedUid(request);
    } catch {
      response.status(401).json({message: "로그인이 필요합니다."});
      return;
    }
    const subscriptionRef = db.collection("membershipSubscriptions").doc(uid);
    try {
      await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(subscriptionRef);
        const data = snapshot.data();
        if (!data || !["active", "past_due", "cancel_at_period_end"].includes(data.status)) throw new Error("NO_ACTIVE_SUBSCRIPTION");
        if (data.status === "cancel_at_period_end" || data.cancelAtPeriodEnd === true) return;
        const leaseExpiresAt = data.billingLeaseExpiresAt instanceof Timestamp ? data.billingLeaseExpiresAt.toMillis() : 0;
        if (leaseExpiresAt > Date.now()) throw new Error("CHARGE_IN_PROGRESS");
        transaction.set(subscriptionRef, {
          status: "cancel_at_period_end",
          cancelAtPeriodEnd: true,
          billingAttemptAt: null,
          cancellationRequestedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        }, {merge: true});
        transaction.set(db.collection("users").doc(uid), {
          membershipSubscriptionStatus: "cancel_at_period_end",
          membershipUpdatedAt: FieldValue.serverTimestamp(),
        }, {merge: true});
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (code === "CHARGE_IN_PROGRESS") {
        response.status(409).json({message: "자동결제를 처리 중입니다. 잠시 후 다시 해지해주세요."});
        return;
      }
      if (code === "NO_ACTIVE_SUBSCRIPTION") {
        response.status(400).json({message: "해지할 자동결제 구독이 없습니다."});
        return;
      }
      throw error;
    }
    const updated = await subscriptionRef.get();
    response.status(200).json(safeMembershipSubscriptionResponse(updated.data()));
  },
);

export const createTossMembershipOrder = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 20,
    invoker: "public",
  },
  async (request, response) => {
    if (!setPublicPostCors(request, response)) return;

    try {
      await requireAuthenticatedUid(request);
    } catch {
      response.status(401).json({message: "로그인 후 플랜을 결제해주세요."});
      return;
    }

    response.status(410).json({message: "유료 플랜은 월간·연간 모두 카드 정기결제로 신청해주세요."});
  },
);

export const confirmTossMembershipPayment = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 30,
    invoker: "public",
    secrets: [tossSecretKey],
  },
  async (request, response) => {
    if (!setPublicPostCors(request, response)) return;

    let uid = "";
    try {
      uid = await requireAuthenticatedUid(request);
    } catch {
      response.status(401).json({message: "로그인 정보가 만료되었습니다. 다시 로그인해주세요."});
      return;
    }
    if (!canUseTossSecretForOrigin(request.get("origin") || "", tossSecretKey.value())) {
      response.status(503).json({message: "현재 환경의 결제 키 설정이 올바르지 않습니다."});
      return;
    }

    const paymentKey = cleanString(request.body?.paymentKey, 200);
    const orderId = cleanString(request.body?.orderId, 64).toUpperCase();
    const returnedAmount = request.body?.amount;
    if (!paymentKey || !/^MB-\d{8}-[A-F0-9]{10}$/.test(orderId) || !Number.isSafeInteger(returnedAmount)) {
      response.status(400).json({message: "결제 승인 정보가 올바르지 않습니다."});
      return;
    }

    const orderRef = db.collection("tossPaymentOrders").doc(orderId);
    let orderData: FirebaseFirestore.DocumentData | undefined;
    try {
      await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(orderRef);
        orderData = snapshot.data();
        if (!snapshot.exists || !orderData || orderData.kind !== "membership") throw new Error("ORDER_NOT_FOUND");
        if (orderData.ownerUid !== uid) throw new Error("FORBIDDEN");
        const callbackDecision = assertPaymentCallbackMatchesOrder({
          localStatus: orderData.status,
          localAmount: orderData.amount,
          callbackAmount: returnedAmount,
          storedPaymentKey: orderData.paymentKey,
          pendingPaymentKey: orderData.pendingPaymentKey,
          callbackPaymentKey: paymentKey,
        });
        if (callbackDecision === "start-confirmation") {
          transaction.update(orderRef, {
            status: "CONFIRMING",
            pendingPaymentKey: paymentKey,
            confirmingAt: FieldValue.serverTimestamp(),
          });
        }
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const status = code === "FORBIDDEN" ? 403 : 400;
      const message = code === "AMOUNT_MISMATCH"
        ? "결제 금액이 주문 금액과 일치하지 않습니다."
        : code === "PAYMENT_KEY_MISMATCH" ? "이 주문에 발급된 결제 정보와 일치하지 않습니다."
        : code === "FORBIDDEN" ? "본인의 플랜 주문만 승인할 수 있습니다."
          : code === "ORDER_INVALID_STATUS" ? "결제할 수 없는 주문 상태입니다." : "플랜 주문을 찾을 수 없습니다.";
      response.status(status).json({message});
      return;
    }

    if (!orderData) {
      response.status(404).json({message: "플랜 주문을 찾을 수 없습니다."});
      return;
    }
    const existingEnd = orderData.periodEndsAt instanceof Timestamp ? orderData.periodEndsAt.toDate() : null;
    if (orderData.status === "PAID") {
      response.status(200).json({
        planId: orderData.planId,
        planName: orderData.planName,
        billingCycle: orderData.billingCycle,
        amount: orderData.amount,
        orderNumber: orderId,
        periodEndsAt: existingEnd?.toISOString() || "",
        approvedAt: orderData.approvedAt || null,
      });
      return;
    }

    const authorization = Buffer.from(`${tossSecretKey.value()}:`, "utf8").toString("base64");
    let tossResponse: globalThis.Response;
    try {
      tossResponse = await fetch("https://api.tosspayments.com/v1/payments/confirm", {
        method: "POST",
        headers: {
          Authorization: `Basic ${authorization}`,
          "Content-Type": "application/json",
          "Idempotency-Key": String(orderData.idempotencyKey),
        },
        body: JSON.stringify({paymentKey, orderId, amount: orderData.amount}),
      });
    } catch (error) {
      await orderRef.update({
        lastErrorAt: FieldValue.serverTimestamp(),
      });
      logger.error("Toss membership confirmation network error", paymentOperationalEvent(
        OPERATIONAL_EVENT_CODES.paymentConfirmationNetworkError,
        {orderNumber: orderId, paymentKind: "membership", error},
      ));
      response.status(502).json({message: "결제 승인 결과를 확인 중입니다. 잠시 후 주문 상태에 자동 반영됩니다."});
      return;
    }

    const tossResult = await tossResponse.json().catch(() => ({})) as Record<string, unknown>;
    if (!tossResponse.ok) {
      const retryable = isTossConfirmationOutcomeUncertain(tossResponse.status, tossResult.code);
      await orderRef.update({
        ...(retryable ? {} : {status: "READY", pendingPaymentKey: FieldValue.delete()}),
        lastErrorCode: typeof tossResult.code === "string" ? tossResult.code : "UNKNOWN",
        lastErrorAt: FieldValue.serverTimestamp(),
      });
      response.status(tossResponse.status >= 500 ? 502 : 400).json({
        message: typeof tossResult.message === "string" ? tossResult.message : "결제를 승인하지 못했습니다.",
      });
      return;
    }
    if (!providerPaymentMatches({orderId, amount: Number(orderData.amount), paymentKey, provider: tossResult})) {
      logger.error("Toss membership response did not match the order", paymentOperationalEvent(
        OPERATIONAL_EVENT_CODES.paymentConfirmationMismatch,
        {orderNumber: orderId, paymentKind: "membership"},
      ));
      response.status(502).json({message: "결제 승인 결과를 확인하지 못했습니다. 고객센터에 문의해주세요."});
      return;
    }

    const periodStartedAt = new Date();
    const periodEndsAt = membershipPeriodEnd(orderData.billingCycle as MembershipBillingCycle);
    const paymentMethod = typeof tossResult.method === "string" ? tossResult.method : "";
    const approvedAt = typeof tossResult.approvedAt === "string" ? tossResult.approvedAt : null;
    await db.runTransaction(async (transaction) => {
      transaction.update(orderRef, {
        status: "PAID",
        paymentKey,
        pendingPaymentKey: FieldValue.delete(),
        paymentMethod,
        approvedAt,
        periodStartedAt: Timestamp.fromDate(periodStartedAt),
        periodEndsAt: Timestamp.fromDate(periodEndsAt),
        paidAt: FieldValue.serverTimestamp(),
      });
      transaction.set(db.collection("users").doc(uid), {
        membershipPlan: orderData?.planId,
        membershipBillingCycle: orderData?.billingCycle,
        membershipPeriodStartedAt: Timestamp.fromDate(periodStartedAt),
        membershipPeriodEndsAt: Timestamp.fromDate(periodEndsAt),
        membershipPaymentProvider: "toss",
        membershipUpdatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
    });
    await syncProfilePlanVisibility(uid, orderData.planId as MembershipPlan);

    response.status(200).json({
      planId: orderData.planId,
      planName: orderData.planName,
      billingCycle: orderData.billingCycle,
      amount: orderData.amount,
      orderNumber: orderId,
      periodEndsAt: periodEndsAt.toISOString(),
      approvedAt,
    });
  },
);

export const createTossSalesOrder = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 20,
    invoker: "public",
    secrets: [tossSalesSecretKey],
  },
  async (request, response) => {
    if (!setPublicPostCors(request, response)) return;

    const authenticatedBuyer = await optionalAuthenticatedUser(request);
    const ownerUid = cleanString(request.body?.ownerUid, 128);
    const targetUsername = cleanString(request.body?.targetUsername, 30).toLowerCase();
    const blockId = cleanString(request.body?.blockId, 128);
    const productId = cleanString(request.body?.productId, 128);
    const buyerName = cleanString(request.body?.buyerName, 50);
    const buyerContact = cleanString(request.body?.buyerContact, 50);
    const buyerEmail = cleanString(request.body?.buyerEmail, 100);
    const quantity = Number(request.body?.quantity ?? 1);
    const paymentProvider = request.body?.paymentProvider === "bank_transfer" ? "bank_transfer" : "toss";
    const depositorName = cleanString(request.body?.depositorName, 50) || buyerName;
    const normalizedPhone = buyerContact.replace(/\D/g, "");
    const normalizedEmail = normalizeOrderLookupEmail(buyerEmail);

    if (!isValidFirebaseUid(ownerUid) || !/^[\p{L}\p{N}._-]{3,30}$/u.test(targetUsername) || !blockId || !productId) {
      response.status(400).json({message: "상품 정보를 확인해주세요."});
      return;
    }
    if (!buyerName || !/^\d{9,15}$/.test(normalizedPhone)) {
      response.status(400).json({message: "구매자 이름과 휴대폰 번호를 확인해주세요."});
      return;
    }
    if (!await allowHttpRequestWithinLimit(request, response, {
      scope: "sales-order-create",
      subjectSuffix: ownerUid,
      maxRequests: 20,
      windowMs: 60 * 60 * 1000,
    })) return;

    const usernameSnapshot = await db.collection("usernames").doc(targetUsername).get();
    const usernameData = usernameSnapshot.data();
    if (!usernameSnapshot.exists || usernameData?.uid !== ownerUid) {
      response.status(404).json({message: "판매자 프로필을 찾을 수 없습니다."});
      return;
    }
    const publicProfileId = typeof usernameData.publicProfileId === "string" ? usernameData.publicProfileId : ownerUid;
    const publicProfileSnapshot = await db.collection("publicProfiles").doc(publicProfileId).get();
    const publicProfile = publicProfileSnapshot.data();
    if (!publicProfileSnapshot.exists || publicProfile?.ownerUid !== ownerUid) {
      response.status(404).json({message: "판매자 프로필을 찾을 수 없습니다."});
      return;
    }

    let block = findPublicLink(publicProfile.customLinks, blockId);
    const publicStorefront = publicProfile.profile?.storefront;
    const storefrontProducts = Array.isArray(publicStorefront?.products)
      ? publicStorefront.products as PublicSalesProduct[]
      : [];
    const storefrontProduct = publicStorefront?.enabled === true
      && publicStorefront?.checkoutAvailability === "internal"
      && publicStorefront?.sellerVerificationStatus === "approved"
      && blockId === `store-${productId}`
      ? storefrontProducts.find((item) => item?.id === productId)
      : undefined;
    const isStorefrontOrder = Boolean(storefrontProduct);
    if (!block && storefrontProduct) {
      block = {
        id: blockId,
        type: "sales",
        isVisible: true,
        salesConfig: {
          salesType: storefrontProduct.productType === "digital_file" ? "digital_file" : "product",
          products: [storefrontProduct],
        },
      };
    }
    if (!block || block.type !== "sales" || block.isVisible === false) {
      response.status(404).json({message: "판매 중인 상품을 찾을 수 없습니다."});
      return;
    }
    const salesType = block.salesConfig?.salesType === "digital_file" ? "digital_file" : "product";
    if (salesType !== "digital_file") {
      response.status(403).json({message: "현재 LinkZip 스토어에서는 디지털 상품만 판매할 수 있습니다."});
      return;
    }
    if (!buyerEmail) {
      response.status(400).json({message: "파일을 받을 이메일을 입력해주세요."});
      return;
    }

    const products = Array.isArray(block.salesConfig?.products)
      ? block.salesConfig.products as PublicSalesProduct[]
      : [];
    const product = products.find((item) => item?.id === productId);
    const rawAmount = product?.discountPrice ?? product?.price;
    const unitPrice = typeof rawAmount === "number" ? rawAmount : Number.NaN;
    const shippingFee = 0;
    const productAmount = Number.isSafeInteger(unitPrice) && Number.isSafeInteger(quantity)
      ? unitPrice * quantity
      : Number.NaN;
    const amount = Number.isSafeInteger(productAmount) ? productAmount + shippingFee : Number.NaN;
    const productName = cleanString(product?.name, 100);
    const stock = typeof product?.stock === "number" ? Math.max(0, Math.floor(product.stock)) : null;
    if (!product || !productName || !Number.isSafeInteger(unitPrice) || unitPrice < 100 || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10 || (stock !== null && quantity > stock) || !Number.isSafeInteger(amount) || amount < 100) {
      response.status(400).json({message: "상품 가격 정보를 확인해주세요."});
      return;
    }

    const previousOrdersSnapshot = await db.collection("users").doc(ownerUid)
      .collection("sales_orders")
      .where("buyerContactNormalized", "==", normalizedPhone)
      .limit(50)
      .get();
    const matchingOrders = previousOrdersSnapshot.docs
      .map((document) => document.data())
      .filter((order) => order.productId === productId && order.targetUsername === targetUsername);
    if (salesType === "digital_file" && matchingOrders.some((order) => order.status === "paid")) {
      response.status(409).json({message: "이미 구매한 상품입니다. 주문조회에서 다운로드 또는 배송 상태를 확인해주세요."});
      return;
    }
    const recentPendingOrder = matchingOrders.some((order) => {
      if (order.status !== "pending") return false;
      const createdAt = order.createdAt;
      return createdAt instanceof Timestamp && createdAt.toMillis() > Date.now() - 30 * 60 * 1000;
    });
    if (recentPendingOrder) {
      response.status(409).json({message: "같은 상품의 결제가 이미 진행 중입니다. 주문조회에서 상태를 확인하거나 30분 후 다시 시도해주세요."});
      return;
    }

    const privateUserSnapshot = await db.collection("users").doc(ownerUid).get();
    const sellerVerification = sellerVerificationResponse(privateUserSnapshot.data());
    if (sellerVerification.status !== "approved") {
      response.status(403).json({message: "판매자 정보 심사가 승인된 스토어에서만 결제를 진행할 수 있습니다."});
      return;
    }
    if (paymentProvider === "toss") {
      const paymentSettings = await db.collection("platformSettings").doc("payment").get();
      const marketplaceSettlementEnabled = paymentSettings.data()?.marketplaceSellerSettlementEnabled === true;
      const canCreateTossOrder = canCreateMarketplaceTossOrder({
        origin: request.get("origin") || "",
        marketplaceSettlementEnabled,
        tossSecretKey: tossSalesSecretKey.value(),
      });
      if (!canCreateTossOrder) {
        response.status(503).json({message: "운영 스토어의 토스 결제는 판매자 정산 계약 확인 후 열립니다. 로컬에서는 서로 짝이 맞는 토스 테스트 키로 결제 테스트를 진행해주세요."});
        return;
      }
    }
    const {plan: sellerPlan, entitlements: sellerEntitlements} = entitlementsForUser(privateUserSnapshot.data());
    const privateProfileLinks = findPrivateProfileLinks(privateUserSnapshot.data(), targetUsername);
    if (!isStorefrontOrder && !productWithinPlanLimit(privateProfileLinks, blockId, productId, sellerEntitlements.maxProductsPerProfile)) {
      response.status(403).json({message: sellerEntitlements.maxProductsPerProfile === null
        ? "판매 상품 정보를 확인할 수 없습니다."
        : `현재 플랜에서는 프로필당 상품을 최대 ${sellerEntitlements.maxProductsPerProfile}개까지 판매할 수 있습니다.`});
      return;
    }
    const platformFeePercent = sellerEntitlements.salesFeePercent;
    const platformFeeAmount = platformFeeFor(amount, platformFeePercent);
    const sellerNetAmount = amount - platformFeeAmount;
    const bankAccount = paymentProvider === "bank_transfer"
      ? findVerifiedAccount(privateUserSnapshot.data(), targetUsername)
      : null;
    if (paymentProvider === "bank_transfer" && !bankAccount) {
      response.status(503).json({message: "판매자의 입금 계좌가 아직 설정되지 않았습니다."});
      return;
    }

    let filePath = "";
    let fileName = "";
    if (salesType === "digital_file") {
      const privateProduct = isStorefrontOrder
        ? findPrivateStorefrontProduct(privateUserSnapshot.data(), targetUsername, productId)
        : (() => {
          const privateBlock = findPublicLink(
            findPrivateProfileLinks(privateUserSnapshot.data(), targetUsername),
            blockId,
          );
          const privateProducts = Array.isArray(privateBlock?.salesConfig?.products)
            ? privateBlock.salesConfig.products as PublicSalesProduct[]
            : [];
          return privateProducts.find((item) => item?.id === productId);
        })();
      filePath = cleanString(privateProduct?.filePath, 1024);
      fileName = cleanString(privateProduct?.fileName, 255);
      if (!filePath.startsWith(`digital-products/${ownerUid}/`)) {
        response.status(400).json({message: "판매 파일이 등록되지 않았습니다. 파일을 다시 업로드해주세요."});
        return;
      }
    }

    const orderNumber = createOrderNumber();
    const salesOrderRef = db.collection("users").doc(ownerUid).collection("sales_orders").doc();
    const paymentOrderRef = db.collection("tossPaymentOrders").doc(orderNumber);
    const idempotencyKey = randomUUID();
    const orderName = productName.slice(0, 100);
    const expiresAt = bankTransferExpiresAt();
    try {
      await db.runTransaction(async (transaction) => {
      const inventoryOrder = {ownerUid, publicProfileId, targetUsername, blockId, productId, quantity};
      const inventoryReserved = await adjustReservedInventory(transaction, inventoryOrder, "reserve");
      transaction.create(salesOrderRef, {
        blockId,
        targetUsername,
        productId,
        productName,
        amount,
        quantity,
        productAmount,
        shippingFee,
        sellerPlan,
        platformFeePercent,
        platformFeeAmount,
        sellerNetAmount,
        salesType,
        buyerName,
        buyerContact,
        buyerEmail,
        buyerEmailNormalized: normalizedEmail,
        ...(authenticatedBuyer?.uid ? {buyerUid: authenticatedBuyer.uid} : {}),
        shippingAddress: "",
        postalCode: "",
        orderRequest: "",
        orderNumber,
        buyerContactNormalized: normalizedPhone,
        status: "pending",
        fulfillmentStatus: "payment_pending",
        carrier: "",
        trackingNumber: "",
        paymentProvider,
        depositorName: paymentProvider === "bank_transfer" ? depositorName : "",
        publicProfileId,
        inventoryReserved,
        inventoryQuantity: inventoryReserved ? quantity : 0,
        ...(salesType === "digital_file" ? {fileName} : {}),
        createdAt: FieldValue.serverTimestamp(),
      });
      transaction.create(paymentOrderRef, {
        ownerUid,
        salesOrderId: salesOrderRef.id,
        publicProfileId,
        targetUsername,
        blockId,
        productId,
        productName,
        amount,
        quantity,
        productAmount,
        shippingFee,
        sellerPlan,
        platformFeePercent,
        platformFeeAmount,
        sellerNetAmount,
        salesType,
        kind: "sales",
        paymentProvider,
        depositorName: paymentProvider === "bank_transfer" ? depositorName : "",
        buyerContact,
        buyerEmail,
        buyerEmailNormalized: normalizedEmail,
        ...(authenticatedBuyer?.uid ? {buyerUid: authenticatedBuyer.uid} : {}),
        inventoryReserved,
        inventoryQuantity: inventoryReserved ? quantity : 0,
        ...(salesType === "digital_file" ? {filePath, fileName} : {}),
        status: paymentProvider === "bank_transfer" ? "WAITING_DEPOSIT" : "READY",
        idempotencyKey,
        createdAt: FieldValue.serverTimestamp(),
        expiresAt,
      });
      });
    } catch (error) {
      if (error instanceof Error && error.message === "OUT_OF_STOCK") {
        response.status(409).json({message: "방금 재고가 소진됐어요. 수량을 줄이거나 다른 상품을 선택해주세요."});
        return;
      }
      throw error;
    }

    response.status(201).json({
      id: salesOrderRef.id,
      orderNumber,
      amount,
      orderName,
      ...(paymentProvider === "bank_transfer" && bankAccount
        ? bankTransferResponse(bankAccount, depositorName, expiresAt)
        : {paymentProvider: "toss"}),
    });
  },
);

export const createTossDonationOrder = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 20,
    invoker: "public",
  },
  async (request, response) => {
    if (!setPublicPostCors(request, response)) return;

    const ownerUid = cleanString(request.body?.ownerUid, 128);
    const targetUsername = cleanString(request.body?.targetUsername, 30).toLowerCase();
    const blockId = cleanString(request.body?.blockId, 128);
    const nickname = cleanString(request.body?.nickname, 50) || "익명 후원자";
    const message = cleanString(request.body?.message, 300);
    const buyerContact = cleanString(request.body?.buyerContact, 50);
    const paymentProvider = request.body?.paymentProvider === "bank_transfer" ? "bank_transfer" : "toss";
    const depositorName = cleanString(request.body?.depositorName, 50) || nickname;
    const requestedAmount = request.body?.amount;

    if (!isValidFirebaseUid(ownerUid) || !/^[\p{L}\p{N}._-]{3,30}$/u.test(targetUsername) || !blockId) {
      response.status(400).json({message: "후원받을 프로필 정보를 확인해주세요."});
      return;
    }
    if (!Number.isSafeInteger(requestedAmount) || requestedAmount > 10000000) {
      response.status(400).json({message: "후원 금액을 확인해주세요."});
      return;
    }
    if (paymentProvider === "bank_transfer" && !/^\d{9,15}$/.test(buyerContact.replace(/\D/g, ""))) {
      response.status(400).json({message: "입금 확인 알림을 받을 휴대폰 번호를 입력해주세요."});
      return;
    }
    if (!await allowHttpRequestWithinLimit(request, response, {
      scope: "donation-order-create",
      subjectSuffix: ownerUid,
      maxRequests: 20,
      windowMs: 60 * 60 * 1000,
    })) return;

    const usernameSnapshot = await db.collection("usernames").doc(targetUsername).get();
    const usernameData = usernameSnapshot.data();
    if (!usernameSnapshot.exists || usernameData?.uid !== ownerUid) {
      response.status(404).json({message: "후원받을 프로필을 찾을 수 없습니다."});
      return;
    }
    const publicProfileId = typeof usernameData.publicProfileId === "string" ? usernameData.publicProfileId : ownerUid;
    const publicProfileSnapshot = await db.collection("publicProfiles").doc(publicProfileId).get();
    const publicProfile = publicProfileSnapshot.data();
    if (!publicProfileSnapshot.exists || publicProfile?.ownerUid !== ownerUid) {
      response.status(404).json({message: "후원받을 프로필을 찾을 수 없습니다."});
      return;
    }

    const block = findPublicLink(publicProfile.customLinks, blockId);
    if (!block || block.type !== "donation" || block.isVisible === false) {
      response.status(404).json({message: "후원 블록을 찾을 수 없습니다."});
      return;
    }
    const configuredMinimum = block.donationConfig?.minAmount;
    const minAmount = typeof configuredMinimum === "number" && Number.isSafeInteger(configuredMinimum)
      ? Math.max(configuredMinimum, 100)
      : 1000;
    if (requestedAmount < minAmount) {
      response.status(400).json({message: `최소 후원 금액은 ${minAmount.toLocaleString("ko-KR")}원입니다.`});
      return;
    }

    const orderNumber = createDonationOrderNumber();
    const donationRecordRef = db.collection("users").doc(ownerUid).collection("donations").doc();
    const paymentOrderRef = db.collection("tossPaymentOrders").doc(orderNumber);
    const idempotencyKey = randomUUID();
    const configuredName = cleanString(block.donationConfig?.mainText, 100);
    const orderName = configuredName || "도네이션";
    const privateUserSnapshot = await db.collection("users").doc(ownerUid).get();
    const {plan: sellerPlan, entitlements: sellerEntitlements} = entitlementsForUser(privateUserSnapshot.data());
    const platformFeePercent = sellerEntitlements.salesFeePercent;
    const platformFeeAmount = platformFeeFor(requestedAmount, platformFeePercent);
    const sellerNetAmount = requestedAmount - platformFeeAmount;
    const bankAccount = paymentProvider === "bank_transfer"
      ? findVerifiedAccount(privateUserSnapshot.data(), targetUsername)
      : null;
    if (paymentProvider === "bank_transfer" && !bankAccount) {
      response.status(503).json({message: "후원받을 계좌가 아직 설정되지 않았습니다."});
      return;
    }
    const expiresAt = bankTransferExpiresAt();
    await paymentOrderRef.create({
      kind: "donation",
      ownerUid,
      donationRecordId: donationRecordRef.id,
      blockId,
      targetUsername,
      nickname,
      message,
      productName: orderName,
      amount: requestedAmount,
      sellerPlan,
      platformFeePercent,
      platformFeeAmount,
      sellerNetAmount,
      paymentProvider,
      depositorName: paymentProvider === "bank_transfer" ? depositorName : "",
      buyerContact: paymentProvider === "bank_transfer" ? buyerContact : "",
      status: paymentProvider === "bank_transfer" ? "WAITING_DEPOSIT" : "READY",
      idempotencyKey,
      createdAt: FieldValue.serverTimestamp(),
      expiresAt,
    });

    response.status(201).json({
      orderNumber,
      amount: requestedAmount,
      orderName,
      ...(paymentProvider === "bank_transfer" && bankAccount
        ? bankTransferResponse(bankAccount, depositorName, expiresAt)
        : {paymentProvider: "toss"}),
    });
  },
);

export const confirmTossSalesPayment = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 30,
    invoker: "public",
    secrets: [tossSalesSecretKey],
  },
  async (request, response) => {
    if (!setPublicPostCors(request, response)) return;
    if (!canUseTossSecretForOrigin(request.get("origin") || "", tossSalesSecretKey.value())) {
      response.status(503).json({message: "현재 환경의 결제 키 설정이 올바르지 않습니다."});
      return;
    }

    const paymentKey = cleanString(request.body?.paymentKey, 200);
    const orderId = cleanString(request.body?.orderId, 64).toUpperCase();
    const returnedAmount = request.body?.amount;
    if (!paymentKey || !/^(?:LZ|DN)-\d{8}-[A-F0-9]{10}$/.test(orderId) || !Number.isSafeInteger(returnedAmount)) {
      response.status(400).json({message: "결제 승인 정보가 올바르지 않습니다."});
      return;
    }

    const orderRef = db.collection("tossPaymentOrders").doc(orderId);
    let orderData: FirebaseFirestore.DocumentData | undefined;
    let orderExpired = false;
    try {
      await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(orderRef);
        orderData = snapshot.data();
        if (!snapshot.exists || !orderData) throw new Error("ORDER_NOT_FOUND");
        const expiresAt = orderData.expiresAt instanceof Timestamp ? orderData.expiresAt.toMillis() : 0;
        if (orderData.status === "READY" && expiresAt > 0 && expiresAt <= Date.now()) {
          const restored = orderData.inventoryReserved === true && !orderData.inventoryRestoredAt
            ? await adjustReservedInventory(transaction, orderData, "restore")
            : false;
          transaction.update(orderRef, {status: "EXPIRED", expiredAt: FieldValue.serverTimestamp(), ...(restored ? {inventoryRestoredAt: FieldValue.serverTimestamp()} : {})});
          if (orderData.salesOrderId && orderData.ownerUid) {
            transaction.update(db.collection("users").doc(String(orderData.ownerUid)).collection("sales_orders").doc(String(orderData.salesOrderId)), {
              status: "cancelled", ...(restored ? {inventoryRestoredAt: FieldValue.serverTimestamp()} : {}),
            });
          }
          orderExpired = true;
          return;
        }
        const callbackDecision = assertPaymentCallbackMatchesOrder({
          localStatus: orderData.status,
          localAmount: orderData.amount,
          callbackAmount: returnedAmount,
          storedPaymentKey: orderData.paymentKey,
          pendingPaymentKey: orderData.pendingPaymentKey,
          callbackPaymentKey: paymentKey,
        });
        if (callbackDecision === "start-confirmation") {
          transaction.update(orderRef, {
            status: "CONFIRMING",
            pendingPaymentKey: paymentKey,
            confirmingAt: FieldValue.serverTimestamp(),
          });
        }
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const message = code === "AMOUNT_MISMATCH"
        ? "결제 금액이 주문 금액과 일치하지 않습니다."
        : code === "PAYMENT_KEY_MISMATCH" ? "이 주문에 발급된 결제 정보와 일치하지 않습니다."
        : code === "ORDER_INVALID_STATUS" ? "결제할 수 없는 주문 상태입니다." : "주문을 찾을 수 없습니다.";
      response.status(400).json({message});
      return;
    }

    if (orderExpired) {
      response.status(400).json({message: "결제 가능 시간이 지나 주문이 취소됐습니다. 상품을 다시 주문해주세요."});
      return;
    }

    if (!orderData) {
      response.status(404).json({message: "주문을 찾을 수 없습니다."});
      return;
    }
    if (orderData.status === "PAID") {
      const digitalDownload = await createDigitalDownload(orderData, orderRef, orderId);
      response.status(200).json({
        kind: orderData.kind || "sales",
        orderNumber: orderId,
        productName: orderData.productName,
        amount: orderData.amount,
        nickname: orderData.nickname || "",
        method: orderData.paymentMethod || "",
        approvedAt: orderData.approvedAt || null,
        targetUsername: orderData.targetUsername,
        ...digitalDownload,
      });
      return;
    }

    const authorization = Buffer.from(`${tossSalesSecretKey.value()}:`, "utf8").toString("base64");
    let tossResponse: globalThis.Response;
    try {
      tossResponse = await fetch("https://api.tosspayments.com/v1/payments/confirm", {
        method: "POST",
        headers: {
          Authorization: `Basic ${authorization}`,
          "Content-Type": "application/json",
          "Idempotency-Key": String(orderData.idempotencyKey),
        },
        body: JSON.stringify({paymentKey, orderId, amount: orderData.amount}),
      });
    } catch (error) {
      await orderRef.update({
        lastErrorAt: FieldValue.serverTimestamp(),
      });
      logger.error("Toss payment confirmation network error", paymentOperationalEvent(
        OPERATIONAL_EVENT_CODES.paymentConfirmationNetworkError,
        {orderNumber: orderId, paymentKind: orderData.kind || "sales", error},
      ));
      response.status(502).json({message: "결제 승인 결과를 확인 중입니다. 잠시 후 주문 상태에 자동 반영됩니다."});
      return;
    }

    const tossResult = await tossResponse.json().catch(() => ({})) as Record<string, unknown>;
    if (!tossResponse.ok) {
      const retryable = isTossConfirmationOutcomeUncertain(tossResponse.status, tossResult.code);
      await orderRef.update({
        ...(retryable ? {} : {status: "READY", pendingPaymentKey: FieldValue.delete()}),
        lastErrorCode: typeof tossResult.code === "string" ? tossResult.code : "UNKNOWN",
        lastErrorAt: FieldValue.serverTimestamp(),
      });
      response.status(tossResponse.status >= 500 ? 502 : 400).json({
        message: typeof tossResult.message === "string" ? tossResult.message : "결제를 승인하지 못했습니다.",
      });
      return;
    }

    if (!providerPaymentMatches({orderId, amount: Number(orderData.amount), paymentKey, provider: tossResult})) {
      logger.error("Toss payment response did not match the stored order", paymentOperationalEvent(
        OPERATIONAL_EVENT_CODES.paymentConfirmationMismatch,
        {orderNumber: orderId, paymentKind: orderData.kind || "sales"},
      ));
      response.status(502).json({message: "결제 승인 결과를 확인하지 못했습니다. 고객센터에 문의해주세요."});
      return;
    }

    const ownerUid = String(orderData.ownerUid);
    const paymentMethod = typeof tossResult.method === "string" ? tossResult.method : "";
    const approvedAt = typeof tossResult.approvedAt === "string" ? tossResult.approvedAt : null;
    if (orderData.kind === "donation") {
      const donationRecordId = String(orderData.donationRecordId);
      const donationRef = db.collection("users").doc(ownerUid).collection("donations").doc(donationRecordId);
      const publicDonationRef = db.collection("users").doc(ownerUid).collection("publicDonations").doc(donationRecordId);
      const donationRecord = {
        blockId: orderData.blockId,
        targetUsername: orderData.targetUsername,
        nickname: orderData.nickname,
        message: orderData.message,
        amount: orderData.amount,
        sellerPlan: orderData.sellerPlan,
        platformFeePercent: orderData.platformFeePercent,
        platformFeeAmount: orderData.platformFeeAmount,
        sellerNetAmount: orderData.sellerNetAmount,
        paymentId: orderId,
        paymentProvider: "toss",
        createdAt: FieldValue.serverTimestamp(),
      };
      await db.runTransaction(async (transaction) => {
        transaction.update(orderRef, {
          status: "PAID",
          paymentKey,
          pendingPaymentKey: FieldValue.delete(),
          paymentMethod,
          approvedAt,
          paidAt: FieldValue.serverTimestamp(),
        });
        transaction.set(donationRef, donationRecord);
        transaction.set(publicDonationRef, {
          blockId: donationRecord.blockId,
          targetUsername: donationRecord.targetUsername,
          nickname: donationRecord.nickname,
          message: donationRecord.message,
          amount: donationRecord.amount,
          createdAt: FieldValue.serverTimestamp(),
        });
        writePlatformFeeLedger(transaction, orderId, ownerUid, orderData, "toss");
      });
    } else {
      const salesOrderId = String(orderData.salesOrderId);
      const salesOrderRef = db.collection("users").doc(ownerUid).collection("sales_orders").doc(salesOrderId);
      await db.runTransaction(async (transaction) => {
        transaction.update(orderRef, {
          status: "PAID",
          paymentKey,
          pendingPaymentKey: FieldValue.delete(),
          paymentMethod,
          approvedAt,
          paidAt: FieldValue.serverTimestamp(),
        });
        transaction.update(salesOrderRef, {
          status: "paid",
          fulfillmentStatus: "preparing",
          paymentProvider: "toss",
          paymentMethod,
          paidAt: approvedAt,
        });
        writePlatformFeeLedger(transaction, orderId, ownerUid, orderData, "toss");
      });
    }

    response.status(200).json({
      kind: orderData.kind || "sales",
      orderNumber: orderId,
      productName: orderData.productName,
      amount: orderData.amount,
      nickname: orderData.nickname || "",
      method: paymentMethod,
      approvedAt,
      targetUsername: orderData.targetUsername,
      ...await createDigitalDownload({...orderData, status: "PAID"}, orderRef, orderId),
    });
  },
);

const recordPaymentIncident = async (
  kind: string,
  orderNumber: string,
  details: Record<string, unknown>,
) => {
  const incidentId = `${orderNumber}-${kind}-${Date.now()}`.replace(/[^A-Za-z0-9_-]/g, "-");
  await db.collection("paymentIncidents").doc(incidentId).set({
    kind,
    orderNumber,
    status: "open",
    details,
    createdAt: FieldValue.serverTimestamp(),
  });
};

export const refundTossPayment = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 30,
    invoker: "public",
    secrets: [tossSecretKey, tossSalesSecretKey, tossBillingSecretKey],
  },
  async (request, response) => {
    if (!setPublicPostCors(request, response)) return;
    let caller: Awaited<ReturnType<typeof requireAuthenticatedUser>>;
    try {
      caller = await requireAuthenticatedUser(request);
    } catch {
      response.status(401).json({message: "로그인이 필요합니다."});
      return;
    }

    const orderNumber = cleanString(request.body?.orderNumber, 64).toUpperCase();
    const cancelReason = cleanString(request.body?.reason, 200) || "고객 요청 환불";
    const requestedAmount = request.body?.amount === undefined || request.body?.amount === null || request.body?.amount === ""
      ? undefined
      : Number(request.body.amount);
    if (!/^(?:LZ|DN|MB)-\d{8}-[A-F0-9]{10}$/.test(orderNumber)) {
      response.status(400).json({message: "주문번호를 확인해주세요."});
      return;
    }

    const orderRef = db.collection("tossPaymentOrders").doc(orderNumber);
    const requestId = randomUUID();
    let paymentKey = "";
    let refundSecret = "";
    let previousStatus = "";
    let refundPlan: ReturnType<typeof planPaymentRefund> | null = null;
    let membershipRefundState: {uid: string; previousStatus: string; previousBillingAttemptAt: unknown} | null = null;
    try {
      await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(orderRef);
        const data = snapshot.data();
        if (!snapshot.exists || !data) throw new Error("ORDER_NOT_FOUND");
        const ledgerRef = db.collection("platformFeeLedger").doc(orderNumber);
        const ledgerSnapshot = await transaction.get(ledgerRef);
        if (["requesting", "requested", "in_progress", "completed"].includes(ledgerSnapshot.data()?.payoutStatus)) {
          throw new Error("PAYOUT_ALREADY_STARTED");
        }
        const canManage = data.kind === "membership"
          ? isSiteAdmin(caller as unknown as Record<string, unknown>)
          : data.ownerUid === caller.uid;
        if (!canManage) throw new Error("FORBIDDEN");
        if (!["toss", "toss_billing"].includes(data.paymentProvider) || typeof data.paymentKey !== "string" || !data.paymentKey) {
          throw new Error("NOT_TOSS_PAYMENT");
        }
        const paymentSecretRole = tossSecretRoleForPayment(data);
        const paymentSecret = paymentSecretRole === "sales"
          ? tossSalesSecretKey.value()
          : paymentSecretRole === "billing" ? tossBillingSecretKey.value() : tossSecretKey.value();
        if (!canUseTossSecretForOrigin(request.get("origin") || "", paymentSecret)) {
          throw new Error("PAYMENT_ENVIRONMENT_MISMATCH");
        }
        refundSecret = paymentSecret;
        if (data.status !== "PAID" && data.status !== "PARTIALLY_REFUNDED") {
          throw new Error(data.status === "REFUNDING" ? "REFUND_IN_PROGRESS" : "INVALID_STATUS");
        }
        refundPlan = planPaymentRefund({
          paidAmount: data.amount,
          refundedAmount: data.refundedAmount,
          requestedAmount,
        });
        if (data.kind === "membership") {
          if (!refundPlan.isFullRefund) throw new Error("MEMBERSHIP_PARTIAL_REFUND_UNSUPPORTED");
          const membershipUid = cleanString(data.ownerUid, 128);
          const subscriptionRef = db.collection("membershipSubscriptions").doc(membershipUid);
          const subscription = await transaction.get(subscriptionRef);
          const subscriptionData = subscription.data();
          if (data.paymentProvider === "toss_billing"
            && (!subscription.exists || subscriptionData?.lastOrderNumber !== orderNumber)) {
            throw new Error("MEMBERSHIP_ORDER_NOT_CURRENT");
          }
          const leaseExpiresAt = subscriptionData?.billingLeaseExpiresAt instanceof Timestamp
            ? subscriptionData.billingLeaseExpiresAt.toMillis() : 0;
          if (leaseExpiresAt > Date.now()) throw new Error("MEMBERSHIP_CHARGE_IN_PROGRESS");
          membershipRefundState = {
            uid: membershipUid,
            previousStatus: cleanString(subscriptionData?.status, 30) || "active",
            previousBillingAttemptAt: subscriptionData?.billingAttemptAt || null,
          };
          if (subscription.exists) {
            transaction.set(subscriptionRef, {
              status: "refund_pending",
              billingAttemptAt: null,
              billingLeaseId: `refund-${requestId}`,
              billingLeaseExpiresAt: Timestamp.fromMillis(Date.now() + 15 * 60 * 1000),
              updatedAt: FieldValue.serverTimestamp(),
            }, {merge: true});
          }
        }
        paymentKey = data.paymentKey;
        previousStatus = data.status;
        transaction.update(orderRef, {
          status: "REFUNDING",
          refundRequest: {
            id: requestId,
            amount: refundPlan.refundAmount,
            reason: cancelReason,
            requestedBy: caller.uid,
            requestedAt: Timestamp.now(),
            previousStatus,
          },
        });
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages: Record<string, string> = {
        ORDER_NOT_FOUND: "결제 주문을 찾을 수 없습니다.",
        FORBIDDEN: "이 결제를 환불할 권한이 없습니다.",
        NOT_TOSS_PAYMENT: "토스 결제 주문만 이 기능으로 환불할 수 있습니다.",
        PAYMENT_ENVIRONMENT_MISMATCH: "현재 환경의 결제 키 설정이 올바르지 않습니다.",
        REFUND_IN_PROGRESS: "이미 환불 처리가 진행 중입니다.",
        PAYOUT_ALREADY_STARTED: "정산이 시작된 주문은 자동 환불할 수 없습니다. 정산 회수 여부를 확인한 뒤 수동 처리해주세요.",
        INVALID_STATUS: "환불할 수 없는 결제 상태입니다.",
        INVALID_PAID_AMOUNT: "결제 금액 정보가 올바르지 않습니다.",
        INVALID_REFUNDED_AMOUNT: "기존 환불 금액 정보가 올바르지 않습니다.",
        INVALID_REFUND_AMOUNT: "환불 금액은 1원 이상의 정수여야 합니다.",
        REFUND_EXCEEDS_REMAINING: "남은 결제 금액보다 많이 환불할 수 없습니다.",
        MEMBERSHIP_PARTIAL_REFUND_UNSUPPORTED: "멤버십 부분 환불은 자동 처리할 수 없습니다. 환불 정책 확인 후 수동 처리해주세요.",
        MEMBERSHIP_ORDER_NOT_CURRENT: "현재 이용 중인 멤버십의 최근 결제만 자동 환불할 수 있습니다.",
        MEMBERSHIP_CHARGE_IN_PROGRESS: "자동결제를 처리 중입니다. 결제 결과를 확인한 뒤 환불해주세요.",
      };
      response.status(code === "FORBIDDEN" ? 403 : ["REFUND_IN_PROGRESS", "PAYOUT_ALREADY_STARTED", "MEMBERSHIP_CHARGE_IN_PROGRESS"].includes(code) ? 409 : 400)
        .json({message: messages[code] || "환불 요청을 확인하지 못했습니다."});
      return;
    }

    if (!refundPlan) {
      response.status(500).json({message: "환불 금액을 계산하지 못했습니다."});
      return;
    }
    const resolvedRefundPlan = refundPlan as ReturnType<typeof planPaymentRefund>;
    if (!refundSecret) {
      response.status(500).json({message: "환불 결제 환경을 확인하지 못했습니다."});
      return;
    }
    const authorization = Buffer.from(`${refundSecret}:`, "utf8").toString("base64");
    let tossResponse: globalThis.Response;
    let tossResult: Record<string, unknown> = {};
    try {
      tossResponse = await fetch(`https://api.tosspayments.com/v1/payments/${encodeURIComponent(paymentKey)}/cancel`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${authorization}`,
          "Content-Type": "application/json",
          "Idempotency-Key": requestId,
        },
        body: JSON.stringify({
          cancelReason,
          ...(!resolvedRefundPlan.isFullRefund ? {cancelAmount: resolvedRefundPlan.refundAmount} : {}),
        }),
      });
      tossResult = await tossResponse.json().catch(() => ({})) as Record<string, unknown>;
    } catch (error) {
      await orderRef.update({
        lastRefundErrorCode: "NETWORK_ERROR",
        lastRefundErrorAt: FieldValue.serverTimestamp(),
      });
      await recordPaymentIncident("refund-network-error", orderNumber, {requestId});
      logger.error("Toss refund network error", paymentOperationalEvent(
        OPERATIONAL_EVENT_CODES.paymentRefundNetworkError,
        {orderNumber, requestId, error},
      ));
      response.status(502).json({message: "환불 결과를 확인 중입니다. 중복 요청하지 말고 잠시 후 주문 상태를 확인해주세요."});
      return;
    }

    if (!tossResponse.ok) {
      const errorCode = cleanString(tossResult.code, 100) || "UNKNOWN";
      const retryable = tossResponse.status >= 500;
      const updates: Promise<unknown>[] = [orderRef.update({
        ...(retryable ? {} : {status: previousStatus, refundRequest: FieldValue.delete()}),
        lastRefundErrorCode: errorCode,
        lastRefundErrorAt: FieldValue.serverTimestamp(),
      })];
      if (!retryable && membershipRefundState) {
        const state = membershipRefundState as {uid: string; previousStatus: string; previousBillingAttemptAt: unknown};
        updates.push(db.collection("membershipSubscriptions").doc(state.uid).set({
          status: state.previousStatus,
          billingAttemptAt: state.previousBillingAttemptAt,
          billingLeaseId: FieldValue.delete(),
          billingLeaseExpiresAt: FieldValue.delete(),
          updatedAt: FieldValue.serverTimestamp(),
        }, {merge: true}));
      }
      await Promise.all(updates);
      await recordPaymentIncident("refund-api-error", orderNumber, {requestId, errorCode, httpStatus: tossResponse.status});
      logger.error("Toss refund provider error", paymentOperationalEvent(
        OPERATIONAL_EVENT_CODES.paymentRefundProviderError,
        {orderNumber, requestId, errorCode, httpStatus: tossResponse.status, retryable},
      ));
      response.status(tossResponse.status >= 500 ? 502 : 400).json({
        message: cleanString(tossResult.message, 200) || "환불을 완료하지 못했습니다.",
      });
      return;
    }

    const refreshedOrder = (await orderRef.get()).data();
    const refundDecision = decidePaymentReconciliation({
      orderId: orderNumber,
      localStatus: "REFUNDING",
      localAmount: resolvedRefundPlan.remainingBeforeRefund + resolvedRefundPlan.previouslyRefundedAmount,
      localRefundedAmount: resolvedRefundPlan.previouslyRefundedAmount,
      requestedRefundAmount: resolvedRefundPlan.refundAmount,
      providerOrderId: tossResult.orderId,
      providerTotalAmount: tossResult.totalAmount,
      providerStatus: tossResult.status,
      providerCancels: tossResult.cancels,
      localPaymentKey: paymentKey,
      providerPaymentKey: tossResult.paymentKey,
    });
    const ownerUid = cleanString(refreshedOrder?.ownerUid, 128);
    if (refundDecision.action !== "finalize-refund"
      || refundDecision.refundedAmount !== resolvedRefundPlan.totalRefundedAmount
      || !ownerUid) {
      await recordPaymentIncident("refund-response-mismatch", orderNumber, {
        requestId,
        providerOrderId: cleanString(tossResult.orderId, 64),
        reconciliationReason: refundDecision.action === "manual-review" ? refundDecision.reason : "unexpected-refund-total",
      });
      logger.error("Toss refund response did not match stored order", paymentOperationalEvent(
        OPERATIONAL_EVENT_CODES.paymentRefundMismatch,
        {orderNumber, requestId},
      ));
      response.status(502).json({message: "환불은 접수됐지만 결과 대사가 필요합니다. 고객센터에서 확인해주세요."});
      return;
    }

    await db.runTransaction(async (transaction) => {
      const current = await transaction.get(orderRef);
      const data = current.data();
      if (data?.refundRequest?.id !== requestId) throw new Error("REFUND_REQUEST_CHANGED");
      const membershipSubscriptionRef = data?.kind === "membership"
        ? db.collection("membershipSubscriptions").doc(String(data.ownerUid)) : null;
      const membershipSubscription = membershipSubscriptionRef
        ? await transaction.get(membershipSubscriptionRef) : null;
      if (membershipSubscription?.exists
        && membershipSubscription.data()?.billingLeaseId !== `refund-${requestId}`) {
        throw new Error("MEMBERSHIP_REFUND_LOCK_CHANGED");
      }
      const inventoryRestored = resolvedRefundPlan.isFullRefund && data?.kind === "sales" && data.inventoryReserved === true && !data.inventoryRestoredAt
        ? await adjustReservedInventory(transaction, data, "restore")
        : false;
      transaction.update(orderRef, {
        status: resolvedRefundPlan.nextStatus,
        refundedAmount: resolvedRefundPlan.totalRefundedAmount,
        lastRefundedAmount: resolvedRefundPlan.refundAmount,
        refundReason: cancelReason,
        refundedAt: FieldValue.serverTimestamp(),
        refundRequest: FieldValue.delete(),
        lastRefundErrorCode: FieldValue.delete(),
        ...(inventoryRestored ? {inventoryRestoredAt: FieldValue.serverTimestamp()} : {}),
      });
      if (data?.salesOrderId) {
        transaction.update(
          db.collection("users").doc(ownerUid).collection("sales_orders").doc(String(data.salesOrderId)),
          {
            refundedAmount: resolvedRefundPlan.totalRefundedAmount,
            refundStatus: resolvedRefundPlan.isFullRefund ? "refunded" : "partially_refunded",
            ...(resolvedRefundPlan.isFullRefund ? {status: "cancelled"} : {}),
            ...(inventoryRestored ? {inventoryRestoredAt: FieldValue.serverTimestamp()} : {}),
          },
        );
      }
      if (data?.kind === "donation" && data.donationRecordId) {
        const donationId = String(data.donationRecordId);
        transaction.set(db.collection("users").doc(ownerUid).collection("donations").doc(donationId), {
          refundedAmount: resolvedRefundPlan.totalRefundedAmount,
          refundStatus: resolvedRefundPlan.isFullRefund ? "refunded" : "partially_refunded",
          refundedAt: FieldValue.serverTimestamp(),
        }, {merge: true});
        if (resolvedRefundPlan.isFullRefund) {
          transaction.delete(db.collection("users").doc(ownerUid).collection("publicDonations").doc(donationId));
        }
      }
      if (data?.kind !== "membership") {
        transaction.set(db.collection("platformFeeLedger").doc(orderNumber), {
          refundedAmount: resolvedRefundPlan.totalRefundedAmount,
          collectionStatus: resolvedRefundPlan.isFullRefund ? "refunded" : "partially_refunded",
          payoutStatus: resolvedRefundPlan.isFullRefund ? "refunded" : "review_required",
          updatedAt: FieldValue.serverTimestamp(),
        }, {merge: true});
      }
      if (data?.kind === "membership" && resolvedRefundPlan.isFullRefund) {
        if (membershipSubscriptionRef && membershipSubscription?.exists) {
          transaction.set(membershipSubscriptionRef, {
            status: "cancel_at_period_end",
            cancelAtPeriodEnd: true,
            periodEndsAt: Timestamp.now(),
            nextBillingAt: null,
            billingAttemptAt: null,
            billingKeyDeletionPending: true,
            billingLeaseId: FieldValue.delete(),
            billingLeaseExpiresAt: FieldValue.delete(),
            updatedAt: FieldValue.serverTimestamp(),
          }, {merge: true});
        }
        transaction.set(db.collection("users").doc(ownerUid), {
          membershipPreviousPlan: data.planId,
          membershipPlan: "basic",
          membershipSubscriptionStatus: "cancel_at_period_end",
          membershipNextBillingAt: null,
          membershipExpiredAt: FieldValue.serverTimestamp(),
          membershipUpdatedAt: FieldValue.serverTimestamp(),
        }, {merge: true});
      }
    });

    if (membershipRefundState && resolvedRefundPlan.isFullRefund) {
      await syncProfilePlanVisibility((membershipRefundState as {uid: string}).uid, "basic");
    }

    response.status(200).json({
      orderNumber,
      status: resolvedRefundPlan.nextStatus,
      refundedAmount: resolvedRefundPlan.totalRefundedAmount,
      remainingAmount: Math.max(0, resolvedRefundPlan.remainingBeforeRefund - resolvedRefundPlan.refundAmount),
    });
  },
);

const enqueueBankTransferNotification = async (
  orderNumber: string,
  orderData: FirebaseFirestore.DocumentData,
) => {
  const phone = cleanString(orderData.buyerContact, 50).replace(/\D/g, "");
  if (!phone) return;
  await db.collection("paymentNotifications").doc(`${orderNumber}-paid`).set({
    event: "bank_transfer_confirmed",
    channel: "alimtalk",
    orderNumber,
    kind: orderData.kind || "sales",
    recipientPhone: phone,
    templateVariables: {
      orderNumber,
      productName: cleanString(orderData.productName, 100),
      amount: Number(orderData.amount) || 0,
    },
    status: "pending_configuration",
    createdAt: FieldValue.serverTimestamp(),
  }, {merge: true});
};

const manageableBankTransferStatuses = new Set(["WAITING_DEPOSIT", "DEPOSIT_REPORTED"]);

export const reportBankTransferDeposit = onRequest(
  {region: "asia-northeast3", memory: "256MiB", timeoutSeconds: 20, invoker: "public"},
  async (request, response) => {
    if (!setPublicPostCors(request, response)) return;
    const orderNumber = cleanString(request.body?.orderNumber, 64).toUpperCase();
    const buyerContact = cleanString(request.body?.buyerContact, 50).replace(/\D/g, "");
    if (!/^(?:LZ|DN|MB)-\d{8}-[A-F0-9]{10}$/.test(orderNumber) || !/^\d{9,15}$/.test(buyerContact)) {
      response.status(400).json({message: "주문번호와 주문 시 입력한 휴대폰 번호를 확인해주세요."});
      return;
    }

    const orderRef = db.collection("tossPaymentOrders").doc(orderNumber);
    const snapshot = await orderRef.get();
    const orderData = snapshot.data();
    const storedContact = cleanString(orderData?.buyerContact, 50).replace(/\D/g, "");
    if (!snapshot.exists || !orderData || orderData.paymentProvider !== "bank_transfer" || storedContact !== buyerContact) {
      response.status(404).json({message: "일치하는 계좌이체 주문을 찾을 수 없습니다."});
      return;
    }
    if (orderData.status === "DEPOSIT_REPORTED") {
      response.status(200).json({orderNumber, status: "DEPOSIT_REPORTED", alreadyReported: true});
      return;
    }
    if (orderData.status !== "WAITING_DEPOSIT") {
      response.status(400).json({message: "입금 확인을 요청할 수 없는 주문 상태입니다."});
      return;
    }
    const expiresAt = orderData.expiresAt instanceof Timestamp ? orderData.expiresAt.toMillis() : 0;
    if (expiresAt > 0 && expiresAt <= Date.now()) {
      await db.runTransaction(async (transaction) => {
        const current = await transaction.get(orderRef);
        const data = current.data();
        if (!data || !manageableBankTransferStatuses.has(data.status)) return;
        const restored = data.inventoryReserved === true && !data.inventoryRestoredAt
          ? await adjustReservedInventory(transaction, data, "restore")
          : false;
        transaction.update(orderRef, {
          status: "EXPIRED",
          expiredAt: FieldValue.serverTimestamp(),
          ...(restored ? {inventoryRestoredAt: FieldValue.serverTimestamp()} : {}),
        });
        if (data.salesOrderId && data.ownerUid) {
          transaction.update(db.collection("users").doc(String(data.ownerUid)).collection("sales_orders").doc(String(data.salesOrderId)), {
            status: "cancelled",
            ...(restored ? {inventoryRestoredAt: FieldValue.serverTimestamp()} : {}),
          });
        }
      });
      response.status(400).json({message: "입금 기한이 지난 주문입니다."});
      return;
    }
    await orderRef.update({
      status: "DEPOSIT_REPORTED",
      depositReportedAt: FieldValue.serverTimestamp(),
    });
    response.status(200).json({orderNumber, status: "DEPOSIT_REPORTED"});
  },
);

export const manageBankTransferOrder = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 30,
    invoker: "public",
  },
  async (request, response) => {
    if (!setPublicPostCors(request, response)) return;
    let caller: Awaited<ReturnType<typeof requireAuthenticatedUser>>;
    try {
      caller = await requireAuthenticatedUser(request);
    } catch {
      response.status(401).json({message: "로그인이 필요합니다."});
      return;
    }

    const orderNumber = cleanString(request.body?.orderNumber, 64).toUpperCase();
    const requestedAction = request.body?.action;
    const action = requestedAction === "cancel" || requestedAction === "restore" ? requestedAction : "confirm";
    if (!/^(?:LZ|DN|MB)-\d{8}-[A-F0-9]{10}$/.test(orderNumber)) {
      response.status(400).json({message: "주문번호를 확인해주세요."});
      return;
    }
    const orderRef = db.collection("tossPaymentOrders").doc(orderNumber);
    const snapshot = await orderRef.get();
    const orderData = snapshot.data();
    if (!snapshot.exists || !orderData || orderData.paymentProvider !== "bank_transfer") {
      response.status(404).json({message: "계좌이체 주문을 찾을 수 없습니다."});
      return;
    }
    const canManage = orderData.kind === "membership"
      ? isSiteAdmin(caller as unknown as Record<string, unknown>)
      : orderData.ownerUid === caller.uid;
    if (!canManage) {
      response.status(403).json({message: "이 주문을 처리할 권한이 없습니다."});
      return;
    }
    if (action === "restore") {
      if (orderData.status !== "CANCELLED") {
        response.status(400).json({message: "취소된 주문만 입금 대기로 되돌릴 수 있습니다."});
        return;
      }
      const ownerUid = cleanString(orderData.ownerUid, 128);
      const salesOrderRef = orderData.salesOrderId
        ? db.collection("users").doc(ownerUid).collection("sales_orders").doc(String(orderData.salesOrderId))
        : null;
      try {
        await db.runTransaction(async (transaction) => {
          const current = await transaction.get(orderRef);
          const currentData = current.data();
          if (currentData?.status !== "CANCELLED") throw new Error("ORDER_ALREADY_PROCESSED");
          const inventoryReserved = currentData.inventoryReserved === true && currentData.inventoryRestoredAt
            ? await adjustReservedInventory(transaction, currentData, "reserve")
            : currentData.inventoryReserved === true;
          transaction.update(orderRef, {
            status: "WAITING_DEPOSIT",
            expiresAt: bankTransferExpiresAt(),
            cancelledAt: FieldValue.delete(),
            depositReportedAt: FieldValue.delete(),
            ...(inventoryReserved ? {inventoryRestoredAt: FieldValue.delete()} : {}),
          });
          if (salesOrderRef) transaction.update(salesOrderRef, {
            status: "pending",
            ...(inventoryReserved ? {inventoryRestoredAt: FieldValue.delete()} : {}),
          });
        });
      } catch (error) {
        if (error instanceof Error && error.message === "ORDER_ALREADY_PROCESSED") {
          response.status(409).json({message: "이미 상태가 변경된 주문입니다."});
          return;
        }
        throw error;
      }
      response.status(200).json({orderNumber, status: "WAITING_DEPOSIT"});
      return;
    }
    if (orderData.status === "PAID" && action === "confirm") {
      response.status(200).json({orderNumber, status: "PAID", alreadyProcessed: true});
      return;
    }
    if (!manageableBankTransferStatuses.has(orderData.status)) {
      response.status(400).json({message: "처리할 수 없는 주문 상태입니다."});
      return;
    }
    const ownerUid = cleanString(orderData.ownerUid, 128);
    const salesOrderRef = orderData.salesOrderId
      ? db.collection("users").doc(ownerUid).collection("sales_orders").doc(String(orderData.salesOrderId))
      : null;
    const expiresAt = orderData.expiresAt instanceof Timestamp ? orderData.expiresAt.toMillis() : 0;
    if (action === "confirm" && expiresAt > 0 && expiresAt <= Date.now()) {
      await db.runTransaction(async (transaction) => {
        const current = await transaction.get(orderRef);
        const currentData = current.data();
        if (!currentData || !manageableBankTransferStatuses.has(currentData.status)) return;
        const restored = currentData.inventoryReserved === true && !currentData.inventoryRestoredAt
          ? await adjustReservedInventory(transaction, currentData, "restore")
          : false;
        transaction.update(orderRef, {
          status: "EXPIRED",
          expiredAt: FieldValue.serverTimestamp(),
          ...(restored ? {inventoryRestoredAt: FieldValue.serverTimestamp()} : {}),
        });
        if (salesOrderRef) transaction.update(salesOrderRef, {
          status: "cancelled",
          ...(restored ? {inventoryRestoredAt: FieldValue.serverTimestamp()} : {}),
        });
      });
      response.status(400).json({message: "입금 기한이 지난 주문입니다."});
      return;
    }
    if (action === "cancel") {
      try {
        await db.runTransaction(async (transaction) => {
          const current = await transaction.get(orderRef);
          const currentData = current.data();
          if (!manageableBankTransferStatuses.has(currentData?.status)) throw new Error("ORDER_ALREADY_PROCESSED");
          const restored = currentData?.inventoryReserved === true && !currentData.inventoryRestoredAt
            ? await adjustReservedInventory(transaction, currentData, "restore")
            : false;
          transaction.update(orderRef, {
            status: "CANCELLED",
            cancelledAt: FieldValue.serverTimestamp(),
            ...(restored ? {inventoryRestoredAt: FieldValue.serverTimestamp()} : {}),
          });
          if (salesOrderRef) transaction.update(salesOrderRef, {
            status: "cancelled",
            ...(restored ? {inventoryRestoredAt: FieldValue.serverTimestamp()} : {}),
          });
        });
      } catch (error) {
        if (error instanceof Error && error.message === "ORDER_ALREADY_PROCESSED") {
          response.status(409).json({message: "이미 처리된 주문입니다."});
          return;
        }
        throw error;
      }
      response.status(200).json({orderNumber, status: "CANCELLED"});
      return;
    }

    const paidAt = Timestamp.now();
    try {
      await db.runTransaction(async (transaction) => {
        const current = await transaction.get(orderRef);
        if (!manageableBankTransferStatuses.has(current.data()?.status)) throw new Error("ORDER_ALREADY_PROCESSED");
        transaction.update(orderRef, {
          status: "PAID",
          paymentMethod: "계좌이체",
          approvedAt: paidAt.toDate().toISOString(),
          paidAt,
          confirmedBy: caller.uid,
        });
        if (orderData.kind === "membership") {
          const billingCycle = orderData.billingCycle as MembershipBillingCycle;
          const periodStartedAt = new Date();
          const periodEndsAt = membershipPeriodEnd(billingCycle);
          transaction.update(orderRef, {
            periodStartedAt: Timestamp.fromDate(periodStartedAt),
            periodEndsAt: Timestamp.fromDate(periodEndsAt),
          });
          transaction.set(db.collection("users").doc(ownerUid), {
            membershipPlan: orderData.planId,
            membershipBillingCycle: billingCycle,
            membershipPeriodStartedAt: Timestamp.fromDate(periodStartedAt),
            membershipPeriodEndsAt: Timestamp.fromDate(periodEndsAt),
            membershipPaymentProvider: "bank_transfer",
            membershipUpdatedAt: FieldValue.serverTimestamp(),
          }, {merge: true});
        } else if (orderData.kind === "donation") {
          const donationRef = db.collection("users").doc(ownerUid).collection("donations")
            .doc(String(orderData.donationRecordId));
          const publicDonationRef = db.collection("users").doc(ownerUid).collection("publicDonations")
            .doc(String(orderData.donationRecordId));
          transaction.set(donationRef, {
            blockId: orderData.blockId,
            targetUsername: orderData.targetUsername,
            nickname: orderData.nickname,
            message: orderData.message,
            amount: orderData.amount,
            sellerPlan: orderData.sellerPlan,
            platformFeePercent: orderData.platformFeePercent,
            platformFeeAmount: orderData.platformFeeAmount,
            sellerNetAmount: orderData.sellerNetAmount,
            paymentId: orderNumber,
            paymentProvider: "bank_transfer",
            createdAt: paidAt,
          });
          transaction.set(publicDonationRef, {
            blockId: orderData.blockId,
            targetUsername: orderData.targetUsername,
            nickname: orderData.nickname,
            message: orderData.message,
            amount: orderData.amount,
            createdAt: paidAt,
          });
          writePlatformFeeLedger(transaction, orderNumber, ownerUid, orderData, "bank_transfer");
        } else if (salesOrderRef) {
          transaction.update(salesOrderRef, {
            status: "paid",
            fulfillmentStatus: orderData.salesType === "digital_file" ? "delivered" : "preparing",
            paymentProvider: "bank_transfer",
            paymentMethod: "계좌이체",
            paidAt: paidAt.toDate().toISOString(),
          });
          writePlatformFeeLedger(transaction, orderNumber, ownerUid, orderData, "bank_transfer");
        }
      });
    } catch (error) {
      if (error instanceof Error && error.message === "ORDER_ALREADY_PROCESSED") {
        response.status(409).json({message: "이미 처리된 주문입니다."});
        return;
      }
      throw error;
    }
    if (orderData.kind === "membership") {
      await syncProfilePlanVisibility(ownerUid, orderData.planId as MembershipPlan);
    }
    const download = await createDigitalDownload({...orderData, status: "PAID"}, orderRef, orderNumber);
    await enqueueBankTransferNotification(orderNumber, orderData);
    response.status(200).json({orderNumber, status: "PAID", ...download});
  },
);

export const listBankTransferOrders = onRequest(
  {region: "asia-northeast3", memory: "256MiB", timeoutSeconds: 20, invoker: "public"},
  async (request, response) => {
    if (!setPublicPostCors(request, response)) return;
    let caller: Awaited<ReturnType<typeof requireAuthenticatedUser>>;
    try {
      caller = await requireAuthenticatedUser(request);
    } catch {
      response.status(401).json({message: "로그인이 필요합니다."});
      return;
    }
    const includeMemberships = request.body?.includeMemberships === true && isSiteAdmin(caller as unknown as Record<string, unknown>);
    const targetUsername = cleanString(request.body?.targetUsername, 30).toLowerCase();
    let ordersQuery = includeMemberships
      ? db.collection("tossPaymentOrders").where("kind", "==", "membership")
      : db.collection("tossPaymentOrders").where("ownerUid", "==", caller.uid);
    if (!includeMemberships && targetUsername) ordersQuery = ordersQuery.where("targetUsername", "==", targetUsername);
    const snapshot = await ordersQuery.limit(300).get();
    const orders = snapshot.docs
      .map((document): Record<string, unknown> => ({id: document.id, ...document.data()}))
      .filter((order) => order.paymentProvider === "bank_transfer" && (!targetUsername || order.targetUsername === targetUsername))
      .map((order) => ({
        orderNumber: cleanString(order.id, 128),
        kind: cleanString(order.kind, 30) || "sales",
        productName: cleanString(order.productName, 100),
        amount: Number(order.amount) || 0,
        status: cleanString(order.status, 30),
        depositorName: cleanString(order.depositorName, 50),
        buyerContact: cleanString(order.buyerContact, 50),
        nickname: cleanString(order.nickname, 50),
        message: cleanString(order.message, 300),
        planName: cleanString(order.planName, 50),
        ownerUid: cleanString(order.ownerUid, 128),
        targetUsername: cleanString(order.targetUsername, 30),
        expiresAt: order.expiresAt instanceof Timestamp ? order.expiresAt.toDate().toISOString() : null,
        createdAt: order.createdAt instanceof Timestamp ? order.createdAt.toDate().toISOString() : null,
      }))
      .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
    response.status(200).json({orders});
  },
);

const fetchTossPaymentByOrderId = async (orderNumber: string, secretKey: string) => {
  const authorization = Buffer.from(`${secretKey}:`, "utf8").toString("base64");
  const response = await fetch(`https://api.tosspayments.com/v1/payments/orders/${encodeURIComponent(orderNumber)}`, {
    method: "GET",
    headers: {Authorization: `Basic ${authorization}`},
  });
  const result = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(`TOSS_LOOKUP_${response.status}_${cleanString(result.code, 80) || "UNKNOWN"}`);
  }
  return result;
};

const resolvePaymentMonitoringRecords = async (orderNumber: string, operation: "confirmation" | "refund", action: string) => {
  const batch = db.batch();
  batch.set(db.collection("paymentMonitoringAlerts").doc(`${orderNumber}-${operation}`), {
    status: "resolved",
    resolution: action,
    resolvedAt: FieldValue.serverTimestamp(),
    lastDetectedAt: FieldValue.serverTimestamp(),
  }, {merge: true});
  batch.set(db.collection("paymentIncidents").doc(`${orderNumber}-stale-${operation}`), {
    status: "resolved",
    resolution: action,
    resolvedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  }, {merge: true});
  await batch.commit();
};

const recoverInitialMembershipBillingAttempt = async (
  document: FirebaseFirestore.QueryDocumentSnapshot,
  provider: Record<string, unknown>,
) => {
  const attempt = document.data();
  const uid = cleanString(attempt.ownerUid, 128);
  const orderNumber = cleanString(attempt.orderNumber, 64).toUpperCase();
  const planId = attempt.planId as PaidMembershipPlan;
  const plan = paidMembershipPlans[planId];
  const billingCycle: MembershipBillingCycle = attempt.billingCycle === "annual" ? "annual" : "monthly";
  const amount = Number(attempt.amount);
  const paymentKey = cleanString(provider.paymentKey, 200);
  if (!uid || !plan || !/^MB-\d{8}-[A-F0-9]{10}$/.test(orderNumber)
    || !Number.isSafeInteger(amount) || amount < 1
    || !providerPaymentMatches({orderId: orderNumber, amount, paymentKey, provider})) {
    throw new Error("INITIAL_BILLING_PROVIDER_MISMATCH");
  }
  const approvedAt = cleanString(provider.approvedAt, 80) || null;
  const periodStartedAt = approvedAt && !Number.isNaN(Date.parse(approvedAt)) ? new Date(approvedAt) : new Date();
  const periodEndsAt = addBillingPeriodUtc(periodStartedAt, billingCycle);
  const subscriptionRef = db.collection("membershipSubscriptions").doc(uid);
  const orderRef = db.collection("tossPaymentOrders").doc(orderNumber);
  const recovered = await db.runTransaction(async (transaction) => {
    const [currentAttempt, subscription, existingOrder] = await Promise.all([
      transaction.get(document.ref),
      transaction.get(subscriptionRef),
      transaction.get(orderRef),
    ]);
    const currentAttemptData = currentAttempt.data();
    const subscriptionData = subscription.data();
    if (currentAttemptData?.status === "PAID") return false;
    if (!currentAttempt.exists || currentAttemptData?.status !== "PROCESSING") throw new Error("INITIAL_BILLING_STATE_CHANGED");
    if (!subscription.exists || !subscriptionData
      || subscriptionData.pendingPlanId !== planId
      || subscriptionData.pendingBillingCycle !== billingCycle
      || Number(subscriptionData.pendingAmount) !== amount
      || !subscriptionData.pendingBillingKey
      || typeof subscriptionData.customerKey !== "string") {
      throw new Error("INITIAL_BILLING_SUBSCRIPTION_MISMATCH");
    }
    if (existingOrder.exists && existingOrder.data()?.paymentKey !== paymentKey) {
      throw new Error("INITIAL_BILLING_ORDER_CONFLICT");
    }
    const paymentMethodSummary = cleanString(subscriptionData.pendingPaymentMethodSummary, 80) || "등록된 카드";
    transaction.set(document.ref, {status: "PAID", paymentKey, approvedAt, paidAt: FieldValue.serverTimestamp()}, {merge: true});
    transaction.set(orderRef, {
      kind: "membership",
      ownerUid: uid,
      planId,
      planName: plan.name,
      billingCycle,
      productName: `LinkZip ${plan.name} ${membershipBillingLabel(billingCycle)} 구독`,
      amount,
      paymentProvider: "toss_billing",
      status: "PAID",
      paymentKey,
      paymentMethod: paymentMethodSummary,
      approvedAt,
      periodStartedAt: Timestamp.fromDate(periodStartedAt),
      periodEndsAt: Timestamp.fromDate(periodEndsAt),
      paidAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
      reconciledAt: FieldValue.serverTimestamp(),
      reconciliationSource: "toss-order-lookup",
    }, {merge: true});
    transaction.set(subscriptionRef, {
      ownerUid: uid,
      customerKey: subscriptionData.customerKey,
      billingKey: subscriptionData.pendingBillingKey,
      planId,
      planName: plan.name,
      amount,
      billingCycle,
      status: "active",
      cancelAtPeriodEnd: false,
      paymentMethodSummary,
      periodStartedAt: Timestamp.fromDate(periodStartedAt),
      periodEndsAt: Timestamp.fromDate(periodEndsAt),
      nextBillingAt: Timestamp.fromDate(periodEndsAt),
      billingAttemptAt: Timestamp.fromDate(periodEndsAt),
      consecutiveFailures: 0,
      lastOrderNumber: orderNumber,
      lastApprovedAt: approvedAt,
      ...(typeof currentAttemptData.authKeyHash === "string" ? {lastBillingAuthKeyHash: currentAttemptData.authKeyHash} : {}),
      pendingBillingKey: FieldValue.delete(),
      pendingAuthKeyHash: FieldValue.delete(),
      pendingPlanId: FieldValue.delete(),
      pendingPlanName: FieldValue.delete(),
      pendingAmount: FieldValue.delete(),
      pendingBillingCycle: FieldValue.delete(),
      billingAuthorizationState: "complete",
      updatedAt: FieldValue.serverTimestamp(),
    }, {merge: true});
    transaction.set(db.collection("users").doc(uid), {
      membershipPlan: planId,
      membershipBillingCycle: billingCycle,
      membershipSubscriptionStatus: "active",
      membershipPeriodStartedAt: Timestamp.fromDate(periodStartedAt),
      membershipPeriodEndsAt: Timestamp.fromDate(periodEndsAt),
      membershipNextBillingAt: Timestamp.fromDate(periodEndsAt),
      membershipPaymentProvider: "toss_billing",
      membershipUpdatedAt: FieldValue.serverTimestamp(),
    }, {merge: true});
    return true;
  });
  if (recovered) await syncProfilePlanVisibility(uid, planId);
  return {uid, orderNumber, recovered};
};

const finalizeReconciledPayment = async (
  document: FirebaseFirestore.QueryDocumentSnapshot,
  provider: Record<string, unknown>,
) => {
  const orderNumber = document.id;
  const paymentKey = cleanString(provider.paymentKey, 200);
  const paymentMethod = cleanString(provider.method, 50);
  const approvedAt = cleanString(provider.approvedAt, 80) || null;
  if (!paymentKey) throw new Error("PROVIDER_PAYMENT_KEY_MISSING");
  const membershipVisibility = await db.runTransaction(async (transaction): Promise<{uid: string; plan: MembershipPlan} | null> => {
    const current = await transaction.get(document.ref);
    const data = current.data();
    if (!current.exists || !data || data.status !== "CONFIRMING") throw new Error("RECONCILIATION_STATE_CHANGED");
    const decision = decidePaymentReconciliation({
      orderId: orderNumber,
      localStatus: data.status,
      localAmount: data.amount,
      providerOrderId: provider.orderId,
      providerTotalAmount: provider.totalAmount,
      providerStatus: provider.status,
      providerCancels: provider.cancels,
      localPaymentKey: data.pendingPaymentKey,
      providerPaymentKey: provider.paymentKey,
    });
    if (decision.action !== "finalize-payment") throw new Error("RECONCILIATION_DECISION_CHANGED");

    const commonUpdate = {
      status: "PAID",
      paymentKey,
      pendingPaymentKey: FieldValue.delete(),
      paymentMethod,
      approvedAt,
      paidAt: FieldValue.serverTimestamp(),
      reconciledAt: FieldValue.serverTimestamp(),
      reconciliationSource: "toss-order-lookup",
    };

    if (data.kind === "membership") {
      const periodStartedAt = approvedAt && !Number.isNaN(Date.parse(approvedAt)) ? new Date(approvedAt) : new Date();
      const periodEndsAt = new Date(periodStartedAt);
      if (data.billingCycle === "annual") periodEndsAt.setUTCFullYear(periodEndsAt.getUTCFullYear() + 1);
      else periodEndsAt.setUTCMonth(periodEndsAt.getUTCMonth() + 1);
      transaction.update(document.ref, {
        ...commonUpdate,
        periodStartedAt: Timestamp.fromDate(periodStartedAt),
        periodEndsAt: Timestamp.fromDate(periodEndsAt),
      });
      transaction.set(db.collection("users").doc(String(data.ownerUid)), {
        membershipPlan: data.planId,
        membershipBillingCycle: data.billingCycle,
        membershipPeriodStartedAt: Timestamp.fromDate(periodStartedAt),
        membershipPeriodEndsAt: Timestamp.fromDate(periodEndsAt),
        membershipPaymentProvider: "toss",
        membershipUpdatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      return {uid: String(data.ownerUid), plan: data.planId as MembershipPlan};
    }

    const ownerUid = String(data.ownerUid);
    transaction.update(document.ref, commonUpdate);
    if (data.kind === "donation") {
      const donationId = String(data.donationRecordId);
      const donationRecord = {
        blockId: data.blockId,
        targetUsername: data.targetUsername,
        nickname: data.nickname,
        message: data.message,
        amount: data.amount,
        sellerPlan: data.sellerPlan,
        platformFeePercent: data.platformFeePercent,
        platformFeeAmount: data.platformFeeAmount,
        sellerNetAmount: data.sellerNetAmount,
        paymentId: orderNumber,
        paymentProvider: "toss",
        createdAt: FieldValue.serverTimestamp(),
      };
      transaction.set(db.collection("users").doc(ownerUid).collection("donations").doc(donationId), donationRecord);
      transaction.set(db.collection("users").doc(ownerUid).collection("publicDonations").doc(donationId), {
        blockId: data.blockId,
        targetUsername: data.targetUsername,
        nickname: data.nickname,
        message: data.message,
        amount: data.amount,
        createdAt: FieldValue.serverTimestamp(),
      });
    } else {
      transaction.update(db.collection("users").doc(ownerUid).collection("sales_orders").doc(String(data.salesOrderId)), {
        status: "paid",
        fulfillmentStatus: "preparing",
        paymentProvider: "toss",
        paymentMethod,
        paidAt: approvedAt,
      });
    }
    writePlatformFeeLedger(transaction, orderNumber, ownerUid, data, "toss");
    return null;
  });

  if (membershipVisibility) {
    await syncProfilePlanVisibility(membershipVisibility.uid, membershipVisibility.plan);
  }
  await resolvePaymentMonitoringRecords(orderNumber, "confirmation", "provider-confirmed-payment");
};

const finalizeReconciledRefund = async (
  document: FirebaseFirestore.QueryDocumentSnapshot,
  provider: Record<string, unknown>,
) => {
  const orderNumber = document.id;
  const membershipUid = await db.runTransaction(async (transaction): Promise<string | null> => {
    const current = await transaction.get(document.ref);
    const data = current.data();
    if (!current.exists || !data || data.status !== "REFUNDING") throw new Error("RECONCILIATION_STATE_CHANGED");
    const membershipSubscriptionRef = data.kind === "membership"
      ? db.collection("membershipSubscriptions").doc(String(data.ownerUid)) : null;
    const membershipSubscription = membershipSubscriptionRef
      ? await transaction.get(membershipSubscriptionRef) : null;
    const decision = decidePaymentReconciliation({
      orderId: orderNumber,
      localStatus: data.status,
      localAmount: data.amount,
      localRefundedAmount: data.refundedAmount,
      requestedRefundAmount: data.refundRequest?.amount,
      providerOrderId: provider.orderId,
      providerTotalAmount: provider.totalAmount,
      providerStatus: provider.status,
      providerCancels: provider.cancels,
      localPaymentKey: data.paymentKey,
      providerPaymentKey: provider.paymentKey,
    });
    if (decision.action !== "finalize-refund") throw new Error("RECONCILIATION_DECISION_CHANGED");
    const fullyRefunded = decision.nextStatus === "REFUNDED";
    const ownerUid = String(data.ownerUid);
    transaction.update(document.ref, {
      status: decision.nextStatus,
      refundedAmount: decision.refundedAmount,
      refundedAt: FieldValue.serverTimestamp(),
      refundRequest: FieldValue.delete(),
      lastRefundErrorCode: FieldValue.delete(),
      reconciledAt: FieldValue.serverTimestamp(),
      reconciliationSource: "toss-order-lookup",
    });
    if (data.salesOrderId) {
      transaction.update(db.collection("users").doc(ownerUid).collection("sales_orders").doc(String(data.salesOrderId)), {
        refundedAmount: decision.refundedAmount,
        refundStatus: fullyRefunded ? "refunded" : "partially_refunded",
        ...(fullyRefunded ? {status: "cancelled"} : {}),
      });
    }
    if (data.kind === "donation" && data.donationRecordId) {
      const donationId = String(data.donationRecordId);
      transaction.set(db.collection("users").doc(ownerUid).collection("donations").doc(donationId), {
        refundedAmount: decision.refundedAmount,
        refundStatus: fullyRefunded ? "refunded" : "partially_refunded",
        refundedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      if (fullyRefunded) transaction.delete(db.collection("users").doc(ownerUid).collection("publicDonations").doc(donationId));
    }
    if (data.kind !== "membership") {
      transaction.set(db.collection("platformFeeLedger").doc(orderNumber), {
        refundedAmount: decision.refundedAmount,
        collectionStatus: fullyRefunded ? "refunded" : "partially_refunded",
        payoutStatus: fullyRefunded ? "refunded" : "review_required",
        updatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
    }
    if (data.kind === "membership" && fullyRefunded) {
      if (membershipSubscriptionRef && membershipSubscription?.exists) {
        transaction.set(membershipSubscriptionRef, {
          status: "cancel_at_period_end",
          cancelAtPeriodEnd: true,
          periodEndsAt: Timestamp.now(),
          nextBillingAt: null,
          billingAttemptAt: null,
          billingKeyDeletionPending: true,
          billingLeaseId: FieldValue.delete(),
          billingLeaseExpiresAt: FieldValue.delete(),
          updatedAt: FieldValue.serverTimestamp(),
        }, {merge: true});
      }
      transaction.set(db.collection("users").doc(ownerUid), {
        membershipPreviousPlan: data.planId,
        membershipPlan: "basic",
        membershipSubscriptionStatus: "cancel_at_period_end",
        membershipNextBillingAt: null,
        membershipExpiredAt: FieldValue.serverTimestamp(),
        membershipUpdatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      return ownerUid;
    }
    return null;
  });
  if (membershipUid) await syncProfilePlanVisibility(membershipUid, "basic");
  await resolvePaymentMonitoringRecords(orderNumber, "refund", "provider-confirmed-refund");
};

export const monitorStalePaymentOperations = onSchedule(
  {
    region: "asia-northeast3",
    schedule: "every 15 minutes",
    timeZone: "Asia/Seoul",
    memory: "256MiB",
    timeoutSeconds: 120,
    secrets: [tossSecretKey, tossSalesSecretKey, tossBillingSecretKey],
  },
  async () => {
    const snapshot = await db.collection("tossPaymentOrders")
      .where("status", "in", ["CONFIRMING", "REFUNDING"])
      .limit(50)
      .get();
    const staleBefore = Date.now() - 10 * 60 * 1000;
    const stale = snapshot.docs.filter((document) => {
      const data = document.data();
      const startedAt = data.status === "REFUNDING"
        ? data.refundRequest?.requestedAt
        : data.confirmingAt;
      return startedAt instanceof Timestamp && startedAt.toMillis() <= staleBefore;
    });
    if (!stale.length) return;

    const flagForManualReview = async (document: FirebaseFirestore.QueryDocumentSnapshot, reason: string) => {
      const data = document.data();
      const operation = data.status === "REFUNDING" ? "refund" : "confirmation";
      const alertRef = db.collection("paymentMonitoringAlerts").doc(`${document.id}-${operation}`);
      const batch = db.batch();
      batch.set(alertRef, {
        orderNumber: document.id,
        kind: `stale-${operation}`,
        paymentStatus: data.status,
        ownerUid: cleanString(data.ownerUid, 128),
        paymentProvider: cleanString(data.paymentProvider, 30),
        hasRecoveryKey: typeof data.pendingPaymentKey === "string" && data.pendingPaymentKey.length > 0,
        status: "open",
        reconciliationReason: reason,
        firstDetectedAt: FieldValue.serverTimestamp(),
        lastDetectedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      batch.set(db.collection("paymentIncidents").doc(`${document.id}-stale-${operation}`), {
        orderNumber: document.id,
        kind: `stale-${operation}`,
        status: "open",
        details: {
          paymentStatus: data.status,
          hasRecoveryKey: typeof data.pendingPaymentKey === "string" && data.pendingPaymentKey.length > 0,
          reconciliationReason: reason,
        },
        updatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      await batch.commit();
    };

    let recovered = 0;
    let manualReview = 0;
    for (let offset = 0; offset < stale.length; offset += 5) {
      await Promise.all(stale.slice(offset, offset + 5).map(async (document) => {
        const data = document.data();
        try {
          const secretRole = tossSecretRoleForPayment(data);
          const provider = await fetchTossPaymentByOrderId(document.id, secretRole === "sales"
            ? tossSalesSecretKey.value()
            : secretRole === "billing" ? tossBillingSecretKey.value() : tossSecretKey.value());
          const decision = decidePaymentReconciliation({
            orderId: document.id,
            localStatus: data.status,
            localAmount: data.amount,
            localRefundedAmount: data.refundedAmount,
            requestedRefundAmount: data.refundRequest?.amount,
            providerOrderId: provider.orderId,
            providerTotalAmount: provider.totalAmount,
            providerStatus: provider.status,
            providerCancels: provider.cancels,
            localPaymentKey: data.status === "REFUNDING" ? data.paymentKey : data.pendingPaymentKey,
            providerPaymentKey: provider.paymentKey,
          });
          if (decision.action === "finalize-payment") await finalizeReconciledPayment(document, provider);
          else if (decision.action === "finalize-refund") await finalizeReconciledRefund(document, provider);
          else {
            manualReview += 1;
            await flagForManualReview(document, decision.reason);
            return;
          }
          recovered += 1;
        } catch (error) {
          manualReview += 1;
          const reason = error instanceof Error ? cleanString(error.message, 160) : "reconciliation-error";
          await flagForManualReview(document, reason);
          logger.error("Automatic payment reconciliation failed", paymentOperationalEvent(
            OPERATIONAL_EVENT_CODES.paymentReconciliationFailed,
            {orderNumber: document.id, reason},
          ));
        }
      }));
    }
    if (manualReview > 0) {
      logger.error("Stale payment operations require reconciliation", paymentOperationalEvent(
        OPERATIONAL_EVENT_CODES.paymentManualReviewRequired,
        {
        count: manualReview,
        recovered,
        orderNumbers: stale.map((document) => document.id),
        },
      ));
    } else if (recovered > 0) {
      logger.info("Stale payment operations reconciled automatically", {recovered});
    }
  },
);

export const monitorStaleInitialMembershipBillings = onSchedule(
  {
    region: "asia-northeast3",
    schedule: "every 15 minutes",
    timeZone: "Asia/Seoul",
    memory: "256MiB",
    timeoutSeconds: 120,
    secrets: [tossBillingSecretKey],
  },
  async () => {
    const snapshot = await db.collection("membershipBillingAttempts")
      .where("status", "==", "PROCESSING")
      .limit(50)
      .get();
    const staleBefore = Date.now() - 10 * 60 * 1000;
    const stale = snapshot.docs.filter((document) => {
      const data = document.data();
      return data.kind === "initial"
        && data.createdAt instanceof Timestamp
        && data.createdAt.toMillis() <= staleBefore;
    });
    for (const document of stale) {
      const attempt = document.data();
      const orderNumber = cleanString(attempt.orderNumber, 64).toUpperCase();
      try {
        const provider = await fetchTossPaymentByOrderId(orderNumber, tossBillingSecretKey.value());
        const result = await recoverInitialMembershipBillingAttempt(document, provider);
        if (result.recovered) {
          await resolvePaymentMonitoringRecords(orderNumber, "confirmation", "provider-confirmed-initial-billing");
          await db.collection("paymentIncidents").doc(`${orderNumber}-stale-initial-billing`).set({
            status: "resolved",
            resolution: "provider-confirmed-initial-billing",
            resolvedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          }, {merge: true});
          logger.info("Stale initial membership billing reconciled", {orderNumber});
        }
      } catch (error) {
        const reason = error instanceof Error ? cleanString(error.message, 160) : "initial-billing-reconciliation-error";
        const incidentRef = db.collection("paymentIncidents").doc(`${orderNumber}-stale-initial-billing`);
        await incidentRef.set({
          orderNumber,
          kind: "stale-initial-billing",
          status: "open",
          details: {reconciliationReason: reason},
          updatedAt: FieldValue.serverTimestamp(),
        }, {merge: true});
        logger.error("Stale initial membership billing requires reconciliation", paymentOperationalEvent(
          OPERATIONAL_EVENT_CODES.paymentReconciliationFailed,
          {orderNumber, reason},
        ));
      }
    }
  },
);

export const reportOpenPaymentIncidents = onSchedule(
  {
    region: "asia-northeast3",
    schedule: "every day 09:00",
    timeZone: "Asia/Seoul",
    memory: "256MiB",
    timeoutSeconds: 60,
  },
  async () => {
    const [incidents, alerts] = await Promise.all([
      db.collection("paymentIncidents").where("status", "==", "open").limit(100).get(),
      db.collection("paymentMonitoringAlerts").where("status", "==", "open").limit(100).get(),
    ]);
    if (incidents.empty && alerts.empty) return;
    logger.error("Open payment incidents require operator review", paymentOperationalEvent(
      OPERATIONAL_EVENT_CODES.paymentOpenIncidents,
      summarizeOpenPaymentRecords(
        incidents.docs.map((document) => document.id),
        alerts.docs.map((document) => document.id),
      ),
    ));
  },
);

export const expireBankTransferOrders = onSchedule(
  {region: "asia-northeast3", schedule: "every 60 minutes", timeZone: "Asia/Seoul"},
  async () => {
    const snapshot = await db.collection("tossPaymentOrders")
      .where("status", "in", ["READY", "WAITING_DEPOSIT", "DEPOSIT_REPORTED"])
      .limit(500)
      .get();
    const now = Date.now();
    const expired = snapshot.docs.filter((document) => {
      const value = document.data().expiresAt;
      return value instanceof Timestamp && value.toMillis() <= now;
    });
    if (!expired.length) return;
    for (const document of expired) {
      await db.runTransaction(async (transaction) => {
        const current = await transaction.get(document.ref);
        const data = current.data();
        if (!data || !["READY", "WAITING_DEPOSIT", "DEPOSIT_REPORTED"].includes(data.status)) return;
        const restored = data.inventoryReserved === true && !data.inventoryRestoredAt
          ? await adjustReservedInventory(transaction, data, "restore")
          : false;
        transaction.update(document.ref, {
          status: "EXPIRED",
          expiredAt: FieldValue.serverTimestamp(),
          ...(restored ? {inventoryRestoredAt: FieldValue.serverTimestamp()} : {}),
        });
        if (data.salesOrderId && data.ownerUid) {
          transaction.update(
            db.collection("users").doc(String(data.ownerUid)).collection("sales_orders").doc(String(data.salesOrderId)),
            {status: "cancelled", ...(restored ? {inventoryRestoredAt: FieldValue.serverTimestamp()} : {})},
          );
        }
      });
    }
  },
);

const processDueMembershipSubscription = async (subscriptionRef: DocumentReference) => {
  const now = new Date();
  const leaseId = randomUUID();
  const claimed = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(subscriptionRef);
    const data = snapshot.data();
    const billingAttemptAt = data?.billingAttemptAt instanceof Timestamp ? data.billingAttemptAt.toDate() : null;
    const leaseExpiresAt = data?.billingLeaseExpiresAt instanceof Timestamp ? data.billingLeaseExpiresAt.toDate() : null;
    if (!data || !shouldRunSubscriptionCharge({
      billingCycle: data.billingCycle,
      status: data.status,
      cancelAtPeriodEnd: data.cancelAtPeriodEnd,
      billingAttemptAt,
      now,
    }) || hasActiveBillingLease(leaseExpiresAt, now)) return null;
    const dueAt = data.nextBillingAt instanceof Timestamp ? data.nextBillingAt.toDate() : null;
    const planId = data.planId as PaidMembershipPlan;
    const plan = paidMembershipPlans[planId];
    if (!dueAt || !plan || !data.billingKey || typeof data.customerKey !== "string") return null;
    const billingCycle: MembershipBillingCycle = data.billingCycle === "annual" ? "annual" : "monthly";
    const amount = Number.isSafeInteger(data.amount) && Number(data.amount) > 0
      ? Number(data.amount)
      : membershipBillingAmount(plan, billingCycle);
    const billingLabel = membershipBillingLabel(billingCycle);
    const attemptRef = db.collection("membershipBillingAttempts").doc(billingCycleId(subscriptionRef.id, dueAt));
    const attemptSnapshot = await transaction.get(attemptRef);
    const existingAttempt = attemptSnapshot.data();
    if (existingAttempt?.status === "PAID") {
      const nextBillingAt = addBillingPeriodUtc(dueAt, billingCycle);
      transaction.set(subscriptionRef, {
        status: "active",
        periodStartedAt: Timestamp.fromDate(dueAt),
        periodEndsAt: Timestamp.fromDate(nextBillingAt),
        nextBillingAt: Timestamp.fromDate(nextBillingAt),
        billingAttemptAt: Timestamp.fromDate(nextBillingAt),
        billingLeaseId: FieldValue.delete(),
        billingLeaseExpiresAt: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      transaction.set(db.collection("users").doc(subscriptionRef.id), {
        membershipPlan: planId,
        membershipSubscriptionStatus: "active",
        membershipPeriodStartedAt: Timestamp.fromDate(dueAt),
        membershipPeriodEndsAt: Timestamp.fromDate(nextBillingAt),
        membershipNextBillingAt: Timestamp.fromDate(nextBillingAt),
        membershipUpdatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      return null;
    }
    const attempt = existingAttempt || {
      ownerUid: subscriptionRef.id,
      planId,
      billingCycle,
      amount,
      dueAt: Timestamp.fromDate(dueAt),
      orderNumber: createMembershipOrderNumber(),
      idempotencyKey: randomUUID(),
      kind: "recurring",
      status: "PROCESSING",
      createdAt: FieldValue.serverTimestamp(),
    };
    if (!attemptSnapshot.exists) transaction.create(attemptRef, attempt);
    transaction.set(subscriptionRef, {
      billingLeaseId: leaseId,
      billingLeaseExpiresAt: Timestamp.fromMillis(now.getTime() + 10 * 60 * 1000),
      updatedAt: FieldValue.serverTimestamp(),
    }, {merge: true});
    return {
      uid: subscriptionRef.id,
      planId,
      plan,
      billingCycle,
      billingLabel,
      amount,
      dueAt,
      attemptRef,
      orderNumber: String(attempt.orderNumber),
      idempotencyKey: String(attempt.idempotencyKey),
      customerKey: String(data.customerKey),
      encryptedBillingKey: data.billingKey as EncryptedSecret,
      paymentMethodSummary: cleanString(data.paymentMethodSummary, 80) || "등록된 카드",
    };
  });
  if (!claimed) return;

  let billingKey = "";
  try {
    billingKey = decryptSecret(claimed.encryptedBillingKey, tossBillingEncryptionKey.value());
  } catch (error) {
    const batch = db.batch();
    batch.set(subscriptionRef, {status: "past_due", billingAttemptAt: null, billingLeaseId: FieldValue.delete(), billingLeaseExpiresAt: FieldValue.delete(), lastErrorCode: "BILLING_KEY_DECRYPTION_FAILED", updatedAt: FieldValue.serverTimestamp()}, {merge: true});
    batch.set(db.collection("users").doc(claimed.uid), {membershipPreviousPlan: claimed.planId, membershipPlan: "basic", membershipSubscriptionStatus: "past_due", membershipExpiredAt: FieldValue.serverTimestamp(), membershipUpdatedAt: FieldValue.serverTimestamp()}, {merge: true});
    await batch.commit();
    await syncProfilePlanVisibility(claimed.uid, "basic");
    logger.error("Membership billing key decryption failed", {uid: claimed.uid, error: error instanceof Error ? error.name : "unknown"});
    return;
  }
  const account = await getAuth().getUser(claimed.uid).catch(() => null);
  const charge = await requestTossBillingCharge({
    billingKey,
    customerKey: claimed.customerKey,
    amount: claimed.amount,
    orderId: claimed.orderNumber,
    orderName: `LinkZip ${claimed.plan.name} ${claimed.billingLabel} 구독`,
    idempotencyKey: claimed.idempotencyKey,
    customerEmail: account?.email,
    customerName: account?.displayName,
  });
  if (!charge.ok) {
    const details = tossErrorDetails(charge.result);
    const retryAt = charge.retryable ? Timestamp.fromMillis(Date.now() + 60 * 60 * 1000) : null;
    await db.runTransaction(async (transaction) => {
      const current = await transaction.get(subscriptionRef);
      if (current.data()?.billingLeaseId !== leaseId) return;
      transaction.set(claimed.attemptRef, {
        status: charge.retryable ? "PROCESSING" : "FAILED",
        lastErrorCode: details.code,
        updatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      transaction.set(subscriptionRef, {
        status: "past_due",
        billingAttemptAt: retryAt,
        consecutiveFailures: FieldValue.increment(1),
        lastErrorCode: details.code,
        billingLeaseId: FieldValue.delete(),
        billingLeaseExpiresAt: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      transaction.set(db.collection("users").doc(claimed.uid), {
        membershipSubscriptionStatus: "past_due",
        ...(!charge.retryable ? {
          membershipPreviousPlan: claimed.planId,
          membershipPlan: "basic",
          membershipExpiredAt: FieldValue.serverTimestamp(),
        } : {}),
        membershipUpdatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
    });
    if (!charge.retryable) await syncProfilePlanVisibility(claimed.uid, "basic");
    logger.warn("Recurring membership charge failed", {uid: claimed.uid, code: details.code, retryable: charge.retryable});
    return;
  }
  const paymentKey = cleanString(charge.result.paymentKey, 200);
  if (!providerPaymentMatches({
    orderId: claimed.orderNumber,
    amount: claimed.amount,
    paymentKey,
    provider: charge.result,
  })) {
    const batch = db.batch();
    batch.set(subscriptionRef, {status: "past_due", billingAttemptAt: null, billingLeaseId: FieldValue.delete(), billingLeaseExpiresAt: FieldValue.delete(), lastErrorCode: "BILLING_RESPONSE_MISMATCH", updatedAt: FieldValue.serverTimestamp()}, {merge: true});
    batch.set(db.collection("users").doc(claimed.uid), {membershipPreviousPlan: claimed.planId, membershipPlan: "basic", membershipSubscriptionStatus: "past_due", membershipExpiredAt: FieldValue.serverTimestamp(), membershipUpdatedAt: FieldValue.serverTimestamp()}, {merge: true});
    await batch.commit();
    await syncProfilePlanVisibility(claimed.uid, "basic");
    logger.error("Recurring membership response mismatch", {uid: claimed.uid, orderNumber: claimed.orderNumber});
    return;
  }
  const nextBillingAt = addBillingPeriodUtc(claimed.dueAt, claimed.billingCycle);
  const approvedAt = cleanString(charge.result.approvedAt, 80) || null;
  await db.runTransaction(async (transaction) => {
    const current = await transaction.get(subscriptionRef);
    if (current.data()?.billingLeaseId !== leaseId) return;
    transaction.set(claimed.attemptRef, {status: "PAID", paymentKey, approvedAt, paidAt: FieldValue.serverTimestamp()}, {merge: true});
    transaction.set(db.collection("tossPaymentOrders").doc(claimed.orderNumber), {
      kind: "membership",
      ownerUid: claimed.uid,
      planId: claimed.planId,
      planName: claimed.plan.name,
      billingCycle: claimed.billingCycle,
      productName: `LinkZip ${claimed.plan.name} ${claimed.billingLabel} 구독`,
      amount: claimed.amount,
      paymentProvider: "toss_billing",
      status: "PAID",
      paymentKey,
      paymentMethod: claimed.paymentMethodSummary,
      approvedAt,
      periodStartedAt: Timestamp.fromDate(claimed.dueAt),
      periodEndsAt: Timestamp.fromDate(nextBillingAt),
      paidAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
    });
    transaction.set(subscriptionRef, {
      status: "active",
      periodStartedAt: Timestamp.fromDate(claimed.dueAt),
      periodEndsAt: Timestamp.fromDate(nextBillingAt),
      nextBillingAt: Timestamp.fromDate(nextBillingAt),
      billingAttemptAt: Timestamp.fromDate(nextBillingAt),
      consecutiveFailures: 0,
      lastErrorCode: FieldValue.delete(),
      lastOrderNumber: claimed.orderNumber,
      lastApprovedAt: approvedAt,
      billingLeaseId: FieldValue.delete(),
      billingLeaseExpiresAt: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    }, {merge: true});
    transaction.set(db.collection("users").doc(claimed.uid), {
      membershipPlan: claimed.planId,
      membershipBillingCycle: claimed.billingCycle,
      membershipSubscriptionStatus: "active",
      membershipPeriodStartedAt: Timestamp.fromDate(claimed.dueAt),
      membershipPeriodEndsAt: Timestamp.fromDate(nextBillingAt),
      membershipNextBillingAt: Timestamp.fromDate(nextBillingAt),
      membershipPaymentProvider: "toss_billing",
      membershipUpdatedAt: FieldValue.serverTimestamp(),
    }, {merge: true});
  });
  await syncProfilePlanVisibility(claimed.uid, claimed.planId);
};

export const chargeDueMembershipSubscriptions = onSchedule(
  {
    schedule: "every 60 minutes",
    timeZone: "Asia/Seoul",
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 540,
    secrets: [tossBillingSecretKey, tossBillingEncryptionKey],
  },
  async () => {
    const snapshot = await db.collection("membershipSubscriptions")
      .where("billingAttemptAt", "<=", Timestamp.now())
      .limit(100)
      .get();
    for (const document of snapshot.docs) {
      await processDueMembershipSubscription(document.ref);
    }
  },
);

export const finalizeCanceledMembershipSubscriptions = onSchedule(
  {
    schedule: "every 60 minutes",
    timeZone: "Asia/Seoul",
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 300,
    secrets: [tossBillingSecretKey, tossBillingEncryptionKey],
  },
  async () => {
    const snapshot = await db.collection("membershipSubscriptions")
      .where("periodEndsAt", "<=", Timestamp.now())
      .limit(100)
      .get();
    const canceled = snapshot.docs.filter((document) => {
      const data = document.data();
      return data.cancelAtPeriodEnd === true && (data.status === "cancel_at_period_end" || data.billingKeyDeletionPending === true);
    });
    for (const document of canceled) {
      const data = document.data();
      let providerKeyDeleted = false;
      if (data.billingKey) {
        try {
          const billingKey = decryptSecret(data.billingKey as EncryptedSecret, tossBillingEncryptionKey.value());
          const tossResponse = await fetch(`https://api.tosspayments.com/v1/billing/${encodeURIComponent(billingKey)}`, {
            method: "DELETE",
            headers: {Authorization: tossBillingBasicAuthorization()},
            signal: AbortSignal.timeout(30_000),
          });
          providerKeyDeleted = tossResponse.ok;
        } catch {
          providerKeyDeleted = false;
        }
      } else {
        providerKeyDeleted = true;
      }
      const batch = db.batch();
      batch.set(document.ref, {
        status: "canceled",
        billingAttemptAt: null,
        billingKeyDeletionPending: !providerKeyDeleted,
        ...(providerKeyDeleted ? {billingKey: FieldValue.delete()} : {}),
        canceledAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      batch.set(db.collection("users").doc(document.id), {
        membershipPreviousPlan: data.planId,
        membershipPlan: "basic",
        membershipSubscriptionStatus: "canceled",
        membershipNextBillingAt: null,
        membershipExpiredAt: FieldValue.serverTimestamp(),
        membershipUpdatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      await batch.commit();
      await syncProfilePlanVisibility(document.id, "basic");
    }
  },
);

export const expireMembershipPlans = onSchedule(
  {
    schedule: "every 60 minutes",
    timeZone: "Asia/Seoul",
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 300,
  },
  async () => {
    const snapshot = await db.collection("users")
      .where("membershipPeriodEndsAt", "<=", Timestamp.now())
      .limit(200)
      .get();
    const expired = snapshot.docs.filter((document) => {
      const data = document.data();
      const plan = data.membershipPlan;
      return data.membershipGrant !== BETA_LIFETIME_PREMIUM_GRANT
        && data.membershipPaymentProvider !== "toss_billing"
        && (plan === "standard" || plan === "premium");
    });
    if (expired.length === 0) return;
    const batch = db.batch();
    expired.forEach((document) => batch.set(document.ref, {
      membershipPreviousPlan: document.data().membershipPlan,
      membershipPlan: "basic",
      membershipExpiredAt: FieldValue.serverTimestamp(),
      membershipUpdatedAt: FieldValue.serverTimestamp(),
    }, {merge: true}));
    await batch.commit();
    await Promise.all(expired.map((document) => syncProfilePlanVisibility(document.id, "basic")));
    logger.info("Expired membership plans downgraded", {count: expired.length});
  },
);

export const downloadDigitalOrder = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 60,
    invoker: "public",
  },
  async (request, response) => {
    if (request.method !== "GET") {
      response.set("Allow", "GET").status(405).send("Method not allowed");
      return;
    }
    const orderId = cleanString(request.query.orderId, 64).toUpperCase();
    const token = cleanString(request.query.token, 64);
    if (!/^LZ-\d{8}-[A-F0-9]{10}$/.test(orderId) || !/^[a-f0-9]{64}$/.test(token)) {
      response.status(400).send("다운로드 주소가 올바르지 않습니다.");
      return;
    }

    const orderSnapshot = await db.collection("tossPaymentOrders").doc(orderId).get();
    const orderData = orderSnapshot.data();
    const expectedHash = cleanString(orderData?.downloadTokenHash, 64);
    const actualHash = createHash("sha256").update(token).digest("hex");
    const tokenMatches = expectedHash.length === actualHash.length && timingSafeEqual(
      Buffer.from(expectedHash, "hex"),
      Buffer.from(actualHash, "hex"),
    );
    const expiresAt = orderData?.downloadExpiresAt instanceof Timestamp
      ? orderData.downloadExpiresAt.toMillis()
      : 0;
    if (!orderSnapshot.exists || orderData?.status !== "PAID" || orderData?.salesType !== "digital_file" || !tokenMatches || expiresAt < Date.now()) {
      response.status(403).send("다운로드 링크가 만료되었거나 사용할 수 없습니다.");
      return;
    }

    const ownerUid = cleanString(orderData.ownerUid, 128);
    const filePath = cleanString(orderData.filePath, 1024);
    if (!filePath.startsWith(`digital-products/${ownerUid}/`)) {
      response.status(404).send("다운로드할 파일을 찾을 수 없습니다.");
      return;
    }
    const file = getStorage().bucket().file(filePath);
    const [exists] = await file.exists();
    if (!exists) {
      response.status(404).send("다운로드할 파일을 찾을 수 없습니다.");
      return;
    }
    const fileName = cleanString(orderData.fileName, 255) || "digital-product";
    response.set("Content-Type", "application/octet-stream");
    response.set("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    response.set("Cache-Control", "private, no-store");
    await new Promise<void>((resolve, reject) => {
      file.createReadStream()
        .on("error", reject)
        .on("end", resolve)
        .pipe(response);
    }).catch((error) => {
      logger.error("Digital product download failed", {orderId, filePath, error});
      if (!response.headersSent) response.status(500).send("파일 다운로드에 실패했습니다.");
    });
  },
);

export const downloadSharedFile = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 60,
    invoker: "public",
  },
  async (request, response) => {
    if (request.method !== "GET") {
      response.set("Allow", "GET").status(405).send("Method not allowed");
      return;
    }

    const filePath = cleanString(request.query.path, 1024);
    const downloadToken = cleanString(request.query.token, 128);
    if (!/^shared-files\/[A-Za-z0-9_-]+\/[^/]+$/.test(filePath) || !downloadToken) {
      response.status(400).send("다운로드 주소가 올바르지 않습니다.");
      return;
    }

    const ownerUid = filePath.split("/")[1];
    const ownerSnapshot = await db.collection("users").doc(ownerUid).get();
    const ownerData = ownerSnapshot.data();
    const {entitlements: ownerEntitlements} = entitlementsForUser(ownerData);
    const betaLifetimeOwner = isBetaLifetimePremium(ownerData);
    const file = getStorage().bucket().file(filePath);
    const [exists] = await file.exists();
    if (!exists) {
      response.status(404).send("파일을 찾을 수 없습니다.");
      return;
    }

    const [metadata] = await file.getMetadata();
    const fileSize = Number(metadata.size || 0);
    // Deliberately the plan allowance, not the tighter beta upload cap: this
    // guard runs on every download, so applying the beta cap here would stop
    // serving files that were legitimately uploaded before the cap existed.
    const maxSharedFileBytes = ownerEntitlements.maxSharedFileBytes;
    if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > maxSharedFileBytes) {
      response.status(413).send("현재 플랜에서 허용된 파일 크기를 초과했습니다.");
      return;
    }
    const customShareToken = cleanString(metadata.metadata?.linkzipShareToken, 128);
    const validTokens = String(metadata.metadata?.firebaseStorageDownloadTokens || "")
      .split(",")
      .map((token) => token.trim())
      .filter(Boolean);
    if (downloadToken !== customShareToken && !validTokens.includes(downloadToken)) {
      response.status(403).send("다운로드 권한을 확인할 수 없습니다.");
      return;
    }

    const dayKey = seoulDayKey();
    const fileKey = createHash("sha256").update(filePath).digest("hex").slice(0, 32);
    const globalUsageRef = db.collection("sharedFileDownloadUsage").doc(`global_${dayKey}`);
    const fileUsageRef = db.collection("sharedFileDownloadUsage").doc(`file_${dayKey}_${fileKey}`);
    const ownerUsageRef = db.collection("sharedFileDownloadUsage").doc(`owner_${dayKey}_${ownerUid}`);
    const maxGlobalDownloadsPerDay = 150;
    const maxGlobalBytesPerDay = 750 * 1024 * 1024;
    const maxFileDownloadsPerDay = sharedFileDownloadsPerDayForUser(ownerData);

    try {
      await db.runTransaction(async (transaction) => {
        const usageSnapshots = await Promise.all([
          transaction.get(globalUsageRef),
          transaction.get(fileUsageRef),
          ...(betaLifetimeOwner ? [transaction.get(ownerUsageRef)] : []),
        ]);
        const [globalUsage, fileUsage, ownerUsage] = usageSnapshots;
        const globalCount = Number(globalUsage.data()?.count || 0);
        const globalBytes = Number(globalUsage.data()?.bytes || 0);
        const fileCount = Number(fileUsage.data()?.count || 0);
        const ownerCount = Number(ownerUsage?.data()?.count || 0);

        if (fileCount >= maxFileDownloadsPerDay) {
          throw new Error("FILE_DAILY_LIMIT");
        }
        if (betaLifetimeOwner && ownerCount >= BETA_SHARED_FILE_OWNER_DOWNLOADS_PER_DAY) {
          throw new Error("BETA_OWNER_DAILY_LIMIT");
        }
        if (globalCount >= maxGlobalDownloadsPerDay || globalBytes + fileSize > maxGlobalBytesPerDay) {
          throw new Error("GLOBAL_DAILY_LIMIT");
        }

        transaction.set(globalUsageRef, {
          count: globalCount + 1,
          bytes: globalBytes + fileSize,
          day: dayKey,
          updatedAt: FieldValue.serverTimestamp(),
        }, {merge: true});
        transaction.set(fileUsageRef, {
          count: fileCount + 1,
          bytes: FieldValue.increment(fileSize),
          day: dayKey,
          filePath,
          updatedAt: FieldValue.serverTimestamp(),
        }, {merge: true});
        if (betaLifetimeOwner) {
          transaction.set(ownerUsageRef, {
            uid: ownerUid,
            count: ownerCount + 1,
            bytes: FieldValue.increment(fileSize),
            day: dayKey,
            updatedAt: FieldValue.serverTimestamp(),
          }, {merge: true});
        }
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : "";
      if (reason === "FILE_DAILY_LIMIT") {
        response.status(429).send(`이 파일의 오늘 다운로드 한도(${maxFileDownloadsPerDay}회)를 모두 사용했습니다. 내일 다시 시도해주세요.`);
        return;
      }
      if (reason === "BETA_OWNER_DAILY_LIMIT") {
        response.status(429).send(`베타 계정의 오늘 전체 파일 다운로드 한도(${BETA_SHARED_FILE_OWNER_DOWNLOADS_PER_DAY}회)를 모두 사용했습니다. 내일 다시 시도해주세요.`);
        return;
      }
      if (reason === "GLOBAL_DAILY_LIMIT") {
        response.status(429).send("오늘의 전체 파일 다운로드 한도를 모두 사용했습니다. 내일 다시 시도해주세요.");
        return;
      }
      logger.error("Shared file quota check failed", {filePath, error});
      response.status(503).send("다운로드 한도를 확인하지 못했습니다. 잠시 후 다시 시도해주세요.");
      return;
    }

    const requestedName = cleanString(request.query.name, 255);
    const storedName = filePath.split("/").pop()?.replace(/^\d+_/, "") || "download";
    const fileName = requestedName || storedName;
    response.set("Content-Type", "application/octet-stream");
    response.set("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    response.set("Cache-Control", "private, no-store");
    response.set("X-Content-Type-Options", "nosniff");
    response.set("X-LinkZip-File-Daily-Limit", String(maxFileDownloadsPerDay));

    await new Promise<void>((resolve, reject) => {
      file.createReadStream()
        .on("error", reject)
        .on("end", resolve)
        .pipe(response);
    }).catch((error) => {
      logger.error("Shared file download failed", {filePath, error});
      if (!response.headersSent) response.status(500).send("파일 다운로드에 실패했습니다.");
    });
  },
);

export const requestSalesAftercare = onRequest(
  {region: "asia-northeast3", memory: "256MiB", timeoutSeconds: 20, invoker: "public"},
  async (request, response) => {
    if (!setPublicPostCors(request, response)) return;
    const authenticatedBuyer = await optionalAuthenticatedUser(request);
    const authenticatedEmail = authenticatedBuyer?.email_verified === true
      ? normalizeOrderLookupEmail(authenticatedBuyer.email)
      : "";
    const ownerUid = cleanString(request.body?.ownerUid, 128);
    const orderNumber = cleanString(request.body?.orderNumber, 64).toUpperCase();
    const normalizedPhone = cleanString(request.body?.buyerContact, 50).replace(/\D/g, "");
    const requestType = ["exchange", "return", "refund"].includes(request.body?.type) ? request.body.type as "exchange" | "return" | "refund" : null;
    const reason = cleanString(request.body?.reason, 200);
    const detail = cleanString(request.body?.detail, 1000);
    if (!isValidFirebaseUid(ownerUid) || !/^LZ-\d{8}-(?:[A-Z0-9]{6}|[A-F0-9]{10})$/.test(orderNumber) || (!authenticatedBuyer && normalizedPhone.length < 9) || !requestType || !reason) {
      response.status(400).json({message: "주문 정보와 요청 사유를 정확히 입력해주세요."});
      return;
    }
    if (!await allowHttpRequestWithinLimit(request, response, {
      scope: "sales-aftercare-request",
      subjectSuffix: `${ownerUid}:${orderNumber}`,
      maxRequests: 5,
      windowMs: 60 * 60 * 1000,
    })) return;
    const snapshot = await db.collection("users").doc(ownerUid).collection("sales_orders")
      .where("orderNumber", "==", orderNumber).limit(1).get();
    const document = snapshot.docs.find((item) => authenticatedBuyer
      ? orderMatchesBuyerIdentity(item.data(), {uid: authenticatedBuyer.uid, email: authenticatedEmail})
      : normalizeOrderLookupPhone(item.data().buyerContactNormalized) === normalizedPhone);
    if (!document) {
      response.status(404).json({message: "본인 주문으로 확인되지 않습니다. 주문 정보를 다시 확인해주세요."});
      return;
    }
    try {
      const result = await db.runTransaction(async (transaction) => {
        const current = await transaction.get(document.ref);
        const data = current.data();
        if (!data || data.status !== "paid") throw new Error("ORDER_NOT_PAID");
        if (data.salesType === "digital_file" && requestType !== "refund") throw new Error("DIGITAL_REFUND_ONLY");
        if (data.afterSalesStatus && data.afterSalesStatus !== "none") throw new Error("REQUEST_EXISTS");
        const afterSalesStatus = `${requestType}_requested`;
        const requestedAt = new Date().toISOString();
        const history = Array.isArray(data.statusHistory) ? data.statusHistory.slice(-99) : [];
        transaction.update(document.ref, {
          afterSalesStatus,
          afterSalesRequest: {type: requestType, reason, detail, requestedAt},
          statusHistory: [...history, {
            id: randomUUID(), from: "요청 없음", to: requestType === "exchange" ? "교환 요청" : requestType === "return" ? "반품 요청" : "환불 요청",
            reason: "구매자 직접 요청", note: reason, actorUid: "buyer", actorLabel: "구매자", createdAt: requestedAt,
          }],
          updatedAt: FieldValue.serverTimestamp(),
        });
        return {afterSalesStatus, requestedAt};
      });
      response.status(200).json(result);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages: Record<string, string> = {
        ORDER_NOT_PAID: "결제가 완료된 주문만 요청할 수 있습니다.",
        DIGITAL_REFUND_ONLY: "디지털 상품은 환불 요청만 접수할 수 있습니다.",
        REQUEST_EXISTS: "이미 접수된 요청이 있습니다. 판매자 답변을 확인해주세요.",
      };
      response.status(code === "REQUEST_EXISTS" ? 409 : 400).json({message: messages[code] || "요청을 접수하지 못했습니다."});
    }
  },
);

export const shipSalesOrder = onRequest(
  {region: "asia-northeast3", memory: "256MiB", timeoutSeconds: 30, invoker: "public", secrets: [resendApiKey]},
  async (request, response) => {
    if (!setPublicPostCors(request, response)) return;
    let caller: Awaited<ReturnType<typeof requireAuthenticatedUser>>;
    try {
      caller = await requireAuthenticatedUser(request);
    } catch {
      response.status(401).json({message: "로그인이 필요합니다."});
      return;
    }
    const orderId = cleanString(request.body?.orderId, 128);
    const carrier = cleanString(request.body?.carrier, 60);
    const trackingNumber = cleanString(request.body?.trackingNumber, 100);
    const notifyBuyer = request.body?.notifyBuyer === true;
    if (!orderId || !carrier || !trackingNumber) {
      response.status(400).json({message: "택배사와 운송장 번호를 모두 입력해주세요."});
      return;
    }
    const orderRef = db.collection("users").doc(caller.uid).collection("sales_orders").doc(orderId);
    let orderData: FirebaseFirestore.DocumentData = {};
    try {
      await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(orderRef);
        const data = snapshot.data();
        if (!snapshot.exists || !data) throw new Error("ORDER_NOT_FOUND");
        if (data.status !== "paid" || data.salesType !== "product" || !["payment_pending", "preparing"].includes(data.fulfillmentStatus)) throw new Error("INVALID_STATUS");
        orderData = data;
        const shippedAt = new Date().toISOString();
        const history = Array.isArray(data.statusHistory) ? data.statusHistory.slice(-99) : [];
        transaction.update(orderRef, {
          fulfillmentStatus: "shipping", carrier, trackingNumber, shippedAt,
          statusHistory: [...history, {
            id: randomUUID(), from: data.fulfillmentStatus === "payment_pending" ? "결제 확인 전" : "상품 준비 중", to: "배송 중",
            reason: "운송장 등록 및 발송", actorUid: caller.uid, actorLabel: "판매자", createdAt: shippedAt,
          }],
          updatedAt: FieldValue.serverTimestamp(),
        });
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      response.status(code === "ORDER_NOT_FOUND" ? 404 : 409).json({message: code === "ORDER_NOT_FOUND" ? "주문을 찾을 수 없습니다." : "현재 주문 상태에서는 발송 처리할 수 없습니다. 새로고침 후 확인해주세요."});
      return;
    }
    let notificationStatus: "skipped" | "no_email" | "sent" | "failed" = notifyBuyer ? "no_email" : "skipped";
    const buyerEmail = cleanString(orderData.buyerEmail, 200).toLowerCase();
    if (notifyBuyer && /^\S+@\S+\.\S+$/.test(buyerEmail)) {
      try {
        const mailResponse = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {Authorization: `Bearer ${resendApiKey.value()}`, "Content-Type": "application/json", "User-Agent": "linkzip-firebase-functions/1.0"},
          body: JSON.stringify({
            from: "Linkzip <no-reply@linkzip.kr>", to: [buyerEmail], subject: `[Linkzip] ${cleanString(orderData.productName, 100)} 상품이 발송됐어요`,
            text: `${cleanString(orderData.buyerName, 50)}님, 주문하신 ${cleanString(orderData.productName, 100)} 상품이 발송됐습니다.\n\n주문번호: ${cleanString(orderData.orderNumber, 64)}\n택배사: ${carrier}\n운송장 번호: ${trackingNumber}\n\n스토어의 주문조회에서 배송 상태를 확인할 수 있습니다.`,
          }),
        });
        notificationStatus = mailResponse.ok ? "sent" : "failed";
        if (!mailResponse.ok) logger.error("Shipping email failed", {orderId, status: mailResponse.status});
      } catch (error) {
        notificationStatus = "failed";
        logger.error("Shipping email failed", {orderId, error});
      }
    }
    response.status(200).json({orderId, fulfillmentStatus: "shipping", carrier, trackingNumber, notificationStatus});
  },
);

export const cancelSalesOrder = onRequest(
  {region: "asia-northeast3", memory: "256MiB", timeoutSeconds: 30, invoker: "public"},
  async (request, response) => {
    if (!setPublicPostCors(request, response)) return;
    let caller: Awaited<ReturnType<typeof requireAuthenticatedUser>>;
    try { caller = await requireAuthenticatedUser(request); } catch { response.status(401).json({message: "로그인이 필요합니다."}); return; }
    const orderId = cleanString(request.body?.orderId, 128);
    if (!orderId) { response.status(400).json({message: "주문 정보를 확인해주세요."}); return; }
    const salesOrderRef = db.collection("users").doc(caller.uid).collection("sales_orders").doc(orderId);
    try {
      await db.runTransaction(async (transaction) => {
        const salesSnapshot = await transaction.get(salesOrderRef);
        const salesData = salesSnapshot.data();
        if (!salesSnapshot.exists || !salesData) throw new Error("ORDER_NOT_FOUND");
        if (salesData.status !== "pending") throw new Error("INVALID_STATUS");
        const paymentRef = db.collection("tossPaymentOrders").doc(cleanString(salesData.orderNumber, 64));
        const paymentSnapshot = await transaction.get(paymentRef);
        const paymentData = paymentSnapshot.data();
        if (!paymentSnapshot.exists || !paymentData || paymentData.ownerUid !== caller.uid || !["READY", "WAITING_DEPOSIT", "DEPOSIT_REPORTED"].includes(paymentData.status)) throw new Error("INVALID_STATUS");
        const restored = paymentData.inventoryReserved === true && !paymentData.inventoryRestoredAt
          ? await adjustReservedInventory(transaction, paymentData, "restore")
          : false;
        transaction.update(paymentRef, {status: "CANCELLED", cancelledAt: FieldValue.serverTimestamp(), ...(restored ? {inventoryRestoredAt: FieldValue.serverTimestamp()} : {})});
        transaction.update(salesOrderRef, {status: "cancelled", updatedAt: FieldValue.serverTimestamp(), ...(restored ? {inventoryRestoredAt: FieldValue.serverTimestamp()} : {})});
      });
      response.status(200).json({orderId, status: "cancelled"});
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      response.status(code === "ORDER_NOT_FOUND" ? 404 : 409).json({message: code === "ORDER_NOT_FOUND" ? "주문을 찾을 수 없습니다." : "이미 결제되었거나 처리 중인 주문은 이 화면에서 취소할 수 없습니다."});
    }
  },
);

export const completeSalesAftercare = onRequest(
  {region: "asia-northeast3", memory: "256MiB", timeoutSeconds: 30, invoker: "public"},
  async (request, response) => {
    if (!setPublicPostCors(request, response)) return;
    let caller: Awaited<ReturnType<typeof requireAuthenticatedUser>>;
    try { caller = await requireAuthenticatedUser(request); } catch { response.status(401).json({message: "로그인이 필요합니다."}); return; }
    const orderId = cleanString(request.body?.orderId, 128);
    const nextState = request.body?.nextState === "return_completed" ? "return_completed"
      : request.body?.nextState === "exchange_completed" ? "exchange_completed" : null;
    const sellerResponse = cleanString(request.body?.sellerResponse, 1000);
    if (!orderId || !nextState) { response.status(400).json({message: "처리할 요청 정보를 확인해주세요."}); return; }
    const salesOrderRef = db.collection("users").doc(caller.uid).collection("sales_orders").doc(orderId);
    try {
      await db.runTransaction(async (transaction) => {
        const salesSnapshot = await transaction.get(salesOrderRef);
        const salesData = salesSnapshot.data();
        if (!salesSnapshot.exists || !salesData) throw new Error("ORDER_NOT_FOUND");
        const expectedState = nextState === "return_completed" ? "return_processing" : "exchange_processing";
        if (salesData.afterSalesStatus !== expectedState) throw new Error("INVALID_STATUS");
        const paymentRef = db.collection("tossPaymentOrders").doc(cleanString(salesData.orderNumber, 64));
        const paymentSnapshot = await transaction.get(paymentRef);
        const paymentData = paymentSnapshot.data();
        const restored = nextState === "return_completed" && paymentData?.inventoryReserved === true && !paymentData.inventoryRestoredAt
          ? await adjustReservedInventory(transaction, paymentData, "restore")
          : false;
        const completedAt = new Date().toISOString();
        const history = Array.isArray(salesData.statusHistory) ? salesData.statusHistory.slice(-99) : [];
        transaction.update(salesOrderRef, {
          afterSalesStatus: nextState,
          afterSalesRequest: {...salesData.afterSalesRequest, sellerResponse, completedAt},
          statusHistory: [...history, {
            id: randomUUID(), from: expectedState === "return_processing" ? "반품 처리 중" : "교환 처리 중",
            to: nextState === "return_completed" ? "반품 완료" : "교환 완료", reason: "요청 처리 완료",
            note: sellerResponse, actorUid: caller.uid, actorLabel: "판매자", createdAt: completedAt,
          }],
          updatedAt: FieldValue.serverTimestamp(),
          ...(restored ? {inventoryRestoredAt: FieldValue.serverTimestamp()} : {}),
        });
        if (paymentSnapshot.exists && restored) transaction.update(paymentRef, {inventoryRestoredAt: FieldValue.serverTimestamp()});
      });
      response.status(200).json({orderId, afterSalesStatus: nextState});
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      response.status(code === "ORDER_NOT_FOUND" ? 404 : 409).json({message: code === "ORDER_NOT_FOUND" ? "주문을 찾을 수 없습니다." : "현재 요청 상태에서는 완료 처리할 수 없습니다. 새로고침 후 확인해주세요."});
    }
  },
);

export const lookupSalesOrder = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 15,
    invoker: "public",
  },
  async (request, response) => {
    response.set("Cache-Control", "private, no-store");
    const origin = request.get("origin") || "";
    if (orderLookupOrigins.has(origin)) response.set("Access-Control-Allow-Origin", origin);
    response.set("Vary", "Origin");
    if (request.method === "OPTIONS") {
      response.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
      response.set("Access-Control-Allow-Methods", "POST");
      response.status(204).send("");
      return;
    }
    if (request.method !== "POST") {
      response.set("Allow", "POST").status(405).json({message: "Method not allowed"});
      return;
    }
    if (origin && !orderLookupOrigins.has(origin)) {
      response.status(403).json({message: "허용되지 않은 요청입니다."});
      return;
    }

    const requesterIp = cleanString(request.ip || "unknown", 96);
    const rateLimitRef = db.collection("orderLookupRateLimits").doc(
      createHash("sha256").update(requesterIp).digest("hex"),
    );
    try {
      await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(rateLimitRef);
        const now = Date.now();
        const previousWindow = snapshot.data()?.windowStartedAt;
        const windowStartedAt = previousWindow instanceof Timestamp ? previousWindow.toMillis() : 0;
        const withinWindow = now - windowStartedAt < 60 * 60 * 1000;
        const count = withinWindow ? Number(snapshot.data()?.count || 0) : 0;
        if (count >= 10) throw new Error("RATE_LIMITED");
        transaction.set(rateLimitRef, {
          count: count + 1,
          windowStartedAt: withinWindow ? previousWindow : Timestamp.fromMillis(now),
          updatedAt: FieldValue.serverTimestamp(),
        });
      });
    } catch (error) {
      if (error instanceof Error && error.message === "RATE_LIMITED") {
        response.set("Retry-After", "3600").status(429).json({message: "조회 요청이 너무 많습니다. 잠시 후 다시 시도해주세요."});
        return;
      }
      logger.error("Order lookup rate limit check failed", {error});
      response.status(503).json({message: "주문 조회를 잠시 이용할 수 없습니다."});
      return;
    }

    const authenticatedBuyer = await optionalAuthenticatedUser(request);
    const authenticatedEmail = authenticatedBuyer?.email_verified === true
      ? normalizeOrderLookupEmail(authenticatedBuyer.email)
      : "";
    const ownerUid = typeof request.body?.ownerUid === "string" ? request.body.ownerUid.trim() : "";
    const orderNumber = cleanString(request.body?.orderNumber, 64).toUpperCase();
    const normalizedPhone = normalizeOrderLookupPhone(request.body?.buyerContact);
    const normalizedEmail = normalizeOrderLookupEmail(request.body?.buyerEmail);
    const accountOnly = request.body?.accountOnly === true;
    const hasValidOrderNumber = !orderNumber || /^LZ-\d{8}-(?:[A-Z0-9]{6}|[A-F0-9]{10})$/.test(orderNumber);
    const hasGuestIdentity = /^\S+@\S+\.\S+$/.test(normalizedEmail) && normalizedPhone.length >= 9;
    if (!isValidFirebaseUid(ownerUid) || !hasValidOrderNumber || (!authenticatedBuyer && !hasGuestIdentity)) {
      response.status(accountOnly && !authenticatedBuyer ? 401 : 400).json({
        message: accountOnly && !authenticatedBuyer
          ? "로그인 후 내 주문을 조회해주세요."
          : "주문할 때 입력한 이메일과 휴대폰 번호를 정확히 입력해주세요.",
      });
      return;
    }

    const ordersRef = db.collection("users").doc(ownerUid).collection("sales_orders");
    const candidateById = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
    if (orderNumber) {
      const snapshot = await ordersRef.where("orderNumber", "==", orderNumber).limit(1).get();
      snapshot.docs.forEach((document) => candidateById.set(document.id, document));
    } else if (authenticatedBuyer) {
      const queries = [ordersRef.where("buyerUid", "==", authenticatedBuyer.uid).limit(50).get()];
      if (authenticatedEmail) {
        queries.push(
          ordersRef.where("buyerEmailNormalized", "==", authenticatedEmail).limit(50).get(),
          ordersRef.where("buyerEmail", "==", authenticatedEmail).limit(50).get(),
        );
      }
      const snapshots = await Promise.all(queries);
      snapshots.forEach((snapshot) => snapshot.docs.forEach((document) => candidateById.set(document.id, document)));
    } else {
      const snapshot = await ordersRef.where("buyerContactNormalized", "==", normalizedPhone).limit(100).get();
      snapshot.docs.forEach((document) => candidateById.set(document.id, document));
    }
    const matchingDocuments = [...candidateById.values()]
      .filter((document) => orderMatchesBuyerIdentity(document.data(), authenticatedBuyer
        ? {uid: authenticatedBuyer.uid, email: authenticatedEmail}
        : {email: normalizedEmail, phone: normalizedPhone}))
      .sort((left, right) => {
        const leftAt = left.data().createdAt instanceof Timestamp ? left.data().createdAt.toMillis() : 0;
        const rightAt = right.data().createdAt instanceof Timestamp ? right.data().createdAt.toMillis() : 0;
        return rightAt - leftAt;
      })
      .slice(0, 50);

    const orders = await Promise.all(matchingDocuments.map(async (document) => {
      const data = document.data();
      const createdAt = data.createdAt instanceof Timestamp ? data.createdAt.toDate().toISOString() : null;
      let digitalDownload = {};
      if (data.status === "paid" && data.salesType === "digital_file" && typeof data.orderNumber === "string") {
        const paymentRef = db.collection("tossPaymentOrders").doc(data.orderNumber);
        const payment = await paymentRef.get();
        if (payment.exists && payment.data()?.status === "PAID") {
          digitalDownload = await createDigitalDownload(payment.data() || {}, paymentRef, data.orderNumber);
        }
      }
      return {
        orderNumber: typeof data.orderNumber === "string" ? data.orderNumber : "",
        productName: typeof data.productName === "string" ? data.productName : "상품",
        amount: typeof data.amount === "number" ? data.amount : 0,
        salesType: data.salesType === "digital_file" ? "digital_file" : "product",
        status: ["pending", "paid", "cancelled"].includes(data.status) ? data.status : "pending",
        fulfillmentStatus: ["payment_pending", "preparing", "shipping", "delivered"].includes(data.fulfillmentStatus)
          ? data.fulfillmentStatus : "payment_pending",
        carrier: typeof data.carrier === "string" ? data.carrier : "",
        trackingNumber: typeof data.trackingNumber === "string" ? data.trackingNumber : "",
        afterSalesStatus: typeof data.afterSalesStatus === "string" ? data.afterSalesStatus : "none",
        afterSalesRequest: data.afterSalesRequest && typeof data.afterSalesRequest === "object" ? {
          type: cleanString(data.afterSalesRequest.type, 20),
          reason: cleanString(data.afterSalesRequest.reason, 200),
          detail: cleanString(data.afterSalesRequest.detail, 1000),
          requestedAt: cleanString(data.afterSalesRequest.requestedAt, 50),
          sellerResponse: cleanString(data.afterSalesRequest.sellerResponse, 1000),
          completedAt: cleanString(data.afterSalesRequest.completedAt, 50),
        } : null,
        createdAt,
        ...digitalDownload,
      };
    }));
    response.status(200).json({orders});
  },
);

export const kakaoOAuthStart = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 30,
    invoker: "public",
    secrets: [kakaoRestApiKey],
  },
  async (request, response) => {
    if (request.method !== "GET") {
      response.set("Allow", "GET").status(405).send("Method not allowed");
      return;
    }

    const returnTo = normalizeKakaoReturnTo(singleQueryString(request.query.returnTo));
    const state = randomBytes(32).toString("hex");
    await db.collection("kakaoOAuthStates").doc(hashOAuthState(state)).set({
      returnTo,
      createdAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + 10 * 60 * 1000),
      used: false,
    });

    response.setHeader(
      "Set-Cookie",
      `${oauthStateCookieName}=${encodeURIComponent(state)}; Max-Age=600; Path=/auth/kakao; HttpOnly; Secure; SameSite=Lax`,
    );
    // Do not leak a localhost referrer through the redirect chain. Providers
    // can reject an otherwise valid callback when the initiating local origin
    // is not one of the production service URLs registered in their console.
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Cache-Control", "no-store");

    const authorizationUrl = new URL("https://kauth.kakao.com/oauth/authorize");
    authorizationUrl.searchParams.set("response_type", "code");
    authorizationUrl.searchParams.set("client_id", kakaoRestApiKey.value());
    authorizationUrl.searchParams.set("redirect_uri", kakaoRedirectUri);
    authorizationUrl.searchParams.set("state", state);
    response.redirect(302, authorizationUrl.toString());
  },
);

export const kakaoOAuthCallback = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 60,
    invoker: "public",
    secrets: [kakaoRestApiKey, kakaoClientSecret],
  },
  async (request, response) => {
    if (request.method !== "GET") {
      response.set("Allow", "GET").status(405).send("Method not allowed");
      return;
    }

    const state = singleQueryString(request.query.state);
    const code = singleQueryString(request.query.code);
    const providerError = singleQueryString(request.query.error);
    const stateCookie = readCookie(request.get("cookie") || "", oauthStateCookieName);
    const stateRef = state ? db.collection("kakaoOAuthStates").doc(hashOAuthState(state)) : null;
    let returnTo = "https://linkzip.kr/auth/kakao/complete";

    response.setHeader(
      "Set-Cookie",
      `${oauthStateCookieName}=; Max-Age=0; Path=/auth/kakao; HttpOnly; Secure; SameSite=Lax`,
    );

    try {
      if (!state || !stateRef || !stateCookie || !timingSafeStringEqual(state, stateCookie)) {
        throw new Error("Invalid OAuth state cookie");
      }

      await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(stateRef);
        const data = snapshot.data();
        const expiresAt = data?.expiresAt as Timestamp | undefined;
        if (!snapshot.exists || !data || data.used === true || !expiresAt || expiresAt.toMillis() < Date.now()) {
          throw new Error("Expired or already used OAuth state");
        }
        returnTo = normalizeKakaoReturnTo(typeof data.returnTo === "string" ? data.returnTo : "");
        transaction.update(stateRef, {used: true, usedAt: FieldValue.serverTimestamp()});
      });

      if (providerError || !code) {
        redirectToKakaoResult(response, returnTo, {error: "authorization_cancelled"});
        return;
      }

      const tokenBody = new URLSearchParams({
        grant_type: "authorization_code",
        client_id: kakaoRestApiKey.value(),
        redirect_uri: kakaoRedirectUri,
        code,
        client_secret: kakaoClientSecret.value(),
      });
      const tokenResponse = await fetch("https://kauth.kakao.com/oauth/token", {
        method: "POST",
        headers: {"Content-Type": "application/x-www-form-urlencoded;charset=utf-8"},
        body: tokenBody,
      });
      const tokenPayload = await tokenResponse.json() as {access_token?: string; error?: string};
      if (!tokenResponse.ok || !tokenPayload.access_token) {
        logger.warn("Kakao token exchange failed", {status: tokenResponse.status, error: tokenPayload.error});
        throw new Error("Kakao token exchange failed");
      }

      const profileResponse = await fetch("https://kapi.kakao.com/v2/user/me", {
        method: "GET",
        headers: {
          Authorization: `Bearer ${tokenPayload.access_token}`,
          "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
        },
      });
      const kakaoProfile = await profileResponse.json() as KakaoProfileResponse;
      if (!profileResponse.ok || (typeof kakaoProfile.id !== "number" && typeof kakaoProfile.id !== "string")) {
        logger.warn("Kakao user profile request failed", {status: profileResponse.status});
        throw new Error("Kakao user profile request failed");
      }

      const firebaseUid = await resolveKakaoFirebaseUid(kakaoProfile);
      const customToken = await getAuth().createCustomToken(firebaseUid, {loginProvider: "kakao"});
      redirectToKakaoResult(response, returnTo, {custom_token: customToken});
    } catch (error) {
      logger.error("Kakao OAuth callback failed", error);
      redirectToKakaoResult(response, returnTo, {error: "login_failed"});
    }
  },
);

export const naverOAuthStart = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 30,
    invoker: "public",
    secrets: [naverClientId],
  },
  async (request, response) => {
    if (request.method !== "GET") {
      response.set("Allow", "GET").status(405).send("Method not allowed");
      return;
    }

    const returnTo = normalizeNaverReturnTo(singleQueryString(request.query.returnTo));
    const state = randomBytes(32).toString("hex");
    await db.collection("naverOAuthStates").doc(hashOAuthState(state)).set({
      returnTo,
      createdAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + 10 * 60 * 1000),
      used: false,
    });

    response.setHeader(
      "Set-Cookie",
      `${oauthStateCookieName}=${encodeURIComponent(state)}; Max-Age=600; Path=/auth/naver; HttpOnly; Secure; SameSite=Lax`,
    );
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Cache-Control", "no-store");

    const authorizationUrl = new URL("https://nid.naver.com/oauth2.0/authorize");
    authorizationUrl.searchParams.set("response_type", "code");
    authorizationUrl.searchParams.set("client_id", naverClientId.value());
    authorizationUrl.searchParams.set("redirect_uri", naverRedirectUri);
    authorizationUrl.searchParams.set("state", state);
    // NAVER validates the service URL from the browser navigation context.
    // A bare 302 can retain localhost as the referrer across the redirect
    // chain, which NAVER rejects with disp_stat=208. Render one canonical-host
    // document first so the provider navigation starts from linkzip.kr.
    const destination = JSON.stringify(authorizationUrl.toString()).replace(/</g, "\\u003c");
    response
      .status(200)
      .set({
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
      })
      .send(`<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>NAVER 로그인</title></head><body><script>window.location.replace(${destination});</script></body></html>`);
  },
);

export const naverOAuthCallback = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 60,
    invoker: "public",
    secrets: [naverClientId, naverClientSecret],
  },
  async (request, response) => {
    if (request.method !== "GET") {
      response.set("Allow", "GET").status(405).send("Method not allowed");
      return;
    }

    const state = singleQueryString(request.query.state);
    const code = singleQueryString(request.query.code);
    const providerError = singleQueryString(request.query.error);
    const stateCookie = readCookie(request.get("cookie") || "", oauthStateCookieName);
    const stateRef = state ? db.collection("naverOAuthStates").doc(hashOAuthState(state)) : null;
    let returnTo = "https://linkzip.kr/auth/naver/complete";

    response.setHeader(
      "Set-Cookie",
      `${oauthStateCookieName}=; Max-Age=0; Path=/auth/naver; HttpOnly; Secure; SameSite=Lax`,
    );

    try {
      if (!state || !stateRef || !stateCookie || !timingSafeStringEqual(state, stateCookie)) {
        throw new Error("Invalid OAuth state cookie");
      }

      await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(stateRef);
        const data = snapshot.data();
        const expiresAt = data?.expiresAt as Timestamp | undefined;
        if (!snapshot.exists || !data || data.used === true || !expiresAt || expiresAt.toMillis() < Date.now()) {
          throw new Error("Expired or already used OAuth state");
        }
        returnTo = normalizeNaverReturnTo(typeof data.returnTo === "string" ? data.returnTo : "");
        transaction.update(stateRef, {used: true, usedAt: FieldValue.serverTimestamp()});
      });

      if (providerError || !code) {
        redirectToNaverResult(response, returnTo, {error: "authorization_cancelled"});
        return;
      }

      const tokenBody = new URLSearchParams({
        grant_type: "authorization_code",
        client_id: naverClientId.value(),
        client_secret: naverClientSecret.value(),
        code,
        state,
      });
      const tokenResponse = await fetch("https://nid.naver.com/oauth2.0/token", {
        method: "POST",
        headers: {"Content-Type": "application/x-www-form-urlencoded;charset=utf-8"},
        body: tokenBody,
      });
      const tokenPayload = await tokenResponse.json() as {access_token?: string; error?: string; error_description?: string};
      if (!tokenResponse.ok || !tokenPayload.access_token) {
        logger.warn("Naver token exchange failed", {status: tokenResponse.status, error: tokenPayload.error});
        throw new Error("Naver token exchange failed");
      }

      const profileResponse = await fetch("https://openapi.naver.com/v1/nid/me", {
        method: "GET",
        headers: {Authorization: `Bearer ${tokenPayload.access_token}`},
      });
      const naverProfile = await profileResponse.json() as NaverProfileResponse;
      if (!profileResponse.ok || naverProfile.resultcode !== "00" || !naverProfile.response?.id) {
        logger.warn("Naver user profile request failed", {
          status: profileResponse.status,
          resultcode: naverProfile.resultcode,
        });
        throw new Error("Naver user profile request failed");
      }

      const firebaseUid = await resolveNaverFirebaseUid(naverProfile);
      const customToken = await getAuth().createCustomToken(firebaseUid, {
        loginProvider: "naver",
        naverDisplayName: getNaverDisplayName(naverProfile),
      });
      redirectToNaverResult(response, returnTo, {custom_token: customToken});
    } catch (error) {
      logger.error("Naver OAuth callback failed", error);
      redirectToNaverResult(response, returnTo, {error: "login_failed"});
    }
  },
);

export const metaInstagramWebhook = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 30,
    invoker: "public",
    secrets: [metaWebhookVerifyToken, metaAppSecret, metaInstagramAppSecret],
  },
  async (request, response) => {
    if (request.method === "GET") {
      const result = verifyWebhookChallenge(
        request.query,
        metaWebhookVerifyToken.value(),
      );

      if (!result.ok) {
        logger.warn("Meta webhook verification rejected", {
          status: result.status,
          hasMode: typeof request.query["hub.mode"] === "string",
          hasToken: typeof request.query["hub.verify_token"] === "string",
          hasChallenge: typeof request.query["hub.challenge"] === "string",
        });
        response.status(result.status).send(result.message);
        return;
      }

      response.status(200).send(result.challenge);
      return;
    }

    if (request.method !== "POST") {
      response.set("Allow", "GET, POST").status(405).send("Method not allowed");
      return;
    }

    const signature = request.get("x-hub-signature-256");
    if (!verifyMetaSignature(request.rawBody, signature, [
      metaInstagramAppSecret.value(),
      metaAppSecret.value(),
    ])) {
      logger.warn("Rejected Meta webhook with an invalid signature");
      response.status(401).send("Invalid signature");
      return;
    }

    const eventId = webhookEventId(request.rawBody);
    const eventRef = db.collection("metaInstagramWebhookEvents").doc(eventId);
    let duplicate = false;

    await db.runTransaction(async (transaction) => {
      const existingEvent = await transaction.get(eventRef);
      if (existingEvent.exists) {
        duplicate = true;
        return;
      }

      transaction.create(eventRef, {
        provider: "meta",
        object: typeof request.body?.object === "string" ? request.body.object : null,
        payload: request.body,
        status: "received",
        receivedAt: FieldValue.serverTimestamp(),
        expiresAt: Timestamp.fromMillis(Date.now() + 30 * 24 * 60 * 60 * 1000),
      });
    });

    logger.info("Meta Instagram webhook received", {
      eventId,
      duplicate,
      ...describeInstagramWebhookPayload(request.body),
    });
    response.status(200).send("EVENT_RECEIVED");
  },
);

export const startInstagramOAuth = onCall(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 30,
    secrets: [metaInstagramAppId],
  },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
    await requireInstagramPlan(request.auth.uid);
    const {profileId} = await requireInstagramProfile(request.auth.uid, request.data?.profileId);

    const state = randomOAuthState();
    await db.collection("metaInstagramOAuthStates").doc(hashOAuthState(state)).set({
      uid: request.auth.uid,
      profileId,
      returnOrigin: instagramReturnOrigin(request.data?.returnOrigin),
      createdAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + 10 * 60 * 1000),
      used: false,
    });

    const authorizationUrl = new URL("https://www.instagram.com/oauth/authorize");
    authorizationUrl.searchParams.set("enable_fb_login", "0");
    authorizationUrl.searchParams.set("force_authentication", "1");
    authorizationUrl.searchParams.set("client_id", metaInstagramAppId.value());
    authorizationUrl.searchParams.set("redirect_uri", instagramRedirectUri);
    authorizationUrl.searchParams.set("response_type", "code");
    authorizationUrl.searchParams.set("scope", instagramScopes.join(","));
    authorizationUrl.searchParams.set("state", state);

    return {authorizationUrl: authorizationUrl.toString()};
  },
);

export const instagramOAuthCallback = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 60,
    invoker: "public",
    secrets: [metaInstagramAppId, metaInstagramAppSecret, metaTokenEncryptionKey],
  },
  async (request, response) => {
    if (request.method !== "GET") {
      response.set("Allow", "GET").status(405).send("Method not allowed");
      return;
    }

    const rawCode = singleQueryString(request.query.code);
    const code = rawCode.trim().replace(/ /g, "+").replace(/#_$/, "");
    const state = singleQueryString(request.query.state);
    const error = singleQueryString(request.query.error);
    // Resolved before the state is consumed so every exit below -- the failures
    // included -- lands back on the origin the flow started from.
    const returnOrigin = await storedInstagramReturnOrigin(state);
    if (error || !code || !state) {
      redirectToInstagramResult(response, "error", "authorization_cancelled", returnOrigin);
      return;
    }

    try {
      logger.info("Instagram OAuth callback received", {
        codeLength: code.length,
        codeWasNormalized: code !== rawCode,
        redirectUri: instagramRedirectUri,
      });
      const stateRef = db.collection("metaInstagramOAuthStates").doc(hashOAuthState(state));
      let uid = "";
      let profileId = "primary";
      await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(stateRef);
        const data = snapshot.data();
        if (!snapshot.exists || !data || data.used === true) {
          throw new Error("Invalid or already used OAuth state");
        }
        const expiresAt = data.expiresAt as Timestamp | undefined;
        if (!expiresAt || expiresAt.toMillis() < Date.now() || typeof data.uid !== "string") {
          throw new Error("Expired OAuth state");
        }
        uid = data.uid;
        profileId = instagramProfileId(data.profileId);
        transaction.update(stateRef, {used: true, usedAt: FieldValue.serverTimestamp()});
      });

      await requireInstagramPlan(uid);
      const {connectionRef} = await requireInstagramProfile(uid, profileId);

      const shortToken = await exchangeAuthorizationCode(code, instagramRedirectUri);
      logger.info("Instagram OAuth short-lived token exchanged", {
        grantedPermissions: shortToken.permissions,
        deniedPermissions: instagramScopes.filter(
          (scope) => shortToken.permissions.length && !shortToken.permissions.includes(scope),
        ),
      });
      const longToken = await exchangeLongLivedToken(shortToken.accessToken);
      logger.info("Instagram OAuth long-lived token exchanged");
      const profile = await fetchInstagramProfile(shortToken.userId, longToken.accessToken);
      logger.info("Instagram OAuth profile loaded");
      await subscribeInstagramWebhooks(longToken.accessToken);
      logger.info("Instagram OAuth webhook subscription completed");

      const connectionsRef = db.collection("instagramConnections");
      const [existing, webhookDuplicates, appScopedDuplicates] = await Promise.all([
        connectionRef.get(),
        connectionsRef.where("instagramWebhookUserId", "==", profile.webhookUserId).get(),
        connectionsRef.where("instagramUserId", "==", profile.instagramUserId).get(),
      ]);
      const existingRules = existing.exists ? normalizeStoredRules(existing.data()?.rules) : [];
      const duplicateRefs = new Map<string, DocumentReference>();
      for (const duplicate of [...webhookDuplicates.docs, ...appScopedDuplicates.docs]) {
        if (duplicate.ref.path !== connectionRef.path) {
          duplicateRefs.set(duplicate.ref.path, duplicate.ref);
        }
      }
      const connectionBatch = db.batch();
      for (const duplicateRef of duplicateRefs.values()) {
        connectionBatch.set(duplicateRef, {
          status: "disconnected",
          disconnectedReason: "instagram_account_reassigned",
          disconnectedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        }, {merge: true});
      }
      connectionBatch.set(connectionRef, {
        uid,
        profileId,
        instagramUserId: profile.instagramUserId,
        // The id webhook deliveries arrive under. Kept separate from
        // instagramUserId because Graph calls still have to use that one.
        instagramWebhookUserId: profile.webhookUserId,
        username: profile.username,
        name: profile.name,
        profilePictureUrl: profile.profilePictureUrl,
        accessToken: encryptSecret(longToken.accessToken, metaTokenEncryptionKey.value()),
        tokenExpiresAt: longToken.expiresIn
          ? Timestamp.fromMillis(Date.now() + longToken.expiresIn * 1000)
          : null,
        // Fall back to the requested list only when Instagram sends nothing, so
        // an unexpected response shape cannot make every scope look missing.
        scopes: shortToken.permissions.length ? shortToken.permissions : instagramScopes,
        rules: existingRules,
        status: "connected",
        connectedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      await connectionBatch.commit();
      if (duplicateRefs.size > 0) {
        logger.info("Instagram duplicate connections deactivated", {
          instagramUserId: shortToken.userId,
          count: duplicateRefs.size,
        });
      }

      redirectToInstagramResult(response, "connected", undefined, returnOrigin, profileId);
    } catch (callbackError) {
      logger.error("Instagram OAuth callback failed", callbackError);
      redirectToInstagramResult(response, "error", "connection_failed", returnOrigin);
    }
  },
);

export const getInstagramConnectionStatus = onCall(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 30,
    secrets: [metaTokenEncryptionKey],
  },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
    const instagramAccess = await instagramEntitlementsForUid(request.auth.uid);
    const usageMonth = new Date().toISOString().slice(0, 7);
    const {profileId, connectionRef} = await requireInstagramProfile(request.auth.uid, request.data?.profileId);
    const usageSnapshot = await db.doc(profileDocumentPath("instagramAutomationUsage", `${request.auth.uid}_${usageMonth}`, profileId)).get();
    const snapshot = await connectionRef.get();
    const data = snapshot.data();
    if (!snapshot.exists || data?.status !== "connected") return {
      connected: false,
      hasSavedConnection: snapshot.exists && Boolean(data?.accessToken),
      disconnectedReason: typeof data?.disconnectedReason === "string" ? data.disconnectedReason : "",
      previousUsername: typeof data?.username === "string" ? data.username : "",
      planLocked: false,
      plan: instagramAccess.plan,
      monthlyUsage: Number(usageSnapshot.data()?.count || 0),
      monthlyLimit: instagramAccess.entitlements.maxInstagramDeliveriesPerMonth,
    };
    let grantedScopes: string[] = [];
    let subscribedFields: string[] = [];
    let diagnosticError = "";
    // profile_picture_url is a CDN link that stops resolving after a while, so
    // the copy saved at connect time is only a fallback for when Graph is
    // unreachable. The status call already fetches the profile, so ask it for
    // the display fields too and prefer what it returns.
    let liveProfile: {username?: string; name?: string; profilePictureUrl?: string} = {};
    try {
      const token = decryptSecret(
        data.accessToken as EncryptedSecret,
        metaTokenEncryptionKey.value(),
      );
      const instagramUserId = encodeURIComponent(String(data.instagramUserId || ""));
      const profileUrl = new URL(
        `https://graph.instagram.com/${instagramGraphVersion}/${instagramUserId}`,
      );
      profileUrl.searchParams.set("fields", "user_id,username,name,profile_picture_url");
      const subscriptionUrl = new URL(
        `https://graph.instagram.com/${instagramGraphVersion}/${instagramUserId}/subscribed_apps`,
      );
      const [profileResult, subscriptionResult] = await Promise.all([
        metaFetch(profileUrl.toString(), {
          headers: {Authorization: `Bearer ${token}`},
        }),
        metaFetch(subscriptionUrl.toString(), {
          headers: {Authorization: `Bearer ${token}`},
        }),
      ]);
      liveProfile = {
        username: stringField(profileResult, "username") || undefined,
        name: stringField(profileResult, "name") || undefined,
        profilePictureUrl: stringField(profileResult, "profile_picture_url") || undefined,
      };
      // Connections made before the webhook id was stored would otherwise need
      // a reconnect before automation could match their deliveries. The call
      // already has the value in hand, so fill it in once.
      const webhookUserId = stringField(profileResult, "user_id");
      if (webhookUserId && data.instagramWebhookUserId !== webhookUserId) {
        await snapshot.ref.update({instagramWebhookUserId: webhookUserId});
      }
      grantedScopes = Array.isArray(data.scopes)
        ? data.scopes.filter((scope): scope is string => typeof scope === "string")
        : [];
      const subscriptions = Array.isArray(subscriptionResult.data) ? subscriptionResult.data : [];
      subscribedFields = subscriptions.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const fields = (item as Record<string, unknown>).subscribed_fields;
        return Array.isArray(fields)
          ? fields.filter((field): field is string => typeof field === "string")
          : [];
      });
    } catch (diagnosticFailure) {
      diagnosticError = diagnosticFailure instanceof Error
        ? diagnosticFailure.message
        : "인스타그램 권한 상태를 확인하지 못했습니다.";
      logger.warn("Instagram connection diagnostics failed", {
        uid: request.auth.uid,
        error: diagnosticError,
      });
    }
    const missingScopes = diagnosticError
      ? []
      : instagramScopes.filter((scope) => !grantedScopes.includes(scope));
    const missingWebhookFields = diagnosticError
      ? []
      : ["comments", "messages"].filter((field) => !subscribedFields.includes(field));
    // Subscribing succeeds even when Instagram then keeps none of the fields, so
    // the POST returning OK at connect time proves nothing. What the GET reports
    // back is the only account-level answer to "will a comment be delivered".
    logger.info("Instagram connection diagnostics", {
      instagramUserId: String(data.instagramUserId || ""),
      subscribedFields,
      missingWebhookFields,
      missingScopes,
      ruleCount: normalizeStoredRules(data.rules).length,
    });
    return {
      connected: true,
      username: liveProfile.username
        || (typeof data.username === "string" ? data.username : ""),
      name: liveProfile.name || (typeof data.name === "string" ? data.name : ""),
      profilePictureUrl: liveProfile.profilePictureUrl
        || (typeof data.profilePictureUrl === "string" ? data.profilePictureUrl : ""),
      rules: normalizeStoredRules(data.rules),
      tokenExpiresAt: data.tokenExpiresAt instanceof Timestamp
        ? data.tokenExpiresAt.toDate().toISOString()
        : null,
      grantedScopes,
      subscribedFields,
      missingScopes,
      missingWebhookFields,
      diagnosticError,
      planLocked: false,
      plan: instagramAccess.plan,
      monthlyUsage: Number(usageSnapshot.data()?.count || 0),
      monthlyLimit: instagramAccess.entitlements.maxInstagramDeliveriesPerMonth,
    };
  },
);

export const listInstagramMedia = onCall(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 30,
    secrets: [metaTokenEncryptionKey],
  },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
    await requireInstagramPlan(request.auth.uid);
    const {connectionRef} = await requireInstagramProfile(request.auth.uid, request.data?.profileId);
    const snapshot = await connectionRef.get();
    const connection = snapshot.data() as InstagramConnection | undefined;
    if (!snapshot.exists || !connection || connection.status !== "connected") {
      throw new HttpsError("failed-precondition", "인스타그램 계정을 먼저 연결해주세요.");
    }
    const token = decryptSecret(connection.accessToken, metaTokenEncryptionKey.value());
    const url = new URL(
      `https://graph.instagram.com/${instagramGraphVersion}/${encodeURIComponent(connection.instagramUserId)}/media`,
    );
    url.searchParams.set(
      "fields",
      "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,comments_count",
    );
    // The Meta review post can be older than the most recent 60 uploads on an
    // active creator account. Request the API's 100-item page so reviewers can
    // select the documented public test post without broadening access beyond
    // media that already belongs to the connected professional account.
    url.searchParams.set("limit", "100");
    const result = await metaFetch(url.toString(), {
      headers: {Authorization: `Bearer ${token}`},
    });
    const data = Array.isArray(result.data) ? result.data : [];
    // A comment that never reaches the webhook has two possible explanations,
    // and they need opposite fixes: the delivery was dropped, or the comment
    // was never on this account's media at all. The comment counts on the most
    // recent posts separate the two.
    logger.info("Instagram media listed", {
      instagramUserId: connection.instagramUserId,
      mediaCount: data.length,
      recent: data.slice(0, 5).map((item) => {
        const media = (item || {}) as Record<string, unknown>;
        return {
          id: stringField(media, "id"),
          timestamp: stringField(media, "timestamp"),
          commentsCount: typeof media.comments_count === "number" ? media.comments_count : null,
        };
      }),
    });
    // Best effort, and deliberately isolated from the response: Meta does not
    // send comment webhooks for comments the media owner leaves on their own
    // post, so who wrote the newest comments decides whether a missing
    // notification is a bug or the documented behaviour. Only the author and
    // time are read -- never the comment text.
    void (async () => {
      for (const item of data.slice(0, 2)) {
        const mediaId = stringField((item || {}) as Record<string, unknown>, "id");
        if (!mediaId) continue;
        try {
          const commentsUrl = new URL(
            `https://graph.instagram.com/${instagramGraphVersion}/${encodeURIComponent(mediaId)}/comments`,
          );
          commentsUrl.searchParams.set("fields", "username,timestamp");
          commentsUrl.searchParams.set("limit", "5");
          const comments = await metaFetch(commentsUrl.toString(), {
            headers: {Authorization: `Bearer ${token}`},
          });
          const rows = Array.isArray(comments.data) ? comments.data : [];
          logger.info("Instagram media comments sampled", {
            mediaId,
            // An empty result and a result we failed to parse look identical in
            // the authors list, and only one of them is Meta's doing.
            responseKeys: Object.keys(comments),
            dataIsArray: Array.isArray(comments.data),
            dataLength: rows.length,
            authors: rows.map((row) => {
              const comment = (row || {}) as Record<string, unknown>;
              return `${stringField(comment, "username")}@${stringField(comment, "timestamp")}`;
            }),
          });
        } catch (sampleError) {
          logger.warn("Instagram comment sample failed", {mediaId, error: sampleError});
        }
      }
    })();
    return {
      media: data.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const media = item as Record<string, unknown>;
        const id = stringField(media, "id");
        if (!id) return [];
        return [{
          id,
          caption: stringField(media, "caption"),
          mediaType: stringField(media, "media_type"),
          mediaUrl: stringField(media, "media_url"),
          thumbnailUrl: stringField(media, "thumbnail_url"),
          permalink: stringField(media, "permalink"),
          timestamp: stringField(media, "timestamp"),
        }];
      }),
    };
  },
);

export const saveInstagramAutomationRules = onCall(
  {region: "asia-northeast3", memory: "256MiB", timeoutSeconds: 30},
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
    const {entitlements} = await requireInstagramPlan(request.auth.uid);
    let rules: InstagramAutomationRule[];
    try {
      rules = normalizeAutomationRules(request.data?.rules);
    } catch (error) {
      throw new HttpsError(
        "invalid-argument",
        error instanceof Error ? error.message : "자동 답장 규칙이 올바르지 않습니다.",
      );
    }
    const {connectionRef} = await requireInstagramProfile(request.auth.uid, request.data?.profileId);
    const connectionSnapshot = await connectionRef.get();
    if (!connectionSnapshot.exists || connectionSnapshot.data()?.status !== "connected") {
      throw new HttpsError("failed-precondition", "인스타그램 계정을 먼저 연결해주세요.");
    }
    const existingRuleCount = normalizeStoredRules(connectionSnapshot.data()?.rules).length;
    if (entitlements.maxInstagramRules !== null
      && rules.length > entitlements.maxInstagramRules
      && rules.length > existingRuleCount) {
      throw new HttpsError(
        "resource-exhausted",
        `현재 플랜에서는 DM 자동화 규칙을 최대 ${entitlements.maxInstagramRules}개까지 저장할 수 있습니다.`,
      );
    }
    await connectionRef.update({rules, updatedAt: FieldValue.serverTimestamp()});
    return {saved: true, count: rules.length};
  },
);

export const disconnectInstagram = onCall(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 30,
    secrets: [metaTokenEncryptionKey],
  },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
    const {connectionRef} = await requireInstagramProfile(request.auth.uid, request.data?.profileId);
    const snapshot = await connectionRef.get();
    if (!snapshot.exists) return {disconnected: true};

    const connection = snapshot.data() as InstagramConnection;
    try {
      if (connection.status !== "connected") {
        await connectionRef.delete();
        return {disconnected: true};
      }
      const token = decryptSecret(connection.accessToken, metaTokenEncryptionKey.value());
      await metaFetch(
        `https://graph.instagram.com/${instagramGraphVersion}/${encodeURIComponent(connection.instagramUserId)}/subscribed_apps`,
        {method: "DELETE", headers: {Authorization: `Bearer ${token}`}},
      );
    } catch (unsubscribeError) {
      logger.warn("Instagram webhook unsubscribe failed", unsubscribeError);
    }
    await connectionRef.delete();
    return {disconnected: true};
  },
);

const kakaoConnectionStatus = (data: FirebaseFirestore.DocumentData | undefined) => {
  if (!data || data.status !== "connected") return {connected: false};
  const apiKey = typeof data.apiKey === "string" ? data.apiKey : "";
  return {
    connected: true,
    apiKeyMasked: apiKey.length > 8 ? `${apiKey.slice(0, 4)}••••${apiKey.slice(-4)}` : "••••••••",
    senderPhone: typeof data.senderPhone === "string" ? data.senderPhone : "",
    channelId: typeof data.channelId === "string" ? data.channelId : "",
    templateId: typeof data.templateId === "string" ? data.templateId : "",
    templateName: typeof data.templateName === "string" ? data.templateName : "",
    templateContent: typeof data.templateContent === "string" ? data.templateContent : "",
    templateVariables: Array.isArray(data.templateVariables)
      ? data.templateVariables.filter((value): value is string => typeof value === "string")
      : [],
    automationEvent: typeof data.automationEvent === "string" ? data.automationEvent : "disabled",
    variableMapping: data.variableMapping && typeof data.variableMapping === "object"
      ? data.variableMapping as Record<string, string>
      : {},
    balance: typeof data.balance === "number" ? data.balance : null,
    connectedAt: data.connectedAt instanceof Timestamp ? data.connectedAt.toDate().toISOString() : null,
  };
};

type KakaoAutomationEvent = "disabled" | "customer_data_submitted" | "sales_paid" | "donation_paid";

const kakaoAutomationFields: Record<Exclude<KakaoAutomationEvent, "disabled">, Set<string>> = {
  customer_data_submitted: new Set(["name", "phone", "email"]),
  sales_paid: new Set(["orderNumber", "productName", "amount", "buyerName", "phone", "targetUsername"]),
  donation_paid: new Set(["orderNumber", "amount", "nickname", "phone", "targetUsername"]),
};

const kakaoAutomationEvent = (value: unknown): KakaoAutomationEvent => {
  if (value === "customer_data_submitted" || value === "sales_paid" || value === "donation_paid") return value;
  return "disabled";
};

const kakaoVariableMapping = (
  names: string[],
  event: KakaoAutomationEvent,
  value: unknown,
): Record<string, string> => {
  if (event === "disabled") return {};
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const allowedFields = kakaoAutomationFields[event];
  return Object.fromEntries(names.map((name) => {
    const field = typeof source[name] === "string" ? source[name].trim() : "";
    if (!allowedFields.has(field)) {
      throw new HttpsError("invalid-argument", `${name} 변수에 사용할 자동 입력값을 선택해주세요.`);
    }
    return [name, field];
  }));
};

const kakaoConnectionError = (error: unknown): HttpsError => {
  if (error instanceof SolapiApiError) {
    if (error.status === 401 || error.status === 403) {
      return new HttpsError("permission-denied", "SOLAPI API Key와 API Secret을 확인해주세요.");
    }
    return new HttpsError("failed-precondition", `SOLAPI 확인 실패: ${error.message}`);
  }
  return new HttpsError("internal", "SOLAPI 연결 상태를 확인하지 못했습니다.");
};

export const getKakaoAlimtalkConnectionStatus = onCall(
  {region: "asia-northeast3", memory: "256MiB", timeoutSeconds: 20},
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
    const {profileId} = await requireProfile(request.auth.uid, request.data?.profileId);
    const snapshot = await db.collection("kakaoAlimtalkConnections").doc(profileConnectionId(request.auth.uid, profileId)).get();
    return kakaoConnectionStatus(snapshot.data());
  },
);

export const connectKakaoAlimtalk = onCall(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 30,
    secrets: [metaTokenEncryptionKey],
  },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
    const {profileId} = await requireProfile(request.auth.uid, request.data?.profileId);
    const apiKey = cleanString(request.data?.apiKey, 200);
    const apiSecret = cleanString(request.data?.apiSecret, 300);
    const senderPhone = normalizeSolapiPhone(request.data?.senderPhone);
    const channelId = cleanString(request.data?.channelId, 100);
    const templateId = cleanString(request.data?.templateId, 100);
    if (apiKey.length < 4 || apiSecret.length < 8 || !senderPhone
      || !isSolapiResourceId(channelId) || !isSolapiResourceId(templateId)) {
      throw new HttpsError("invalid-argument", "SOLAPI 키, 발신번호, 채널 ID와 템플릿 ID를 확인해주세요.");
    }
    const credentials = {apiKey, apiSecret};
    try {
      const [balanceResult, templateResult] = await Promise.all([
        solapiRequest<Record<string, unknown>>(credentials, "/cash/v1/balance"),
        solapiRequest<unknown>(
          credentials,
          `/kakao/v2/templates/?templateId=${encodeURIComponent(templateId)}&channelId=${encodeURIComponent(channelId)}&status=APPROVED&isMine=true&limit=20`,
        ),
      ]);
      const template = parseApprovedSolapiTemplate(templateResult, channelId, templateId);
      if (!template) {
        throw new HttpsError(
          "failed-precondition",
          "해당 채널에서 승인 완료된 알림톡 템플릿을 찾지 못했습니다.",
        );
      }
      const balance = typeof balanceResult.balance === "number" ? balanceResult.balance : null;
      const connectionRef = db.collection("kakaoAlimtalkConnections").doc(profileConnectionId(request.auth.uid, profileId));
      const existing = await connectionRef.get();
      await connectionRef.set({
        uid: request.auth.uid,
        profileId,
        provider: "solapi",
        apiKey,
        apiSecret: encryptSecret(apiSecret, metaTokenEncryptionKey.value()),
        senderPhone,
        channelId,
        templateId,
        templateName: template.name,
        templateContent: template.content,
        templateVariables: template.variables,
        automationEvent: "disabled",
        variableMapping: {},
        balance,
        status: "connected",
        connectedAt: existing.data()?.connectedAt || FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      return kakaoConnectionStatus({
        apiKey,
        senderPhone,
        channelId,
        templateId,
        templateName: template.name,
        templateContent: template.content,
        templateVariables: template.variables,
        automationEvent: "disabled",
        variableMapping: {},
        balance,
        status: "connected",
      });
    } catch (error) {
      if (error instanceof HttpsError) throw error;
      throw kakaoConnectionError(error);
    }
  },
);

export const saveKakaoAlimtalkAutomation = onCall(
  {region: "asia-northeast3", memory: "256MiB", timeoutSeconds: 20},
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
    const {profileId} = await requireProfile(request.auth.uid, request.data?.profileId);
    const connectionRef = db.collection("kakaoAlimtalkConnections").doc(profileConnectionId(request.auth.uid, profileId));
    const snapshot = await connectionRef.get();
    const connection = snapshot.data();
    if (!snapshot.exists || connection?.status !== "connected") {
      throw new HttpsError("failed-precondition", "카카오 알림톡을 먼저 연결해주세요.");
    }
    const event = kakaoAutomationEvent(request.data?.automationEvent);
    const variableNames = Array.isArray(connection.templateVariables)
      ? connection.templateVariables.filter((value): value is string => typeof value === "string")
      : [];
    const variableMapping = kakaoVariableMapping(variableNames, event, request.data?.variableMapping);
    await connectionRef.update({
      automationEvent: event,
      variableMapping,
      automationUpdatedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return {saved: true, automationEvent: event, variableMapping};
  },
);

export const sendKakaoAlimtalkTest = onCall(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 30,
    secrets: [metaTokenEncryptionKey],
  },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
    const {profileId} = await requireProfile(request.auth.uid, request.data?.profileId);
    const recipientPhone = normalizeSolapiPhone(request.data?.recipientPhone);
    if (!recipientPhone) throw new HttpsError("invalid-argument", "테스트 수신번호를 확인해주세요.");
    const rateLimit = await enforcePublicRateLimit({
      scope: "kakao-alimtalk-test",
      subject: request.auth.uid,
      maxRequests: 5,
      windowMs: 10 * 60 * 1000,
    });
    if (!rateLimit.allowed) {
      throw new HttpsError("resource-exhausted", "테스트 발송은 10분에 5번까지 가능합니다.");
    }
    const snapshot = await db.collection("kakaoAlimtalkConnections").doc(profileConnectionId(request.auth.uid, profileId)).get();
    const connection = snapshot.data();
    if (!snapshot.exists || connection?.status !== "connected") {
      throw new HttpsError("failed-precondition", "카카오 알림톡을 먼저 연결해주세요.");
    }
    const credentials = {
      apiKey: cleanString(connection.apiKey, 200),
      apiSecret: decryptSecret(connection.apiSecret as EncryptedSecret, metaTokenEncryptionKey.value()),
    };
    const variableNames = Array.isArray(connection.templateVariables)
      ? connection.templateVariables.filter((value): value is string => typeof value === "string")
      : [];
    const variables = solapiTemplateVariables(variableNames, request.data?.variables);
    const missingVariable = Object.entries(variables).find(([, value]) => !value)?.[0];
    if (missingVariable) {
      throw new HttpsError("invalid-argument", `${missingVariable} 치환값을 입력해주세요.`);
    }
    try {
      const result = await solapiRequest<Record<string, unknown>>(
        credentials,
        "/messages/v4/send-many/detail",
        {
          method: "POST",
          body: JSON.stringify({
            messages: [{
              to: recipientPhone,
              from: connection.senderPhone,
              type: "ATA",
              kakaoOptions: {
                pfId: connection.channelId,
                templateId: connection.templateId,
                variables,
                disableSms: true,
              },
            }],
            strict: true,
            allowDuplicates: false,
            showMessageList: true,
          }),
        },
      );
      const groupInfo = result.groupInfo && typeof result.groupInfo === "object"
        ? result.groupInfo as Record<string, unknown>
        : {};
      const groupId = typeof groupInfo.groupId === "string" ? groupInfo.groupId : "";
      await db.collection("kakaoAlimtalkDeliveries").add({
        uid: request.auth.uid,
        profileId,
        kind: "test",
        recipientPhoneLast4: recipientPhone.slice(-4),
        channelId: connection.channelId,
        templateId: connection.templateId,
        providerGroupId: groupId,
        status: "accepted",
        createdAt: FieldValue.serverTimestamp(),
        expiresAt: Timestamp.fromMillis(Date.now() + 90 * 24 * 60 * 60 * 1000),
      });
      return {sent: true, groupId};
    } catch (error) {
      throw kakaoConnectionError(error);
    }
  },
);

export const disconnectKakaoAlimtalk = onCall(
  {region: "asia-northeast3", memory: "256MiB", timeoutSeconds: 20},
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
    const {profileId} = await requireProfile(request.auth.uid, request.data?.profileId);
    await db.collection("kakaoAlimtalkConnections").doc(profileConnectionId(request.auth.uid, profileId)).set({
      uid: request.auth.uid,
      profileId,
      status: "disconnected",
      apiSecret: FieldValue.delete(),
      disconnectedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    }, {merge: true});
    return {disconnected: true};
  },
);

const dispatchKakaoAutomation = async ({
  uid,
  profileId,
  event,
  sourceId,
  recipientPhone: rawRecipientPhone,
  sourceValues,
}: {
  uid: string;
  profileId: string;
  event: Exclude<KakaoAutomationEvent, "disabled">;
  sourceId: string;
  recipientPhone: unknown;
  sourceValues: Record<string, unknown>;
}) => {
  const recipientPhone = normalizeSolapiPhone(rawRecipientPhone);
  if (!recipientPhone) return;
  const owner = await db.collection("users").doc(uid).get();
  if (!ownsProfile(owner.data(), profileId)) return;
  const connectionSnapshot = await db.collection("kakaoAlimtalkConnections").doc(profileConnectionId(uid, profileId)).get();
  const connection = connectionSnapshot.data();
  if (!connectionSnapshot.exists || connection?.status !== "connected" || connection.automationEvent !== event) return;

  const deliveryId = createHash("sha256").update(`${uid}:${profileId}:${event}:${sourceId}`).digest("hex");
  const deliveryRef = db.collection("kakaoAlimtalkDeliveries").doc(deliveryId);
  try {
    await deliveryRef.create({
      uid,
      profileId,
      kind: "automatic",
      event,
      sourceId: cleanString(sourceId, 160),
      recipientPhoneLast4: recipientPhone.slice(-4),
      channelId: connection.channelId,
      templateId: connection.templateId,
      status: "processing",
      createdAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + 90 * 24 * 60 * 60 * 1000),
    });
  } catch {
    // A Firestore event may be delivered more than once. The stable delivery
    // document is the idempotency boundary and prevents duplicate customer messages.
    return;
  }

  const variableNames = Array.isArray(connection.templateVariables)
    ? connection.templateVariables.filter((value): value is string => typeof value === "string")
    : [];
  const variableMapping = connection.variableMapping && typeof connection.variableMapping === "object"
    ? connection.variableMapping as Record<string, unknown>
    : {};
  const rawVariables = Object.fromEntries(variableNames.map((name) => {
    const field = typeof variableMapping[name] === "string" ? variableMapping[name] : "";
    const raw = sourceValues[field];
    const value = typeof raw === "number" && Number.isFinite(raw)
      ? raw.toLocaleString("ko-KR")
      : cleanString(raw, 500);
    return [name, value];
  }));
  const missingVariable = Object.entries(rawVariables).find(([, value]) => !value)?.[0];
  if (missingVariable) {
    await deliveryRef.update({
      status: "skipped_missing_variable",
      errorCode: "MISSING_TEMPLATE_VARIABLE",
      failedVariable: missingVariable,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return;
  }

  try {
    const credentials = {
      apiKey: cleanString(connection.apiKey, 200),
      apiSecret: decryptSecret(connection.apiSecret as EncryptedSecret, metaTokenEncryptionKey.value()),
    };
    const result = await solapiRequest<Record<string, unknown>>(
      credentials,
      "/messages/v4/send-many/detail",
      {
        method: "POST",
        body: JSON.stringify({
          messages: [{
            to: recipientPhone,
            from: connection.senderPhone,
            type: "ATA",
            kakaoOptions: {
              pfId: connection.channelId,
              templateId: connection.templateId,
              variables: solapiTemplateVariables(variableNames, rawVariables),
              disableSms: true,
            },
          }],
          strict: true,
          allowDuplicates: false,
          showMessageList: true,
        }),
      },
    );
    const groupInfo = result.groupInfo && typeof result.groupInfo === "object"
      ? result.groupInfo as Record<string, unknown>
      : {};
    await deliveryRef.update({
      status: "accepted",
      providerGroupId: typeof groupInfo.groupId === "string" ? groupInfo.groupId : "",
      acceptedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  } catch (error) {
    await deliveryRef.update({
      status: "failed",
      errorCode: error instanceof SolapiApiError ? cleanString(error.code, 80) : "SOLAPI_SEND_FAILED",
      updatedAt: FieldValue.serverTimestamp(),
    });
    logger.error("Kakao Alimtalk automation delivery failed", {
      uid,
      event,
      sourceId,
      error: error instanceof Error ? error.name : "unknown",
    });
  }
};

export const processKakaoCustomerDataSubmitted = onDocumentCreated(
  {
    document: "users/{ownerUid}/collected_customer_data/{entryId}",
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 30,
    secrets: [metaTokenEncryptionKey],
  },
  async (event) => {
    const data = event.data?.data();
    if (!data) return;
    await dispatchKakaoAutomation({
      uid: event.params.ownerUid,
      profileId: "primary",
      event: "customer_data_submitted",
      sourceId: event.params.entryId,
      recipientPhone: data.phone,
      sourceValues: {name: data.name, phone: data.phone, email: data.email},
    });
  },
);

export const processKakaoProfileCustomerDataSubmitted = onDocumentCreated(
  {
    document: "users/{ownerUid}/profileData/{profileId}/collected_customer_data/{entryId}",
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 30,
    secrets: [metaTokenEncryptionKey],
  },
  async (event) => {
    const data = event.data?.data();
    if (!data) return;
    await dispatchKakaoAutomation({
      uid: event.params.ownerUid,
      profileId: event.params.profileId,
      event: "customer_data_submitted",
      sourceId: event.params.entryId,
      recipientPhone: data.phone,
      sourceValues: {name: data.name, phone: data.phone, email: data.email},
    });
  },
);

export const processKakaoPaidOrder = onDocumentUpdated(
  {
    document: "tossPaymentOrders/{orderNumber}",
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 30,
    secrets: [metaTokenEncryptionKey],
  },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!after || before?.status === "PAID" || after.status !== "PAID") return;
    const uid = cleanString(after.ownerUid, 128);
    if (!uid) return;
    const automationEvent = after.kind === "donation" ? "donation_paid" : after.kind === "sales" ? "sales_paid" : null;
    if (!automationEvent) return;
    const {profileId} = await publicProfileScope(uid, after.targetUsername);
    await dispatchKakaoAutomation({
      uid,
      profileId,
      event: automationEvent,
      sourceId: event.params.orderNumber,
      recipientPhone: after.buyerContact,
      sourceValues: {
        orderNumber: event.params.orderNumber,
        productName: after.productName,
        amount: after.amount,
        buyerName: after.buyerName || after.depositorName || after.nickname,
        nickname: after.nickname,
        phone: after.buyerContact,
        targetUsername: after.targetUsername,
      },
    });
  },
);

// Meta pings this when someone removes the app from their Instagram or
// Facebook settings. The access token is already dead by that point, so the
// unsubscribe is best effort — dropping the stored connection is the part that
// has to happen, otherwise the app keeps a token it is no longer entitled to.
export const metaInstagramDeauthorize = onRequest(
  {
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 30,
    invoker: "public",
    secrets: [metaAppSecret, metaInstagramAppSecret, metaTokenEncryptionKey],
  },
  async (request, response) => {
    if (request.method !== "POST") {
      response.set("Allow", "POST").status(405).send("Method not allowed");
      return;
    }

    const signedRequest = typeof request.body?.signed_request === "string"
      ? request.body.signed_request
      : undefined;
    const payload = parseSignedRequest(signedRequest, [
      metaAppSecret.value(),
      metaInstagramAppSecret.value(),
    ]);
    if (!payload?.user_id) {
      logger.warn("Instagram deauthorize rejected", {
        hasSignedRequest: Boolean(signedRequest),
      });
      response.status(400).send("Invalid signed_request");
      return;
    }

    const matches = await db.collection("instagramConnections")
      .where("instagramUserId", "==", payload.user_id)
      .get();

    for (const match of matches.docs) {
      const connection = match.data() as InstagramConnection;
      try {
        const token = decryptSecret(connection.accessToken, metaTokenEncryptionKey.value());
        await metaFetch(
          `https://graph.instagram.com/${instagramGraphVersion}/${encodeURIComponent(connection.instagramUserId)}/subscribed_apps`,
          {method: "DELETE", headers: {Authorization: `Bearer ${token}`}},
        );
      } catch (unsubscribeError) {
        logger.warn("Instagram unsubscribe failed during deauthorize", unsubscribeError);
      }
      await match.ref.delete();
    }

    logger.info("Instagram deauthorize processed", {removed: matches.size});
    // Meta retries on a non-2xx, and an unknown user_id is not a failure we can
    // recover from by retrying, so acknowledge either way.
    response.status(200).send("OK");
  },
);

export const processMetaInstagramWebhookEvent = onDocumentCreated(
  {
    document: "metaInstagramWebhookEvents/{eventId}",
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 60,
    secrets: [metaTokenEncryptionKey],
    retry: false,
  },
  async (event) => {
    const eventSnapshot = event.data;
    if (!eventSnapshot) return;
    const events = extractInstagramInboundEvents(eventSnapshot.data().payload);
    let sent = 0;
    let skipped = 0;
    let failed = 0;

    for (const inboundEvent of events) {
      try {
        const outcome = await processInboundEvent(inboundEvent);
        if (outcome === "sent") sent += 1;
        else skipped += 1;
      } catch (processingError) {
        failed += 1;
        logger.error("Instagram automation event failed", {
          eventId: event.params.eventId,
          sourceId: inboundEvent.sourceId,
          error: processingError,
        });
      }
    }

    await eventSnapshot.ref.update({
      status: failed > 0 ? "processed_with_errors" : "processed",
      processedAt: FieldValue.serverTimestamp(),
      result: {received: events.length, sent, skipped, failed},
    });
    logger.info("Instagram automation webhook processed", {
      eventId: event.params.eventId,
      received: events.length,
      sent,
      skipped,
      failed,
    });
  },
);

export const refreshInstagramAccessTokens = onSchedule(
  {
    schedule: "every day 03:17",
    timeZone: "Asia/Seoul",
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 300,
    secrets: [metaTokenEncryptionKey],
  },
  async () => {
    const threshold = Timestamp.fromMillis(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const expiringConnections = await db.collection("instagramConnections")
      .where("tokenExpiresAt", "<=", threshold)
      .limit(100)
      .get();

    for (const snapshot of expiringConnections.docs) {
      const connection = snapshot.data() as InstagramConnection;
      if (connection.status !== "connected") continue;
      try {
        const currentToken = decryptSecret(
          connection.accessToken,
          metaTokenEncryptionKey.value(),
        );
        const url = new URL("https://graph.instagram.com/refresh_access_token");
        url.searchParams.set("grant_type", "ig_refresh_token");
        url.searchParams.set("access_token", currentToken);
        const result = await metaFetch(url.toString());
        const refreshedToken = stringField(result, "access_token");
        const expiresIn = typeof result.expires_in === "number" ? result.expires_in : 0;
        if (!refreshedToken || !expiresIn) throw new Error("Token refresh response was incomplete");
        await snapshot.ref.update({
          accessToken: encryptSecret(refreshedToken, metaTokenEncryptionKey.value()),
          tokenExpiresAt: Timestamp.fromMillis(Date.now() + expiresIn * 1000),
          tokenRefreshedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      } catch (error) {
        logger.error("Instagram token refresh failed", {
          uid: connection.uid,
          instagramUserId: connection.instagramUserId,
          error,
        });
      }
    }
  },
);

type InstagramFollowerStatus = "follower" | "not_follower" | "unverified";

const defaultFollowerPromptMessage =
  "요청하신 자료는 팔로워분께 보내드리고 있어요. 계정을 팔로우한 뒤 아래 버튼을 눌러주세요!";
const defaultFollowerCheckButtonLabel = "팔로우했어요 · 자료 받기";
const defaultFollowerRetryMessage =
  "아직 팔로우가 확인되지 않았어요. 팔로우한 뒤 아래 버튼을 다시 눌러주세요!";

async function instagramFollowerStatus(
  senderId: string,
  token: string,
  ruleId: string,
): Promise<InstagramFollowerStatus> {
  try {
    const profileUrl = new URL(
      `https://graph.instagram.com/${instagramGraphVersion}/${encodeURIComponent(senderId)}`,
    );
    profileUrl.searchParams.set("fields", "is_user_follow_business");
    const profile = await metaFetch(profileUrl.toString(), {
      headers: {Authorization: `Bearer ${token}`},
    });
    if (isConfirmedInstagramFollower(profile)) return "follower";
    return (profile as Record<string, unknown>).is_user_follow_business === false
      ? "not_follower"
      : "unverified";
  } catch (error) {
    logger.warn("Instagram automation follower check failed", {ruleId, error});
    return "unverified";
  }
}

function instagramRuleContentMessage(rule: InstagramAutomationRule): Record<string, unknown> {
  return rule.buttons?.length ? {
    attachment: {
      type: "template",
      payload: {
        template_type: "generic",
        elements: [{
          title: buildInstagramTemplateText(rule.responseMessage),
          buttons: rule.buttons.map((button) => ({
            type: "web_url",
            url: button.url,
            title: button.label,
          })),
        }],
      },
    },
  } : {text: buildReplyText(rule)};
}

function instagramFollowerGateMessage(
  rule: InstagramAutomationRule,
  retry: boolean,
): Record<string, unknown> {
  return {
    text: retry
      ? rule.followerRetryMessage || defaultFollowerRetryMessage
      : rule.followerPromptMessage || defaultFollowerPromptMessage,
    quick_replies: [{
      content_type: "text",
      title: rule.followerCheckButtonLabel || defaultFollowerCheckButtonLabel,
      payload: followerGateQuickReplyPayload(rule.id),
    }],
  };
}

async function processInboundEvent(
  inboundEvent: InstagramInboundEvent,
): Promise<"sent" | "skipped"> {
  const requestedFollowerGateRuleId = inboundEvent.kind === "quick_reply"
    ? followerGateRuleId(inboundEvent.payload)
    : "";
  // Ordinary inbound DMs must never feed comment rules back into themselves.
  // The only message event handled here is our own typed follower-check quick
  // reply, which is routed by its opaque payload instead of message text.
  if (inboundEvent.kind !== "comment" && !requestedFollowerGateRuleId) {
    logger.info("Instagram automation skipped", {
      reason: "message_event_not_supported",
      kind: inboundEvent.kind,
    });
    return "skipped";
  }
  // Deliveries identify the account by its Instagram-scoped id, but connections
  // made before that id was stored only have the app-scoped one. Try the
  // delivery id first and fall back, so old connections keep working without a
  // reconnect and new ones match on the first query.
  let connections = await db.collection("instagramConnections")
    .where("instagramWebhookUserId", "==", inboundEvent.recipientId)
    .get();
  if (connections.empty) {
    connections = await db.collection("instagramConnections")
      .where("instagramUserId", "==", inboundEvent.recipientId)
      .get();
  }
  if (connections.empty) {
    // The recipient id is the account the automation is meant to run as, so
    // logging it is what distinguishes "Meta sent a sample payload" from "the
    // account we stored is not the one that received the comment".
    logger.info("Instagram automation skipped", {
      reason: "connection_not_found",
      recipientId: inboundEvent.recipientId,
      kind: inboundEvent.kind,
    });
    return "skipped";
  }

  const connectionIndex = latestConnectedInstagramConnectionIndex(
    connections.docs.map((document) => document.data()),
  );
  if (connectionIndex < 0) {
    logger.info("Instagram automation skipped", {reason: "connection_inactive"});
    return "skipped";
  }
  const connectionRef = connections.docs[connectionIndex].ref;
  let connection = connections.docs[connectionIndex].data() as InstagramConnection;
  if (connections.size > 1) {
    logger.warn("Instagram automation resolved duplicate connections", {
      instagramUserId: connection.instagramUserId,
      connectionCount: connections.size,
    });
  }
  const owner = await db.collection("users").doc(connection.uid).get();
  if (!ownsInstagramProfile(owner.data(), connection.profileId || "primary")) {
    logger.info("Instagram automation skipped", {reason: "profile_not_found"});
    return "skipped";
  }
  // Never process content authored by the connected business account. Meta
  // delivers our public comment replies back through the comments webhook;
  // allowing those events makes wildcard rules recursively send DMs/replies.
  const businessAccountIds = new Set([
    connection.instagramUserId,
    connection.instagramWebhookUserId,
    inboundEvent.recipientId,
  ].filter((value): value is string => typeof value === "string" && value.length > 0));
  if (businessAccountIds.has(inboundEvent.senderId)) {
    logger.info("Instagram automation skipped", {
      reason: "self_authored_event",
      kind: inboundEvent.kind,
    });
    return "skipped";
  }
  const {plan, entitlements} = await instagramEntitlementsForUid(connection.uid);
  if (inboundEvent.kind === "comment") {
    connection = await bindPendingNextPostRules(connectionRef, connection, inboundEvent);
  }
  const storedRules = normalizeStoredRules(connection.rules);
  const entitledRules = entitlements.maxInstagramRules === null
    ? storedRules
    : storedRules.slice(0, entitlements.maxInstagramRules);
  const rule = inboundEvent.kind === "comment"
    ? matchingRule(
      entitledRules,
      inboundEvent.text,
      inboundEvent.mediaId,
      inboundEvent.kind,
    )
    : entitledRules.find((candidate) =>
      candidate.id === requestedFollowerGateRuleId &&
      candidate.isActive &&
      candidate.requireFollower === true,
    );
  if (!rule) {
    logger.info("Instagram automation skipped", {
      reason: inboundEvent.kind === "comment" ? "no_matching_rule" : "follower_gate_rule_not_found",
      kind: inboundEvent.kind,
      mediaId: inboundEvent.mediaId || "",
    });
    return "skipped";
  }

  const logRef = db.collection("instagramAutomationDeliveries").doc(
    deliveryId(connection.instagramUserId, inboundEvent.sourceId, rule.id),
  );
  try {
    await logRef.create({
      uid: connection.uid,
      profileId: connection.profileId || "primary",
      instagramUserId: connection.instagramUserId,
      sourceId: inboundEvent.sourceId,
      sourceKind: inboundEvent.kind,
      ruleId: rule.id,
      status: "sending",
      createdAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + 90 * 24 * 60 * 60 * 1000),
    });
  } catch (error) {
    if (isAlreadyExistsError(error)) {
      logger.info("Instagram automation skipped", {reason: "duplicate_delivery", ruleId: rule.id});
      return "skipped";
    }
    throw error;
  }

  let token = "";
  try {
    token = decryptSecret(connection.accessToken, metaTokenEncryptionKey.value());
  } catch (error) {
    await logRef.update({
      status: "failed",
      failedAt: FieldValue.serverTimestamp(),
      error: error instanceof Error ? error.message.slice(0, 500) : "Token decryption failed",
    });
    throw error;
  }

  const followerStatus = rule.requireFollower
    ? await instagramFollowerStatus(inboundEvent.senderId, token, rule.id)
    : undefined;
  const deliveryVariant = !rule.requireFollower || followerStatus === "follower"
    ? "content"
    : inboundEvent.kind === "quick_reply" ? "follower_retry" : "follower_prompt";

  const reserved = await reserveInstagramDelivery(
    connection.uid,
    entitlements.maxInstagramDeliveriesPerMonth,
    connection.profileId || "primary",
  );
  if (!reserved) {
    await logRef.update({
      status: "skipped_quota",
      skippedAt: FieldValue.serverTimestamp(),
      monthlyLimit: entitlements.maxInstagramDeliveriesPerMonth,
    });
    logger.info("Instagram automation skipped", {
      reason: "monthly_quota",
      uid: connection.uid,
      plan,
    });
    return "skipped";
  }

  try {
    const recipient = inboundEvent.kind === "comment"
      ? {comment_id: inboundEvent.commentId}
      : {id: inboundEvent.senderId};
    const message = deliveryVariant === "content"
      ? instagramRuleContentMessage(rule)
      : instagramFollowerGateMessage(rule, deliveryVariant === "follower_retry");
    const result = await metaFetch(
      `https://graph.instagram.com/${instagramGraphVersion}/${encodeURIComponent(connection.instagramUserId)}/messages`,
      {
        method: "POST",
        headers: {Authorization: `Bearer ${token}`, "Content-Type": "application/json"},
        body: JSON.stringify({recipient, message}),
      },
    );
    let commentReplySent = false;
    if (inboundEvent.kind === "comment" && inboundEvent.commentId && rule.commentReplies?.length) {
      const replyIndex = Math.abs(
        createHash("sha256").update(inboundEvent.sourceId).digest().readInt32BE(0),
      ) % rule.commentReplies.length;
      try {
        await metaFetch(
          `https://graph.instagram.com/${instagramGraphVersion}/${encodeURIComponent(inboundEvent.commentId)}/replies`,
          {
            method: "POST",
            headers: {Authorization: `Bearer ${token}`, "Content-Type": "application/json"},
            body: JSON.stringify({message: rule.commentReplies[replyIndex]}),
          },
        );
        commentReplySent = true;
      } catch (replyError) {
        logger.warn("Instagram comment auto-reply failed after DM was sent", {
          commentId: inboundEvent.commentId,
          ruleId: rule.id,
          error: replyError,
        });
      }
    }
    await logRef.update({
      status: "sent",
      sentAt: FieldValue.serverTimestamp(),
      metaMessageId: stringField(result, "message_id"),
      commentReplySent,
      deliveryVariant,
      ...(followerStatus ? {followerStatus} : {}),
    });
    return "sent";
  } catch (error) {
    await logRef.update({
      status: "failed",
      failedAt: FieldValue.serverTimestamp(),
      error: error instanceof Error ? error.message.slice(0, 500) : "Unknown error",
    });
    throw error;
  }
}

async function bindPendingNextPostRules(
  connectionRef: DocumentReference,
  connection: InstagramConnection,
  inboundEvent: InstagramInboundEvent,
): Promise<InstagramConnection> {
  if (inboundEvent.kind !== "comment" || !inboundEvent.mediaId) return connection;
  const storedRules = normalizeStoredRules(connection.rules);
  if (!storedRules.some((rule) => rule.isActive && rule.targetMode === "next")) {
    return connection;
  }

  const token = decryptSecret(connection.accessToken, metaTokenEncryptionKey.value());
  const mediaUrl = new URL(
    `https://graph.instagram.com/${instagramGraphVersion}/${encodeURIComponent(connection.instagramUserId)}/media`,
  );
  mediaUrl.searchParams.set("fields", "id,timestamp,caption,media_url,thumbnail_url");
  mediaUrl.searchParams.set("limit", "100");
  const mediaResult = await metaFetch(mediaUrl.toString(), {
    headers: {Authorization: `Bearer ${token}`},
  });
  const media = (Array.isArray(mediaResult.data) ? mediaResult.data : [])
    .flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const value = item as Record<string, unknown>;
      const id = stringField(value, "id");
      if (!id) return [];
      const timestamp = Date.parse(stringField(value, "timestamp"));
      return [{
        id,
        timestamp: Number.isFinite(timestamp) ? timestamp : 0,
        caption: stringField(value, "caption"),
        thumbnailUrl: stringField(value, "thumbnail_url") || stringField(value, "media_url"),
      }];
    })
    .sort((a, b) => a.timestamp - b.timestamp);

  let resolvedRules = storedRules;
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(connectionRef);
    const currentRules = normalizeStoredRules(snapshot.data()?.rules);
    let changed = false;
    resolvedRules = currentRules.map((rule) => {
      if (!rule.isActive || rule.targetMode !== "next") return rule;
      const excluded = new Set(rule.excludedPostIds || []);
      const nextMedia = media.find((item) => !excluded.has(item.id));
      if (!nextMedia || nextMedia.id !== inboundEvent.mediaId) return rule;
      changed = true;
      return {
        ...rule,
        targetMode: "selected" as const,
        postIds: [nextMedia.id],
        excludedPostIds: [],
        postThumbnailUrl: nextMedia.thumbnailUrl,
        postCaption: nextMedia.caption,
      };
    });
    if (changed) {
      transaction.update(connectionRef, {
        rules: resolvedRules,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  });

  return {...connection, rules: resolvedRules};
}

export const checkBetaAccess = onCall(betaCallableOptions, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
  const uid = request.auth.uid;
  const [memberSnapshot, userSnapshot] = await Promise.all([
    db.collection("betaMembers").doc(uid).get(),
    db.collection("users").doc(uid).get(),
  ]);
  const member = memberSnapshot.data();
  const admin = isSiteAdmin(request.auth.token);
  const legacy = userSnapshot.exists;
  const allowed = admin || (memberSnapshot.exists ? member?.status === "active" : legacy);

  const shouldBackfillLifetimePremium = memberSnapshot.exists
    && member?.status === "active"
    && member?.source === "invite"
    && (userSnapshot.data()?.membershipGrant !== BETA_LIFETIME_PREMIUM_GRANT
      || userSnapshot.data()?.membershipPlan !== "premium");

  if (shouldBackfillLifetimePremium) {
    await db.collection("users").doc(uid).set(betaLifetimePremiumData(), {merge: true});
    await syncProfilePlanVisibility(uid, "premium");
  }

  if (legacy && !memberSnapshot.exists) {
    await db.collection("betaMembers").doc(uid).set({
      uid,
      email: request.auth.token.email || null,
      displayName: request.auth.token.name || null,
      photoURL: request.auth.token.picture || null,
      status: "active",
      source: "legacy",
      joinedAt: FieldValue.serverTimestamp(),
    }, {merge: true});
  }

  return {allowed, admin, legacy, status: member?.status || (allowed ? "active" : "pending")};
});

const EMAIL_SIGNUP_CODE_TTL_MS = 10 * 60 * 1000;
const EMAIL_SIGNUP_CODE_COOLDOWN_MS = 60 * 1000;
const EMAIL_SIGNUP_CODE_MAX_ATTEMPTS = 5;

const normalizeSignupEmail = (value: unknown) => String(value || "").trim().toLowerCase();
const signupCodeDocumentId = (email: string) => createHash("sha256").update(email).digest("hex");
const hashSignupCode = (salt: string, code: string) =>
  createHash("sha256").update(`${salt}:${code}`).digest("hex");

const assertSignupEmail = (email: string) => {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new HttpsError("invalid-argument", "이메일 주소 형식을 확인해주세요.");
  }
};

export const initializePublicSignup = onCall(betaCallableOptions, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
  const userRef = db.collection("users").doc(request.auth.uid);
  await db.runTransaction(async (transaction) => {
    const existing = await transaction.get(userRef);
    if (existing.exists) return;
    transaction.create(userRef, {
      membershipPlan: "basic",
      membershipPeriodEndsAt: null,
      accountCreatedAt: FieldValue.serverTimestamp(),
      membershipUpdatedAt: FieldValue.serverTimestamp(),
    });
  });
  return {initialized: true};
});

export const requestEmailSignupCode = onCall({
  ...betaCallableOptions,
  secrets: [resendApiKey],
}, async (request) => {
  const email = normalizeSignupEmail(request.data?.email);
  assertSignupEmail(email);

  try {
    const rateLimit = await enforcePublicRateLimit({
      scope: "email-signup-code",
      subject: cleanString(request.rawRequest.ip || "unknown", 96),
      maxRequests: 10,
      windowMs: 60 * 60 * 1000,
    });
    if (!rateLimit.allowed) {
      throw new HttpsError("resource-exhausted", "인증코드 요청이 너무 많습니다. 잠시 후 다시 시도해주세요.");
    }
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    logger.error("Email signup rate limit check failed", {error});
    throw new HttpsError("unavailable", "인증코드 요청을 확인하지 못했습니다. 잠시 후 다시 시도해주세요.");
  }

  try {
    const existingUser = await getAuth().getUserByEmail(email);
    if (existingUser.emailVerified) {
      throw new HttpsError("already-exists", "이미 가입된 이메일이에요. 로그인해주세요.");
    }
    throw new HttpsError("failed-precondition", "이전에 완료되지 않은 가입 계정이 있어요. 관리자에게 문의해주세요.");
  } catch (error: unknown) {
    const errorCode = typeof error === "object" && error && "code" in error
      ? String((error as {code?: unknown}).code || "")
      : "";
    if (error instanceof HttpsError) throw error;
    if (errorCode !== "auth/user-not-found") throw error;
  }

  const verificationCode = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const salt = randomBytes(16).toString("hex");
  const codeRef = db.collection("emailSignupCodes").doc(signupCodeDocumentId(email));
  const now = Date.now();
  await db.runTransaction(async (transaction) => {
    const current = await transaction.get(codeRef);
    const lastSentAt = current.data()?.lastSentAt as Timestamp | undefined;
    if (lastSentAt && now - lastSentAt.toMillis() < EMAIL_SIGNUP_CODE_COOLDOWN_MS) {
      throw new HttpsError("resource-exhausted", "인증코드는 1분 후 다시 요청할 수 있어요.");
    }
    transaction.set(codeRef, {
      email,
      salt,
      codeHash: hashSignupCode(salt, verificationCode),
      attempts: 0,
      status: "pending",
      createdAt: FieldValue.serverTimestamp(),
      lastSentAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromMillis(now + EMAIL_SIGNUP_CODE_TTL_MS),
    });
  });

  const resendResponse = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendApiKey.value()}`,
      "Content-Type": "application/json",
      "User-Agent": "linkzip-firebase-functions/1.0",
    },
    body: JSON.stringify({
      from: "Linkzip <no-reply@linkzip.kr>",
      to: [email],
      subject: "[Linkzip] 이메일 인증코드",
      text: `Linkzip 회원가입 인증코드는 ${verificationCode}입니다. 인증코드는 10분 동안 유효합니다. 본인이 요청하지 않았다면 이 메일을 무시해주세요.`,
      html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:32px;color:#171714"><h1 style="font-size:24px">Linkzip 이메일 인증</h1><p>회원가입 화면에 아래 인증코드를 입력해주세요.</p><div style="margin:28px 0;padding:22px;border:2px solid #171714;border-radius:16px;background:#f0ffd0;font-size:34px;font-weight:800;letter-spacing:8px;text-align:center">${verificationCode}</div><p style="color:#6b7280;font-size:14px">인증코드는 10분 동안 유효합니다. 본인이 요청하지 않았다면 이 메일을 무시해주세요.</p></div>`,
    }),
  });
  if (!resendResponse.ok) {
    const resendError = await resendResponse.text().catch(() => "");
    logger.error("Resend signup code delivery failed", {status: resendResponse.status, body: resendError});
    await codeRef.delete().catch(() => undefined);
    throw new HttpsError("internal", "인증코드를 보내지 못했어요. 잠시 후 다시 시도해주세요.");
  }

  return {sent: true, expiresInSeconds: EMAIL_SIGNUP_CODE_TTL_MS / 1000};
});

export const completeEmailSignup = onCall(betaCallableOptions, async (request) => {
  const email = normalizeSignupEmail(request.data?.email);
  const password = String(request.data?.password || "");
  const verificationCode = String(request.data?.verificationCode || "").trim();
  assertSignupEmail(email);
  if (password.length < 8 || password.length > 128) {
    throw new HttpsError("invalid-argument", "비밀번호는 8자 이상으로 만들어주세요.");
  }
  if (!/^\d{6}$/.test(verificationCode)) {
    throw new HttpsError("invalid-argument", "6자리 인증코드를 입력해주세요.");
  }

  const codeRef = db.collection("emailSignupCodes").doc(signupCodeDocumentId(email));
  const verificationResult = await db.runTransaction(async (transaction) => {
    const codeSnapshot = await transaction.get(codeRef);
    const pending = codeSnapshot.data();
    if (!codeSnapshot.exists || !pending) return {accepted: false, reason: "missing"};
    const expiresAt = pending.expiresAt as Timestamp | undefined;
    if (!expiresAt || expiresAt.toMillis() <= Date.now()) return {accepted: false, reason: "expired"};
    const attempts = typeof pending.attempts === "number" ? pending.attempts : 0;
    if (attempts >= EMAIL_SIGNUP_CODE_MAX_ATTEMPTS) return {accepted: false, reason: "attempts"};
    if (pending.status !== "pending") return {accepted: false, reason: "busy"};
    const expected = Buffer.from(String(pending.codeHash || ""), "hex");
    const actual = Buffer.from(hashSignupCode(String(pending.salt || ""), verificationCode), "hex");
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      transaction.update(codeRef, {attempts: FieldValue.increment(1)});
      return {accepted: false, reason: "code"};
    }
    transaction.update(codeRef, {status: "consuming", consumingAt: FieldValue.serverTimestamp()});
    return {accepted: true, reason: "ok"};
  });

  if (!verificationResult.accepted) {
    if (verificationResult.reason === "code") throw new HttpsError("permission-denied", "인증코드가 올바르지 않아요.");
    if (verificationResult.reason === "attempts") throw new HttpsError("resource-exhausted", "인증 시도 횟수를 초과했어요. 코드를 다시 받아주세요.");
    if (verificationResult.reason === "busy") throw new HttpsError("aborted", "가입 처리가 진행 중이에요. 잠시만 기다려주세요.");
    throw new HttpsError("deadline-exceeded", "인증코드가 만료됐어요. 코드를 다시 받아주세요.");
  }

  let createdUid = "";
  let accountInitialized = false;
  try {
    const userRecord = await getAuth().createUser({email, password, emailVerified: true});
    createdUid = userRecord.uid;
    await db.collection("users").doc(createdUid).set({
      membershipPlan: "basic",
      membershipPeriodEndsAt: null,
      accountCreatedAt: FieldValue.serverTimestamp(),
      membershipUpdatedAt: FieldValue.serverTimestamp(),
    }, {merge: true});
    accountInitialized = true;
    await codeRef.delete().catch((error) => {
      logger.warn("Unable to delete consumed email signup code", {email, error});
    });
    return {created: true};
  } catch (error: unknown) {
    if (createdUid && !accountInitialized) await getAuth().deleteUser(createdUid).catch(() => undefined);
    if (!accountInitialized) await codeRef.set({status: "pending"}, {merge: true}).catch(() => undefined);
    const errorCode = typeof error === "object" && error && "code" in error
      ? String((error as {code?: unknown}).code || "")
      : "";
    if (errorCode === "auth/email-already-exists") {
      throw new HttpsError("already-exists", "이미 가입된 이메일이에요. 로그인해주세요.");
    }
    throw error;
  }
});

export const validateBetaInvite = onCall(betaCallableOptions, async (request) => {
  const code = normalizeInviteCode(request.data?.code);
  if (!code || code.length > 40) {
    throw new HttpsError("invalid-argument", "초대코드를 확인해주세요.");
  }

  const inviteSnapshot = await db.collection("betaInviteCodes").doc(inviteCodeId(code)).get();
  const invite = inviteSnapshot.data();
  if (!inviteSnapshot.exists || invite?.status !== "active") {
    throw new HttpsError("permission-denied", "유효하지 않거나 사용 중지된 초대코드입니다.");
  }
  const expiresAt = invite.expiresAt as Timestamp | null | undefined;
  if (expiresAt && expiresAt.toMillis() <= Date.now()) {
    throw new HttpsError("permission-denied", "만료된 초대코드입니다.");
  }
  const maxUses = typeof invite.maxUses === "number" ? invite.maxUses : 1;
  const useCount = typeof invite.useCount === "number" ? invite.useCount : 0;
  if (useCount >= maxUses) {
    throw new HttpsError("resource-exhausted", "사용 가능한 인원을 모두 채운 초대코드입니다.");
  }

  return {valid: true};
});

export const redeemBetaInvite = onCall(betaCallableOptions, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
  const uid = request.auth.uid;
  const code = normalizeInviteCode(request.data?.code);
  if (!code || code.length > 40) {
    throw new HttpsError("invalid-argument", "초대코드를 확인해주세요.");
  }

  const memberRef = db.collection("betaMembers").doc(uid);
  const userRef = db.collection("users").doc(uid);
  const inviteRef = db.collection("betaInviteCodes").doc(inviteCodeId(code));
  const lifetimePremiumGranted = await db.runTransaction(async (transaction) => {
    const [memberSnapshot, inviteSnapshot] = await Promise.all([
      transaction.get(memberRef),
      transaction.get(inviteRef),
    ]);
    if (memberSnapshot.exists && memberSnapshot.data()?.status !== "active") {
      throw new HttpsError("permission-denied", "이용이 중지된 계정입니다. 관리자에게 문의해주세요.");
    }

    if (memberSnapshot.data()?.source === "invite") {
      transaction.set(userRef, betaLifetimePremiumData(), {merge: true});
      return true;
    }

    if (isSiteAdmin(request.auth!.token)) {
      transaction.set(memberRef, {
        uid,
        email: request.auth!.token.email || null,
        displayName: request.auth!.token.name || null,
        photoURL: request.auth!.token.picture || null,
        status: "active",
        source: "admin",
        joinedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      return false;
    }

    const invite = inviteSnapshot.data();
    if (!inviteSnapshot.exists || invite?.status !== "active") {
      throw new HttpsError("permission-denied", "유효하지 않거나 사용 중지된 초대코드입니다.");
    }
    const expiresAt = invite.expiresAt as Timestamp | null | undefined;
    if (expiresAt && expiresAt.toMillis() <= Date.now()) {
      throw new HttpsError("permission-denied", "만료된 초대코드입니다.");
    }
    const maxUses = typeof invite.maxUses === "number" ? invite.maxUses : 1;
    const useCount = typeof invite.useCount === "number" ? invite.useCount : 0;
    if (useCount >= maxUses) {
      throw new HttpsError("resource-exhausted", "사용 가능한 인원을 모두 채운 초대코드입니다.");
    }

    transaction.update(inviteRef, {
      useCount: FieldValue.increment(1),
      lastUsedAt: FieldValue.serverTimestamp(),
    });
    transaction.set(memberRef, {
      uid,
      email: request.auth!.token.email || null,
      displayName: request.auth!.token.name || null,
      photoURL: request.auth!.token.picture || null,
      inviteCodeId: inviteRef.id,
      inviteLabel: typeof invite.label === "string" ? invite.label : "",
      status: "active",
      source: "invite",
      joinedAt: FieldValue.serverTimestamp(),
    }, {merge: true});
    transaction.set(userRef, {
      ...betaLifetimePremiumData(),
      membershipPeriodStartedAt: FieldValue.serverTimestamp(),
    }, {merge: true});
    return true;
  });
  if (lifetimePremiumGranted) await syncProfilePlanVisibility(uid, "premium");
  return {allowed: true};
});

export const getSiteAdminDashboard = onCall(betaCallableOptions, async (request) => {
  requireSiteAdmin(request);
  const authAccounts = [];
  let nextPageToken: string | undefined;
  do {
    const page = await getAuth().listUsers(1000, nextPageToken);
    authAccounts.push(...page.users);
    nextPageToken = page.pageToken;
  } while (nextPageToken);

  const [inviteSnapshot, memberSnapshot] = await Promise.all([
    db.collection("betaInviteCodes").limit(200).get(),
    db.collection("betaMembers").limit(1000).get(),
  ]);
  const userSnapshots = authAccounts.length
    ? await db.getAll(...authAccounts.map((account) => db.collection("users").doc(account.uid)))
    : [];
  const userByUid = new Map(userSnapshots.filter((item) => item.exists).map((item) => [item.id, item.data() || {}]));
  const memberByUid = new Map(memberSnapshot.docs.map((item) => [item.id, item.data()]));
  const activitySnapshots = await Promise.allSettled([
    db.collection("publicProfiles").get(),
    db.collectionGroup("sales_orders").limit(5000).get(),
    db.collectionGroup("donations").limit(5000).get(),
    db.collection("guestbooks").limit(5000).get(),
    db.collectionGroup("anonymous_messages").limit(5000).get(),
    db.collectionGroup("collected_customer_data").limit(5000).get(),
    db.collection("tossPaymentOrders").where("kind", "==", "membership").limit(5000).get(),
  ]);
  const docsAt = (index: number) => activitySnapshots[index].status === "fulfilled"
    ? activitySnapshots[index].value.docs
    : [];
  const increment = (map: Map<string, number>, key: string | undefined) => {
    if (key) map.set(key, (map.get(key) || 0) + 1);
  };
  const salesByUid = new Map<string, number>();
  const donationsByUid = new Map<string, number>();
  const messagesByUid = new Map<string, number>();
  const guestbooksByUid = new Map<string, number>();
  const customerDataByUid = new Map<string, number>();
  const unreadMessagesByUid = new Map<string, number>();
  const paidSalesByUid = new Map<string, number>();
  const pendingSalesByUid = new Map<string, number>();
  const salesRevenueByUid = new Map<string, number>();
  const donationRevenueByUid = new Map<string, number>();
  const latestActivityByUid = new Map<string, string>();
  const profilesByUid = new Map<string, Array<Record<string, unknown>>>();
  const timestampText = (value: unknown) => value instanceof Timestamp
    ? value.toDate().toISOString()
    : typeof value === "string" ? value : null;
  const recordActivity = (uid: string | undefined, data: FirebaseFirestore.DocumentData) => {
    if (!uid) return;
    const candidate = timestampText(data.paidAt) || timestampText(data.createdAt) || timestampText(data.updatedAt);
    if (candidate && candidate > (latestActivityByUid.get(uid) || "")) latestActivityByUid.set(uid, candidate);
  };
  docsAt(0).forEach((item) => {
    const profile = item.data();
    const uid = typeof profile.ownerUid === "string" ? profile.ownerUid : undefined;
    if (!uid) return;
    const links = Array.isArray(profile.customLinks) ? profile.customLinks : [];
    const details = profilesByUid.get(uid) || [];
    details.push({
      id: item.id,
      username: typeof profile.username === "string" ? profile.username : "",
      name: typeof profile.profile?.name === "string" ? profile.profile.name : "",
      blockCount: links.length,
      visibleBlockCount: links.filter((link: Record<string, unknown>) => link?.isVisible !== false).length,
      updatedAt: timestampText(profile.updatedAt),
    });
    profilesByUid.set(uid, details);
  });
  docsAt(1).forEach((item) => {
    const uid = item.ref.parent.parent?.id;
    const order = item.data();
    increment(salesByUid, uid);
    if (order.status === "paid") {
      increment(paidSalesByUid, uid);
      if (uid) salesRevenueByUid.set(uid, (salesRevenueByUid.get(uid) || 0) + (Number(order.amount) || 0));
    } else if (order.status === "pending") increment(pendingSalesByUid, uid);
    recordActivity(uid, order);
  });
  docsAt(2).forEach((item) => {
    const uid = item.ref.parent.parent?.id;
    const donation = item.data();
    increment(donationsByUid, uid);
    if (uid) donationRevenueByUid.set(uid, (donationRevenueByUid.get(uid) || 0) + (Number(donation.amount) || 0));
    recordActivity(uid, donation);
  });
  docsAt(4).forEach((item) => {
    const uid = item.ref.parent.parent?.id;
    increment(messagesByUid, uid);
    if (item.data().isRead !== true) increment(unreadMessagesByUid, uid);
    recordActivity(uid, item.data());
  });
  docsAt(5).forEach((item) => {
    const uid = item.ref.parent.parent?.id;
    increment(customerDataByUid, uid);
    recordActivity(uid, item.data());
  });
  docsAt(3).forEach((item) => {
    const entry = item.data();
    const ownerUid = typeof entry.targetOwnerUid === "string" ? entry.targetOwnerUid : undefined;
    increment(guestbooksByUid, ownerUid);
    recordActivity(ownerUid, entry);
  });
  const membershipPaymentsByUid = new Map<string, {count: number; amount: number; lastPaidAt: string | null}>();
  docsAt(6).forEach((item) => {
    const payment = item.data();
    if (payment.status !== "PAID" || typeof payment.ownerUid !== "string") return;
    const current = membershipPaymentsByUid.get(payment.ownerUid) || {count: 0, amount: 0, lastPaidAt: null};
    const paidAt = timestampText(payment.paidAt) || timestampText(payment.approvedAt);
    membershipPaymentsByUid.set(payment.ownerUid, {
      count: current.count + 1,
      amount: current.amount + (Number(payment.amount) || 0),
      lastPaidAt: paidAt && paidAt > (current.lastPaidAt || "") ? paidAt : current.lastPaidAt,
    });
  });
  const members = authAccounts.map((account) => {
    const member = memberByUid.get(account.uid);
    const user = userByUid.get(account.uid);
    const workspaces = Array.isArray(user?.profileWorkspaces) ? user.profileWorkspaces : [];
    const profileCount = workspaces.length || (user?.profile || user?.username ? 1 : 0);
    const blockCount = workspaces.length
      ? workspaces.reduce((sum: number, workspace: Record<string, unknown>) => sum + (Array.isArray(workspace.customLinks) ? workspace.customLinks.length : 0), 0)
      : (Array.isArray(user?.customLinks) ? user.customLinks.length : 0);
    const publicProfiles = profilesByUid.get(account.uid) || [];
    const profileDetails = publicProfiles.length ? publicProfiles : workspaces.map((workspace: Record<string, unknown>) => {
      const profile = workspace.profile && typeof workspace.profile === "object" ? workspace.profile as Record<string, unknown> : {};
      const links = Array.isArray(workspace.customLinks) ? workspace.customLinks : [];
      return {
        id: typeof workspace.id === "string" ? workspace.id : "",
        username: typeof profile.username === "string" ? profile.username : "",
        name: typeof profile.name === "string" ? profile.name : "",
        blockCount: links.length,
        visibleBlockCount: links.filter((link: Record<string, unknown>) => link?.isVisible !== false).length,
        updatedAt: typeof workspace.updatedAt === "string" ? workspace.updatedAt : null,
      };
    });
    const membershipPayments = membershipPaymentsByUid.get(account.uid) || {count: 0, amount: 0, lastPaidAt: null};
    const sellerVerification = sellerVerificationResponse(user);
    return {
      uid: account.uid,
      email: account.email || "",
      displayName: account.displayName || "",
      photoURL: account.photoURL || "",
      disabled: account.disabled,
      status: member?.status || (user ? "active" : "pending"),
      betaStatus: member?.status || (user ? "legacy" : "pending"),
      source: member?.source || (user ? "legacy" : "auth"),
      inviteLabel: member?.inviteLabel || "",
      joinedAt: serializeTimestamp(member?.joinedAt) || account.metadata.creationTime || null,
      lastSignInAt: account.metadata.lastSignInTime || null,
      profileCount,
      blockCount,
      membershipPlan: typeof user?.membershipPlan === "string" ? user.membershipPlan : "basic",
      membershipBillingCycle: typeof user?.membershipBillingCycle === "string" ? user.membershipBillingCycle : "",
      membershipPeriodStartedAt: timestampText(user?.membershipPeriodStartedAt),
      membershipPeriodEndsAt: timestampText(user?.membershipPeriodEndsAt),
      membershipSubscriptionStatus: typeof user?.membershipSubscriptionStatus === "string" ? user.membershipSubscriptionStatus : "",
      membershipNextBillingAt: timestampText(user?.membershipNextBillingAt),
      membershipGrant: typeof user?.membershipGrant === "string" ? user.membershipGrant : null,
      membershipPaymentProvider: typeof user?.membershipPaymentProvider === "string" ? user.membershipPaymentProvider : "",
      membershipPaymentCount: membershipPayments.count,
      membershipPaidAmount: membershipPayments.amount,
      membershipLastPaidAt: membershipPayments.lastPaidAt,
      username: typeof user?.username === "string" ? user.username : "",
      updatedAt: typeof user?.updatedAt === "string" ? user.updatedAt : null,
      emailVerified: account.emailVerified,
      providers: account.providerData.map((provider) => provider.providerId),
      profiles: profileDetails,
      salesOrders: salesByUid.get(account.uid) || 0,
      paidSalesOrders: paidSalesByUid.get(account.uid) || 0,
      pendingSalesOrders: pendingSalesByUid.get(account.uid) || 0,
      salesRevenue: salesRevenueByUid.get(account.uid) || 0,
      donations: donationsByUid.get(account.uid) || 0,
      donationRevenue: donationRevenueByUid.get(account.uid) || 0,
      guestbookEntries: guestbooksByUid.get(account.uid) || 0,
      anonymousMessages: messagesByUid.get(account.uid) || 0,
      unreadAnonymousMessages: unreadMessagesByUid.get(account.uid) || 0,
      collectedCustomers: customerDataByUid.get(account.uid) || 0,
      latestActivityAt: latestActivityByUid.get(account.uid) || null,
      sellerVerificationStatus: sellerVerification.status,
      sellerType: sellerVerification.sellerType,
      sellerBusinessRegistrationNumber: sellerVerification.businessRegistrationNumber,
      sellerBusinessName: sellerVerification.businessName,
      sellerRepresentativeName: sellerVerification.representativeName,
      sellerBusinessAddress: sellerVerification.businessAddress,
      sellerContactPhone: sellerVerification.contactPhone,
      sellerContactEmail: sellerVerification.contactEmail,
      sellerMailOrderRegistrationNumber: sellerVerification.mailOrderRegistrationNumber,
      sellerMailOrderExemptionReason: sellerVerification.mailOrderExemptionReason,
      sellerBankName: sellerVerification.bankName,
      sellerAccountHolder: sellerVerification.accountHolder,
      sellerAccountNumber: sellerVerification.accountNumber,
      sellerShippingPolicy: sellerVerification.shippingPolicy,
      sellerSubmittedAt: sellerVerification.submittedAt,
      sellerReviewedAt: sellerVerification.reviewedAt,
      sellerRejectionReason: sellerVerification.rejectionReason,
    };
  });
  const invites = inviteSnapshot.docs.map((item) => {
    const invite = item.data();
    return {
      id: item.id,
      code: invite.code || "",
      label: invite.label || "",
      status: invite.status || "disabled",
      maxUses: invite.maxUses || 1,
      useCount: invite.useCount || 0,
      expiresAt: serializeTimestamp(invite.expiresAt),
      createdAt: serializeTimestamp(invite.createdAt),
      lastUsedAt: serializeTimestamp(invite.lastUsedAt),
    };
  }).sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));

  const countAt = (index: number) => docsAt(index).length;
  const planBreakdown = members.reduce((result, member) => {
    const plan = member.membershipPlan === "premium" || member.membershipPlan === "standard" ? member.membershipPlan : "basic";
    result[plan] += 1;
    return result;
  }, {basic: 0, standard: 0, premium: 0});

  return {
    members,
    invites,
    metrics: {
      totalProfiles: countAt(0),
      totalBlocks: members.reduce((sum, member) => sum + member.blockCount, 0),
      salesOrders: countAt(1),
      donations: countAt(2),
      guestbookEntries: countAt(3),
      anonymousMessages: countAt(4),
      collectedCustomers: countAt(5),
      grossSalesAmount: Array.from(salesRevenueByUid.values()).reduce((sum, amount) => sum + amount, 0),
      grossDonationAmount: Array.from(donationRevenueByUid.values()).reduce((sum, amount) => sum + amount, 0),
      paidMemberships: Array.from(membershipPaymentsByUid.values()).reduce((sum, payment) => sum + payment.count, 0),
      membershipRevenue: Array.from(membershipPaymentsByUid.values()).reduce((sum, payment) => sum + payment.amount, 0),
      planBreakdown,
    },
  };
});

export const getSiteAdminDiagnostics = onCall(betaCallableOptions, async (request) => {
  requireSiteAdmin(request);
  const [clientErrors, cspViolations] = await Promise.all([
    db.collection("clientErrorReports").orderBy("lastSeenAt", "desc").limit(50).get(),
    db.collection("cspViolationReports").orderBy("lastSeenAt", "desc").limit(50).get(),
  ]);
  return {
    clientErrors: clientErrors.docs.flatMap((item) => {
      const data = item.data();
      if (isNonActionableInjectedBridgeError(data.message, data.stack)) return [];
      return [toAdminClientErrorDiagnostic(
        item.id,
        data,
        serializeTimestamp(data.lastSeenAt),
      )];
    }),
    cspViolations: cspViolations.docs.map((item) => toAdminCspDiagnostic(
      item.id,
      item.data(),
      serializeTimestamp(item.data().lastSeenAt),
    )),
  };
});

export const createBetaInviteCode = onCall(betaCallableOptions, async (request) => {
  requireSiteAdmin(request);
  const label = cleanString(request.data?.label, 80);
  const maxUses = Math.max(1, Math.min(1000, Math.trunc(Number(request.data?.maxUses) || 1)));
  const expiresAtText = cleanString(request.data?.expiresAt, 64);
  const expiresAtDate = expiresAtText ? new Date(expiresAtText) : null;
  if (expiresAtDate && Number.isNaN(expiresAtDate.getTime())) {
    throw new HttpsError("invalid-argument", "만료일 형식이 올바르지 않습니다.");
  }
  const code = generateInviteCode();
  const ref = db.collection("betaInviteCodes").doc(inviteCodeId(code));
  await ref.set({
    code,
    label: label || "비공개 베타 초대",
    status: "active",
    maxUses,
    useCount: 0,
    expiresAt: expiresAtDate ? Timestamp.fromDate(expiresAtDate) : null,
    createdAt: FieldValue.serverTimestamp(),
    createdBy: request.auth!.uid,
  });
  return {id: ref.id, code};
});

export const setBetaInviteStatus = onCall(betaCallableOptions, async (request) => {
  requireSiteAdmin(request);
  const id = cleanString(request.data?.id, 128);
  const status = request.data?.status === "active" ? "active" : "disabled";
  if (!/^[a-f0-9]{64}$/.test(id)) throw new HttpsError("invalid-argument", "초대코드 ID가 올바르지 않습니다.");
  await db.collection("betaInviteCodes").doc(id).update({status, updatedAt: FieldValue.serverTimestamp()});
  return {updated: true};
});

export const setBetaMemberStatus = onCall(betaCallableOptions, async (request) => {
  requireSiteAdmin(request);
  const uid = cleanString(request.data?.uid, 128);
  const status = request.data?.status === "active" ? "active" : "disabled";
  if (!uid) throw new HttpsError("invalid-argument", "회원 정보가 올바르지 않습니다.");
  if (uid === request.auth!.uid && status === "disabled") {
    throw new HttpsError("failed-precondition", "현재 관리자 계정은 중지할 수 없습니다.");
  }
  await Promise.all([
    getAuth().updateUser(uid, {disabled: status === "disabled"}),
    db.collection("betaMembers").doc(uid).set({status, updatedAt: FieldValue.serverTimestamp()}, {merge: true}),
  ]);
  return {updated: true};
});

export const setOwnAdminMembershipPlan = onCall(betaCallableOptions, async (request) => {
  requireSiteAdmin(request);
  const requestedPlan = request.data?.planId;
  if (requestedPlan !== "basic" && requestedPlan !== "standard" && requestedPlan !== "premium") {
    throw new HttpsError("invalid-argument", "플랜 정보가 올바르지 않습니다.");
  }
  const uid = request.auth!.uid;
  const now = Timestamp.now();
  const periodEndsAt = requestedPlan === "basic"
    ? null
    : Timestamp.fromDate(new Date("2099-12-31T23:59:59.000Z"));
  await db.collection("users").doc(uid).set({
    membershipPlan: requestedPlan,
    membershipBillingCycle: requestedPlan === "basic" ? null : "admin",
    membershipPeriodStartedAt: requestedPlan === "basic" ? null : now,
    membershipPeriodEndsAt: periodEndsAt,
    membershipPaymentProvider: requestedPlan === "basic" ? null : "admin_override",
    membershipUpdatedAt: FieldValue.serverTimestamp(),
  }, {merge: true});
  await syncProfilePlanVisibility(uid, requestedPlan);
  return {
    planId: requestedPlan,
    periodEndsAt: periodEndsAt?.toDate().toISOString() || null,
  };
});

export const startMembershipTrial = onCall(betaCallableOptions, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
  const uid = request.auth.uid;
  const userRef = db.collection("users").doc(uid);
  const subscriptionRef = db.collection("membershipSubscriptions").doc(uid);
  const now = new Date();
  const periodEndsAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  await db.runTransaction(async (transaction) => {
    const [userSnapshot, subscriptionSnapshot] = await Promise.all([
      transaction.get(userRef),
      transaction.get(subscriptionRef),
    ]);
    const userData = userSnapshot.data();
    const subscriptionData = subscriptionSnapshot.data();
    if (!userSnapshot.exists) throw new HttpsError("failed-precondition", "회원 정보를 확인할 수 없습니다.");
    if (userData?.membershipTrialStartedAt || userData?.membershipTrialUsedAt) {
      throw new HttpsError("already-exists", "7일 무료 체험은 계정당 한 번만 이용할 수 있습니다.");
    }
    if (isBetaLifetimePremium(userData)
      || ["active", "cancel_at_period_end", "past_due"].includes(subscriptionData?.status)) {
      throw new HttpsError("failed-precondition", "이미 유료 또는 평생 이용 혜택이 적용된 계정입니다.");
    }
    transaction.set(userRef, {
      membershipPlan: "premium",
      membershipSubscriptionStatus: "trialing",
      membershipBillingCycle: "trial",
      membershipPeriodStartedAt: Timestamp.fromDate(now),
      membershipPeriodEndsAt: Timestamp.fromDate(periodEndsAt),
      membershipTrialStartedAt: Timestamp.fromDate(now),
      membershipTrialEndsAt: Timestamp.fromDate(periodEndsAt),
      membershipPaymentProvider: "trial",
      membershipUpdatedAt: FieldValue.serverTimestamp(),
    }, {merge: true});
    transaction.set(subscriptionRef, {
      ownerUid: uid,
      planId: "premium",
      planName: paidMembershipPlans.premium.name,
      amount: 0,
      billingCycle: "trial",
      status: "trialing",
      cancelAtPeriodEnd: false,
      periodStartedAt: Timestamp.fromDate(now),
      periodEndsAt: Timestamp.fromDate(periodEndsAt),
      nextBillingAt: null,
      updatedAt: FieldValue.serverTimestamp(),
    }, {merge: true});
  });
  await syncProfilePlanVisibility(uid, "premium");
  return {planId: "premium", periodEndsAt: periodEndsAt.toISOString()};
});

export const expireMembershipTrials = onSchedule(
  {
    schedule: "every 60 minutes",
    timeZone: "Asia/Seoul",
    region: "asia-northeast3",
    memory: "256MiB",
    timeoutSeconds: 300,
  },
  async () => {
    const expiredTrials = await db.collection("users")
      .where("membershipTrialEndsAt", "<=", Timestamp.now())
      .limit(200)
      .get();
    for (const trial of expiredTrials.docs) {
      if (trial.data().membershipSubscriptionStatus !== "trialing") continue;
      await trial.ref.set({
        membershipPlan: "basic",
        membershipSubscriptionStatus: "expired",
        membershipTrialUsedAt: FieldValue.serverTimestamp(),
        membershipExpiredAt: FieldValue.serverTimestamp(),
        membershipUpdatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      await db.collection("membershipSubscriptions").doc(trial.id).set({
        status: "expired",
        cancelAtPeriodEnd: false,
        nextBillingAt: null,
        updatedAt: FieldValue.serverTimestamp(),
      }, {merge: true});
      await syncProfilePlanVisibility(trial.id, "basic");
    }
  },
);

function normalizeKakaoReturnTo(value: string): string {
  const fallback = "https://linkzip.kr/auth/kakao/complete";
  if (!value) return fallback;
  try {
    const url = new URL(value);
    if (!kakaoAllowedReturnOrigins.has(url.origin) || url.pathname !== "/auth/kakao/complete") {
      return fallback;
    }
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return fallback;
  }
}

function normalizeNaverReturnTo(value: string): string {
  const fallback = "https://linkzip.kr/auth/naver/complete";
  if (!value) return fallback;
  try {
    const url = new URL(value);
    if (!kakaoAllowedReturnOrigins.has(url.origin) || url.pathname !== "/auth/naver/complete") {
      return fallback;
    }
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return fallback;
  }
}

function readCookie(cookieHeader: string, name: string): string {
  for (const part of cookieHeader.split(";")) {
    const [rawName, ...rawValue] = part.trim().split("=");
    if (rawName !== name) continue;
    try {
      return decodeURIComponent(rawValue.join("="));
    } catch {
      return "";
    }
  }
  return "";
}

function timingSafeStringEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function redirectToKakaoResult(
  response: {redirect: (status: number, url: string) => void},
  returnTo: string,
  payload: Record<string, string>,
): void {
  const url = new URL(normalizeKakaoReturnTo(returnTo));
  url.hash = new URLSearchParams(payload).toString();
  response.redirect(303, url.toString());
}

function redirectToNaverResult(
  response: {redirect: (status: number, url: string) => void},
  returnTo: string,
  payload: Record<string, string>,
): void {
  const url = new URL(normalizeNaverReturnTo(returnTo));
  url.hash = new URLSearchParams(payload).toString();
  response.redirect(303, url.toString());
}

function kakaoPhotoUrl(profile: KakaoProfileResponse): string | undefined {
  const candidate = profile.kakao_account?.profile?.profile_image_url || profile.properties?.profile_image;
  if (!candidate) return undefined;
  try {
    const url = new URL(candidate);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function isAuthError(error: unknown, code: string): boolean {
  return Boolean(error && typeof error === "object" && (error as {code?: unknown}).code === code);
}

async function resolveKakaoFirebaseUid(profile: KakaoProfileResponse): Promise<string> {
  const kakaoId = String(profile.id);
  const account = profile.kakao_account;
  const email = account?.is_email_valid === true && account.is_email_verified === true
    ? account.email?.trim().toLowerCase()
    : undefined;
  const displayName = account?.profile?.nickname?.trim() || profile.properties?.nickname?.trim() || "카카오 사용자";
  const photoURL = kakaoPhotoUrl(profile);
  const identityRef = db.collection("oauthIdentities").doc(`kakao-${kakaoId}`);
  const identity = await identityRef.get();
  const mappedUid = typeof identity.data()?.uid === "string" ? identity.data()!.uid as string : "";

  if (mappedUid) {
    try {
      const existing = await getAuth().getUser(mappedUid);
      const updates: {displayName?: string; photoURL?: string; email?: string} = {};
      if (!existing.displayName && displayName) updates.displayName = displayName;
      if (!existing.photoURL && photoURL) updates.photoURL = photoURL;
      if (!existing.email && email) updates.email = email;
      if (Object.keys(updates).length > 0) await getAuth().updateUser(mappedUid, updates);
      await identityRef.set({lastLoginAt: FieldValue.serverTimestamp()}, {merge: true});
      return mappedUid;
    } catch (error) {
      if (!isAuthError(error, "auth/user-not-found")) throw error;
    }
  }

  let firebaseUser;
  if (email) {
    try {
      firebaseUser = await getAuth().getUserByEmail(email);
    } catch (error) {
      if (!isAuthError(error, "auth/user-not-found")) throw error;
    }
  }

  if (!firebaseUser) {
    const uid = `kakao:${kakaoId}`;
    try {
      firebaseUser = await getAuth().createUser({uid, email, displayName, photoURL});
    } catch (error) {
      if (isAuthError(error, "auth/uid-already-exists")) {
        firebaseUser = await getAuth().getUser(uid);
      } else if (email && isAuthError(error, "auth/email-already-exists")) {
        firebaseUser = await getAuth().getUserByEmail(email);
      } else {
        throw error;
      }
    }
  }

  await identityRef.set({
    provider: "kakao",
    providerUserId: kakaoId,
    uid: firebaseUser.uid,
    email: email || null,
    createdAt: identity.exists ? identity.data()?.createdAt || FieldValue.serverTimestamp() : FieldValue.serverTimestamp(),
    lastLoginAt: FieldValue.serverTimestamp(),
  }, {merge: true});
  return firebaseUser.uid;
}

async function resolveNaverFirebaseUid(profile: NaverProfileResponse): Promise<string> {
  const account = profile.response;
  const naverId = account?.id?.trim();
  if (!naverId) throw new Error("Naver profile did not contain an id");

  const displayName = getNaverDisplayName(profile);
  const photoURL = safeHttpUrl(account?.profile_image);
  const email = account?.email?.trim().toLowerCase() || null;
  const uid = `naver:${naverId}`;
  const identityRef = db.collection("oauthIdentities").doc(`naver-${naverId}`);

  let firebaseUser;
  try {
    firebaseUser = await getAuth().getUser(uid);
    const updates: {displayName?: string; photoURL?: string} = {};
    if (displayName && firebaseUser.displayName !== displayName) updates.displayName = displayName;
    if (photoURL && firebaseUser.photoURL !== photoURL) updates.photoURL = photoURL;
    if (Object.keys(updates).length > 0) firebaseUser = await getAuth().updateUser(uid, updates);
  } catch (error) {
    if (!isAuthError(error, "auth/user-not-found")) throw error;
    firebaseUser = await getAuth().createUser({uid, displayName, photoURL});
  }

  const existingIdentity = await identityRef.get();
  await identityRef.set({
    provider: "naver",
    providerUserId: naverId,
    uid: firebaseUser.uid,
    email,
    createdAt: existingIdentity.exists
      ? existingIdentity.data()?.createdAt || FieldValue.serverTimestamp()
      : FieldValue.serverTimestamp(),
    lastLoginAt: FieldValue.serverTimestamp(),
  }, {merge: true});
  return firebaseUser.uid;
}

function getNaverDisplayName(profile: NaverProfileResponse): string {
  const account = profile.response;
  const emailId = account?.email?.trim().split("@")[0]?.trim();
  return account?.nickname?.trim()
    || account?.name?.trim()
    || emailId
    || "네이버 사용자";
}

function safeHttpUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

async function exchangeAuthorizationCode(
  code: string,
  redirectUri: string,
): Promise<{accessToken: string; userId: string; permissions: string[]}> {
  const body = new FormData();
  body.set("client_id", metaInstagramAppId.value());
  body.set("client_secret", metaInstagramAppSecret.value());
  body.set("grant_type", "authorization_code");
  body.set("redirect_uri", redirectUri);
  body.set("code", code);
  const result = await metaFetch("https://api.instagram.com/oauth/access_token", {
    method: "POST",
    body,
  });
  const nested = Array.isArray(result.data) && result.data[0] && typeof result.data[0] === "object"
    ? result.data[0] as Record<string, unknown>
    : result;
  const accessToken = stringField(nested, "access_token");
  const userId = String(nested.user_id ?? nested.id ?? "");
  if (!accessToken || !userId) throw new Error("Instagram did not return an access token");
  // The scopes we asked for are not necessarily the ones granted -- the consent
  // screen lets people drop individual permissions and still finish. This list
  // is what Instagram actually approved, and it is the only trustworthy source
  // for that; storing the requested constant instead made the connection status
  // report a clean bill of health it had never checked.
  // Instagram has shipped this field as both a comma-separated string and a
  // list, so accept either rather than silently reading it as empty.
  const rawPermissions = nested.permissions;
  const permissions = (Array.isArray(rawPermissions)
    ? rawPermissions.map((permission) => String(permission))
    : String(rawPermissions ?? "").split(","))
    .map((permission) => permission.trim())
    .filter(Boolean);
  // Only the key names, never the values -- the same object carries the token.
  logger.info("Instagram token exchange fields", {keys: Object.keys(nested)});
  return {accessToken, userId, permissions};
}

async function exchangeLongLivedToken(
  accessToken: string,
): Promise<{accessToken: string; expiresIn: number}> {
  const url = new URL("https://graph.instagram.com/access_token");
  url.searchParams.set("grant_type", "ig_exchange_token");
  url.searchParams.set("client_secret", metaInstagramAppSecret.value());
  url.searchParams.set("access_token", accessToken);
  let result: Record<string, unknown>;
  try {
    // Meta historically documented this exchange as GET, but Instagram Login
    // now rejects GET for some professional accounts while accepting the same
    // parameters as an application/x-www-form-urlencoded POST. Keep the
    // documented path first and fall back only for that explicit method error.
    result = await metaFetch(url.toString());
  } catch (error) {
    const message = error instanceof Error ? error.message.toLowerCase() : "";
    if (!message.includes("unsupported request") || !message.includes("method type: get")) throw error;
    const body = new URLSearchParams();
    body.set("grant_type", "ig_exchange_token");
    body.set("client_secret", metaInstagramAppSecret.value());
    body.set("access_token", accessToken);
    result = await metaFetch("https://graph.instagram.com/access_token", {
      method: "POST",
      headers: {"Content-Type": "application/x-www-form-urlencoded"},
      body,
    });
  }
  const longToken = stringField(result, "access_token");
  if (!longToken) throw new Error("Instagram long-lived token exchange failed");
  return {
    accessToken: longToken,
    expiresIn: typeof result.expires_in === "number" ? result.expires_in : 0,
  };
}

/**
 * Returns `webhookUserId` alongside the display fields because Instagram hands
 * out two different ids for the same account: the app-scoped id the token
 * exchange returns (used for Graph calls) and the Instagram-scoped id that
 * webhook deliveries carry in `entry.id`. Storing only the first meant every
 * real comment and message looked like it belonged to an unknown account.
 */
async function fetchInstagramProfile(
  fallbackUserId: string,
  accessToken: string,
): Promise<{
  instagramUserId: string;
  webhookUserId: string;
  username: string;
  name: string;
  profilePictureUrl: string;
}> {
  // Use the token-bound alias instead of trusting the id returned by the code
  // exchange as a directly addressable Graph object. Some valid professional
  // accounts receive an exchange id that Meta rejects on `/{id}`, while the
  // same token succeeds through `/me`.
  const url = new URL(`https://graph.instagram.com/${instagramGraphVersion}/me`);
  url.searchParams.set("fields", "id,user_id,username,name,profile_picture_url");
  const result = await metaFetch(url.toString(), {
    headers: {Authorization: `Bearer ${accessToken}`},
  });
  return {
    instagramUserId: stringField(result, "id") || fallbackUserId,
    webhookUserId: stringField(result, "user_id"),
    username: stringField(result, "username"),
    name: stringField(result, "name"),
    profilePictureUrl: stringField(result, "profile_picture_url"),
  };
}

async function subscribeInstagramWebhooks(accessToken: string): Promise<void> {
  const url = new URL(`https://graph.instagram.com/${instagramGraphVersion}/me/subscribed_apps`);
  url.searchParams.set(
    "subscribed_fields",
    "messages,messaging_postbacks,messaging_seen,comments,live_comments",
  );
  await metaFetch(url.toString(), {
    method: "POST",
    headers: {Authorization: `Bearer ${accessToken}`},
  });
}

async function metaFetch(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    ...init,
    signal: init?.signal ?? AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? JSON.parse(text) as Record<string, unknown> : {};
  } catch {
    data = {raw: text};
  }
  if (!response.ok) {
    const metaError = data.error && typeof data.error === "object"
      ? data.error as Record<string, unknown>
      : undefined;
    const message = typeof metaError?.message === "string"
      ? metaError.message
      : typeof data.error_message === "string"
        ? data.error_message
      : `Meta API request failed (${response.status})`;
    throw new Error(message);
  }
  return data;
}

function normalizeStoredRules(value: unknown): InstagramAutomationRule[] {
  try {
    return normalizeAutomationRules(value ?? []);
  } catch (error) {
    logger.warn("Ignored invalid stored Instagram automation rules", error);
    return [];
  }
}

function singleQueryString(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return "";
}

async function storedInstagramReturnOrigin(state: string): Promise<string> {
  if (!state) return INSTAGRAM_PRODUCTION_ORIGIN;
  try {
    const snapshot = await db
      .collection("metaInstagramOAuthStates")
      .doc(hashOAuthState(state))
      .get();
    return instagramReturnOrigin(snapshot.data()?.returnOrigin);
  } catch (error) {
    logger.warn("Could not resolve Instagram OAuth return origin", error);
    return INSTAGRAM_PRODUCTION_ORIGIN;
  }
}

function redirectToInstagramResult(
  response: {redirect: (status: number, url: string) => void},
  status: "connected" | "error",
  reason?: string,
  origin: string = INSTAGRAM_PRODUCTION_ORIGIN,
  profileId?: string,
): void {
  const url = new URL(`${origin}/admin/marketing`);
  url.searchParams.set("instagram", status);
  if (profileId) url.searchParams.set("profileId", profileId);
  if (reason) url.searchParams.set("reason", reason);
  response.redirect(303, url.toString());
}

function stringField(value: Record<string, unknown>, key: string): string {
  return typeof value[key] === "string" ? value[key] : "";
}

function isAlreadyExistsError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as {code?: unknown}).code;
  return code === 6 || code === "already-exists";
}
