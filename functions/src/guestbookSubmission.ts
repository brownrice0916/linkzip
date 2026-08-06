import {createHash} from "node:crypto";

export const hashGuestbookPassword = (documentId: string, password: string): string =>
  createHash("sha256").update(`${documentId}:${password}`).digest("hex");

export const normalizeGuestbookText = (value: unknown, maxLength: number): string => {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
};

export const isValidGuestbookPassword = (password: string): boolean =>
  password.length >= 4 && password.length <= 128;
