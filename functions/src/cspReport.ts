export interface SanitizedCspViolation {
  documentUrl: string;
  blockedUrl: string;
  sourceFile: string;
  effectiveDirective: string;
  disposition: "enforce" | "report" | "unknown";
  statusCode: number;
  lineNumber: number;
  columnNumber: number;
}

type UnknownRecord = Record<string, unknown>;

/**
 * Firebase/Express leaves application/csp-report payloads as a Buffer in some
 * runtimes. Parse that representation before the sanitizer sees it; otherwise
 * the Buffer looks like a generic object and the report is silently dropped.
 */
export const parseCspReportRequestBody = (
  body: unknown,
  rawBody: Buffer,
): unknown => {
  if (Buffer.isBuffer(body)) {
    const text = body.toString("utf8");
    return text ? JSON.parse(text) as unknown : null;
  }
  if (typeof body === "string") {
    return body ? JSON.parse(body) as unknown : null;
  }
  if (body !== null && typeof body === "object") return body;
  const text = rawBody.toString("utf8");
  return text ? JSON.parse(text) as unknown : null;
};

const asRecord = (value: unknown): UnknownRecord | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as UnknownRecord
    : null;

const boundedInteger = (value: unknown, max: number) => {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0
    ? Math.min(max, Math.floor(number))
    : 0;
};

const cleanDirective = (value: unknown) => {
  if (typeof value !== "string") return "unknown";
  const directive = value.trim().toLowerCase().split(/\s+/, 1)[0];
  return /^[a-z][a-z0-9-]{0,79}$/.test(directive) ? directive : "unknown";
};

/** Removes credentials, query strings and fragments before a URL is stored. */
export const sanitizeCspUrl = (value: unknown) => {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (/^(inline|eval|self|none)$/i.test(trimmed)) return trimmed.toLowerCase();
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return url.protocol.replace(/:$/, "").slice(0, 40);
    }
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return `${url.origin}${url.pathname}`.slice(0, 500);
  } catch {
    return "invalid";
  }
};

const documentHost = (value: unknown) => {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.hostname.toLowerCase() : "";
  } catch {
    return "";
  }
};

const sanitizeViolation = (
  raw: UnknownRecord,
  allowedDocumentHosts: ReadonlySet<string>,
): SanitizedCspViolation | null => {
  const documentValue = raw.documentURL ?? raw["document-uri"] ?? raw.url;
  if (!allowedDocumentHosts.has(documentHost(documentValue))) return null;
  const dispositionValue = String(raw.disposition || "").toLowerCase();
  const disposition = dispositionValue === "enforce" || dispositionValue === "report"
    ? dispositionValue
    : "unknown";
  return {
    documentUrl: sanitizeCspUrl(documentValue),
    blockedUrl: sanitizeCspUrl(raw.blockedURL ?? raw["blocked-uri"]),
    sourceFile: sanitizeCspUrl(raw.sourceFile ?? raw["source-file"]),
    effectiveDirective: cleanDirective(
      raw.effectiveDirective ?? raw["effective-directive"] ?? raw["violated-directive"],
    ),
    disposition,
    statusCode: boundedInteger(raw.statusCode ?? raw["status-code"], 599),
    lineNumber: boundedInteger(raw.lineNumber ?? raw["line-number"], 10_000_000),
    columnNumber: boundedInteger(raw.columnNumber ?? raw["column-number"], 10_000_000),
  };
};

/**
 * Accepts both the legacy application/csp-report envelope and Reporting API
 * batches. At most 20 reports are returned so a forged batch cannot cause an
 * unbounded number of Firestore writes.
 */
export const sanitizeCspReportPayload = (
  payload: unknown,
  allowedDocumentHosts: ReadonlySet<string>,
): SanitizedCspViolation[] => {
  const candidates: UnknownRecord[] = [];
  const root = asRecord(payload);
  const legacy = root ? asRecord(root["csp-report"]) : null;
  if (legacy) candidates.push(legacy);
  if (Array.isArray(payload)) {
    for (const item of payload.slice(0, 20)) {
      const report = asRecord(item);
      if (!report || report.type !== "csp-violation") continue;
      const body = asRecord(report.body);
      if (body) candidates.push({...body, url: report.url});
    }
  }
  return candidates
    .slice(0, 20)
    .map((candidate) => sanitizeViolation(candidate, allowedDocumentHosts))
    .filter((report): report is SanitizedCspViolation => report !== null);
};
