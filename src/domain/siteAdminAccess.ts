const SITE_ADMIN_EMAILS = new Set(['brownrice0916@gmail.com']);

export type SiteAdminAccessErrorKind = 'network' | 'unknown';

export const hasSiteAdminAccess = (claims: Record<string, unknown>): boolean => {
  if (claims.siteAdmin === true) return true;
  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
  return claims.email_verified === true && SITE_ADMIN_EMAILS.has(email);
};

export const classifySiteAdminAccessError = (error: unknown): SiteAdminAccessErrorKind => {
  const code = error && typeof error === 'object' && 'code' in error
    ? String((error as {code?: unknown}).code || '').toLowerCase()
    : '';
  return [
    'auth/network-request-failed',
    'functions/unavailable',
    'functions/deadline-exceeded',
  ].includes(code) ? 'network' : 'unknown';
};
