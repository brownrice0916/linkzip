export type ClientErrorKind = 'react' | 'window-error' | 'unhandled-rejection';

export interface ClientErrorReport {
  kind: ClientErrorKind;
  name: string;
  message: string;
  stack: string;
  componentStack: string;
  route: string;
  release: string;
}

const NON_ACTIONABLE_INJECTED_BRIDGE_PATTERNS = [
  /window\.webkit\.messagehandlers/i,
  /error invoking postmessage:\s*java object is gone/i,
];

/**
 * Native in-app browsers sometimes inject a WebView bridge that outlives its
 * host object. Those failures are outside our bundle and otherwise create a
 * noisy client-error loop for users browsing through social apps.
 */
export const isNonActionableInjectedBridgeError = (message: string, stack = '') => {
  const diagnostic = `${message}\n${stack}`;
  return NON_ACTIONABLE_INJECTED_BRIDGE_PATTERNS.some((pattern) => pattern.test(diagnostic));
};

const stripUrlSecrets = (value: string) => value.replace(
  /https?:\/\/[^\s)'"<>]+/gi,
  (candidate) => {
    try {
      const url = new URL(candidate);
      return `${url.origin}${url.pathname}`;
    } catch {
      return '[url]';
    }
  },
);

const stripControlCharacters = (value: string) => Array.from(value, (character) => {
  const code = character.charCodeAt(0);
  return (code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127 ? ' ' : character;
}).join('');

export const redactDiagnosticText = (value: unknown, maxLength: number) => {
  if (typeof value !== 'string') return '';
  return stripControlCharacters(stripUrlSecrets(value))
    .replace(/\b[A-Z]{2}-\d{8}-[A-Z0-9]{8,}\b/gi, '[order]')
    .replace(/\bAIza[\w-]{20,}\b/g, '[api-key]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [token]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[jwt]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/(?:\+?82[-.\s]?)?0?1[016789][-.\s]?\d{3,4}[-.\s]?\d{4}/g, '[phone]')
    .replace(/\b\d{6,}\b/g, '[number]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
};

export const normalizeErrorRoute = (value: string) => {
  const pathname = value.startsWith('/')
    ? value.split(/[?#]/, 1)[0].replace(/\/{2,}/g, '/').slice(0, 180)
    : '/unknown';
  const segments = pathname.split('/').filter(Boolean);
  if (segments.length === 0) return '/';
  const fixedRoots = new Set([
    'admin', 'login', 'signup', 'privacy', 'terms', 'refund', 'payment',
    'plan-payment', 'donation-payment', 'auth', 'bug-report', 'site-admin',
  ]);
  if (fixedRoots.has(segments[0])) return `/${segments.join('/')}`;
  const publicChild = segments[1] && ['shop', 'message', 'guestbook', 'notice'].includes(segments[1])
    ? `/${segments[1]}`
    : segments.length > 1 ? '/:subpath' : '';
  return `/:profile${publicChild}`;
};

export const createClientErrorReport = ({
  kind,
  error,
  componentStack = '',
  route,
  release,
}: {
  kind: ClientErrorKind;
  error: unknown;
  componentStack?: string | null;
  route: string;
  release: string;
}): ClientErrorReport | null => {
  const errorRecord = error instanceof Error
    ? {name: error.name, message: error.message, stack: error.stack || ''}
    : {name: 'NonError', message: typeof error === 'string' ? error : 'Unknown rejection', stack: ''};
  const message = redactDiagnosticText(errorRecord.message, 500);
  if (!message) return null;
  const stack = redactDiagnosticText(errorRecord.stack, 2_500);
  if (isNonActionableInjectedBridgeError(message, stack)) return null;
  return {
    kind,
    name: /^[A-Za-z][A-Za-z0-9_.:-]{0,79}$/.test(errorRecord.name) ? errorRecord.name : 'Error',
    message,
    stack,
    componentStack: redactDiagnosticText(componentStack || '', 1_500),
    route: normalizeErrorRoute(route),
    release: redactDiagnosticText(release, 100) || 'unknown',
  };
};
