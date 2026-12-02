export const isValidFirebaseUid = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9:_-]{6,128}$/.test(value);
