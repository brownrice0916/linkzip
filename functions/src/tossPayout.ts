import {createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID, timingSafeEqual} from "node:crypto";

export const TOSS_PAYOUT_API_ORIGIN = "https://api.tosspayments.com";
export const PAYOUT_HOLD_DAYS = 7;

export type TossSellerStatus = "APPROVAL_REQUIRED" | "PARTIALLY_APPROVED" | "KYC_REQUIRED" | "APPROVED";
export type TossPayoutStatus = "REQUESTED" | "IN_PROGRESS" | "COMPLETED" | "FAILED" | "CANCELED" | "DELETED" | "REJECTED";

export const sellerCanReceivePayout = (status: unknown) =>
  status === "PARTIALLY_APPROVED" || status === "APPROVED";

export const payoutHoldUntil = (paidAtMs: number, holdDays = PAYOUT_HOLD_DAYS) =>
  paidAtMs + holdDays * 24 * 60 * 60 * 1000;

export const payoutAmountAfterRefund = (sellerNetAmount: number, grossAmount: number, refundedAmount: number) => {
  if (![sellerNetAmount, grossAmount, refundedAmount].every(Number.isSafeInteger)
    || sellerNetAmount < 0 || grossAmount < 1 || refundedAmount < 0 || refundedAmount > grossAmount) {
    throw new Error("INVALID_PAYOUT_AMOUNTS");
  }
  if (refundedAmount === 0) return sellerNetAmount;
  if (refundedAmount === grossAmount) return 0;
  return Math.floor(sellerNetAmount * (grossAmount - refundedAmount) / grossAmount);
};

const base64url = (value: Buffer | string) => Buffer.from(value).toString("base64url");
const securityKey = (hexKey: string) => {
  if (!/^[0-9a-f]{64}$/i.test(hexKey)) throw new Error("INVALID_PAYOUT_SECURITY_KEY");
  return Buffer.from(hexKey, "hex");
};

export const encryptTossPayoutBody = (
  body: unknown,
  hexKey: string,
  now = new Date(),
  nonce: string = randomUUID(),
) => {
  const protectedHeader = base64url(JSON.stringify({
    alg: "dir",
    enc: "A256GCM",
    iat: now.toISOString(),
    nonce,
  }));
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", securityKey(hexKey), iv);
  cipher.setAAD(Buffer.from(protectedHeader));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(body), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${protectedHeader}..${base64url(iv)}.${base64url(ciphertext)}.${base64url(tag)}`;
};

export const decryptTossPayoutBody = <T = unknown>(compactJwe: string, hexKey: string): T => {
  const [protectedHeader, encryptedKey, iv, ciphertext, tag] = compactJwe.split(".");
  if (!protectedHeader || encryptedKey !== "" || !iv || !ciphertext || !tag) throw new Error("INVALID_PAYOUT_JWE");
  const header = JSON.parse(Buffer.from(protectedHeader, "base64url").toString("utf8")) as {alg?: string; enc?: string};
  if (header.alg !== "dir" || header.enc !== "A256GCM") throw new Error("INVALID_PAYOUT_JWE_HEADER");
  const decipher = createDecipheriv("aes-256-gcm", securityKey(hexKey), Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(protectedHeader));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64url")),
    decipher.final(),
  ]).toString("utf8");
  return JSON.parse(plaintext) as T;
};

export const verifyTossPayoutWebhook = ({
  rawBody,
  transmissionTime,
  signature,
  hexKey,
}: {
  rawBody: Buffer;
  transmissionTime: string;
  signature: string;
  hexKey: string;
}) => {
  if (!transmissionTime || !signature.startsWith("v1:")) return false;
  const expected = createHmac("sha256", securityKey(hexKey))
    .update(Buffer.concat([rawBody, Buffer.from(`:${transmissionTime}`)]))
    .digest();
  return signature.split(",").some((candidate) => {
    try {
      const value = candidate.trim();
      if (!value.startsWith("v1:")) return false;
      const decoded = Buffer.from(value.slice(3), "base64");
      return decoded.length === expected.length && timingSafeEqual(decoded, expected);
    } catch {
      return false;
    }
  });
};

export const refSellerIdFor = (uid: string) => {
  const digest = createHmac("sha256", "linkzip-payout-seller-v1").update(uid).digest("hex").slice(0, 14);
  return `lz${digest}`;
};

export const refPayoutIdFor = (orderNumber: string) => `LZP-${orderNumber.replace(/[^A-Za-z0-9]/g, "").slice(-32)}`;

export const basicAuthorization = (secretKey: string) =>
  `Basic ${Buffer.from(`${secretKey}:`, "utf8").toString("base64")}`;
