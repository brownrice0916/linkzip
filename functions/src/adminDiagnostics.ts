type UnknownRecord = Record<string, unknown>;

const text = (value: unknown, maxLength: number) =>
  typeof value === "string" ? value.slice(0, maxLength) : "";

const count = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.min(1_000_000, Math.trunc(parsed))) : 0;
};

export interface AdminClientErrorDiagnostic {
  id: string;
  signature: string;
  day: string;
  kind: string;
  name: string;
  message: string;
  stack: string;
  componentStack: string;
  route: string;
  release: string;
  count: number;
  lastSeenAt: string | null;
}

export interface AdminCspDiagnostic {
  id: string;
  day: string;
  documentUrl: string;
  blockedUrl: string;
  sourceFile: string;
  effectiveDirective: string;
  disposition: string;
  statusCode: number;
  lineNumber: number;
  columnNumber: number;
  count: number;
  lastSeenAt: string | null;
}

/** Whitelists fields returned to the site-admin UI so internal report metadata never leaks. */
export const toAdminClientErrorDiagnostic = (
  id: string,
  data: UnknownRecord,
  lastSeenAt: string | null,
): AdminClientErrorDiagnostic => ({
  id: text(id, 100),
  signature: text(data.signature, 64),
  day: text(data.day, 10),
  kind: text(data.kind, 40),
  name: text(data.name, 80),
  message: text(data.message, 500),
  stack: text(data.stack, 2_500),
  componentStack: text(data.componentStack, 1_500),
  route: text(data.route, 180),
  release: text(data.release, 100),
  count: count(data.count),
  lastSeenAt,
});

export const toAdminCspDiagnostic = (
  id: string,
  data: UnknownRecord,
  lastSeenAt: string | null,
): AdminCspDiagnostic => ({
  id: text(id, 100),
  day: text(data.day, 10),
  documentUrl: text(data.documentUrl, 500),
  blockedUrl: text(data.blockedUrl, 500),
  sourceFile: text(data.sourceFile, 500),
  effectiveDirective: text(data.effectiveDirective, 80),
  disposition: text(data.disposition, 20),
  statusCode: count(data.statusCode),
  lineNumber: count(data.lineNumber),
  columnNumber: count(data.columnNumber),
  count: count(data.count),
  lastSeenAt,
});
