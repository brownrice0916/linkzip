import {
  createClientErrorReport,
  type ClientErrorKind,
} from '../domain/clientError';

declare const __APP_RELEASE__: string;

const REPORT_ENDPOINT = '/api/monitoring/client-error';
const REPORTABLE_HOSTS = new Set([
  'linkzip.kr',
  'www.linkzip.kr',
  'profilelinks-d81ec.web.app',
  'profilelinks-d81ec.firebaseapp.com',
]);
const recentFingerprints = new Map<string, number>();
let reportsInWindow = 0;
let windowStartedAt = 0;
let installed = false;

const withinClientLimit = (fingerprint: string) => {
  const now = Date.now();
  if (now - windowStartedAt >= 60_000) {
    windowStartedAt = now;
    reportsInWindow = 0;
    recentFingerprints.clear();
  }
  if (reportsInWindow >= 5 || now - (recentFingerprints.get(fingerprint) || 0) < 30_000) return false;
  reportsInWindow += 1;
  recentFingerprints.set(fingerprint, now);
  return true;
};

export const reportClientError = (
  kind: ClientErrorKind,
  error: unknown,
  componentStack?: string | null,
) => {
  if (typeof window === 'undefined' || !REPORTABLE_HOSTS.has(window.location.hostname)) return;
  const report = createClientErrorReport({
    kind,
    error,
    componentStack,
    route: window.location.pathname,
    release: __APP_RELEASE__,
  });
  if (!report) return;
  const fingerprint = `${report.kind}|${report.name}|${report.message}|${report.route}`;
  if (!withinClientLimit(fingerprint)) return;

  const body = JSON.stringify(report);
  try {
    if (navigator.sendBeacon?.(REPORT_ENDPOINT, new Blob([body], {type: 'application/json'}))) return;
  } catch {
    // Fall through to fetch; monitoring must never interrupt the application.
  }
  void fetch(REPORT_ENDPOINT, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body,
    credentials: 'omit',
    keepalive: true,
  }).catch(() => undefined);
};

export const installGlobalErrorMonitoring = () => {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (event) => {
    if (event.error) reportClientError('window-error', event.error);
  });
  window.addEventListener('unhandledrejection', (event) => {
    reportClientError('unhandled-rejection', event.reason);
  });
};
