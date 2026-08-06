export type ClientErrorKind = "react" | "window-error" | "unhandled-rejection";

export interface SanitizedClientError {
  kind: ClientErrorKind;
  name: string;
  message: string;
  stack: string;
  componentStack: string;
  route: string;
  release: string;
}

type UnknownRecord = Record<string, unknown>;

const NON_ACTIONABLE_INJECTED_BRIDGE_PATTERNS = [
  /window\.webkit\.messagehandlers/i,
  /error invoking postmessage:\s*java object is gone/i,
];

/** Rejects known WebView bridge failures injected outside the application bundle. */
export const isNonActionableInjectedBridgeError = (message: string, stack = "") => {
  const diagnostic = `${message}\n${stack}`;
  return NON_ACTIONABLE_INJECTED_BRIDGE_PATTERNS.some((pattern) => pattern.test(diagnostic));
};

const record = (value: unknown): UnknownRecord | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as UnknownRecord
    : null;

const sanitizeUrl = (value: string) => value.replace(
  /https?:\/\/[^\s)'"<>]+/gi,
  (candidate) => {
    try {
      const url = new URL(candidate);
      return `${url.origin}${url.pathname}`;
    } catch {
      return "[url]";
    }
  },
);

const stripControlCharacters = (value: string) => Array.from(value, (character) => {
  const code = character.charCodeAt(0);
  return (code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127 ? " " : character;
}).join("");

/** Redacts common personal data and credentials from diagnostic text. */
export const redactClientDiagnosticText = (value: unknown, maxLength: number) => {
  if (typeof value !== "string") return "";
  return stripControlCharacters(sanitizeUrl(value))
    .replace(/\b[A-Z]{2}-\d{8}-[A-Z0-9]{8,}\b/gi, "[order]")
    .replace(/\bAIza[\w-]{20,}\b/g, "[api-key]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [token]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[jwt]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/(?:\+?82[-.\s]?)?0?1[016789][-.\s]?\d{3,4}[-.\s]?\d{4}/g, "[phone]")
    .replace(/\b\d{6,}\b/g, "[number]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
};

export const normalizeClientRoute = (value: unknown) => {
  if (typeof value !== "string" || !value.startsWith("/")) return "/unknown";
  const pathname = value.split(/[?#]/, 1)[0].replace(/\/{2,}/g, "/").slice(0, 180);
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length === 0) return "/";
  const fixedRoots = new Set([
    "admin", "login", "signup", "privacy", "terms", "refund", "payment",
    "plan-payment", "donation-payment", "auth", "bug-report", "site-admin",
  ]);
  if (fixedRoots.has(segments[0])) return `/${segments.join("/")}`;
  const publicChild = segments[1] && ["shop", "message", "guestbook", "notice"].includes(segments[1])
    ? `/${segments[1]}`
    : segments.length > 1 ? "/:subpath" : "";
  return `/:profile${publicChild}`;
};

export const sanitizeClientErrorPayload = (value: unknown): SanitizedClientError | null => {
  const payload = record(value);
  if (!payload) return null;
  const kind = payload.kind;
  if (kind !== "react" && kind !== "window-error" && kind !== "unhandled-rejection") return null;
  const message = redactClientDiagnosticText(payload.message, 500);
  if (!message) return null;
  const rawName = typeof payload.name === "string" ? payload.name.trim() : "Error";
  const name = /^[A-Za-z][A-Za-z0-9_.:-]{0,79}$/.test(rawName) ? rawName : "Error";
  const stack = redactClientDiagnosticText(payload.stack, 2_500)
    .split(" at ")
    .slice(0, 16)
    .join(" at ");
  if (isNonActionableInjectedBridgeError(message, stack)) return null;
  return {
    kind,
    name,
    message,
    stack,
    componentStack: redactClientDiagnosticText(payload.componentStack, 1_500),
    route: normalizeClientRoute(payload.route),
    release: redactClientDiagnosticText(payload.release, 100) || "unknown",
  };
};
