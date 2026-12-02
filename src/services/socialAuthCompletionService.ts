import type { User } from 'firebase/auth';
import { isOnboardingComplete } from '../domain/onboardingSurvey';
import {
  LOGIN_INTENT_SESSION_KEY,
  SIGNUP_INTENT_SESSION_KEY,
} from '../constants/authFlow';
import { BETA_INVITE_SESSION_KEY, initializePublicSignup } from './betaAccessService';
import { getUserByUid } from './userService';

export async function resolveSocialAuthDestination(user: User): Promise<'/admin' | '/onboarding' | '/login'> {
  const signupInProgress = sessionStorage.getItem(SIGNUP_INTENT_SESSION_KEY) === '1'
    || Boolean(sessionStorage.getItem(BETA_INVITE_SESSION_KEY));

  // A brand-new social account has no users/{uid} document yet. Firestore
  // intentionally denies reading that missing document, so initialize the
  // idempotent Basic account before attempting the first client-side read.
  if (signupInProgress) {
    await initializePublicSignup();
  }

  const resolved = await getUserByUid(user.uid);

  if (!resolved) return '/login';

  sessionStorage.removeItem(LOGIN_INTENT_SESSION_KEY);
  sessionStorage.removeItem(BETA_INVITE_SESSION_KEY);
  const destination = isOnboardingComplete(resolved.data) ? '/admin' : '/onboarding';
  if (destination === '/admin') {
    sessionStorage.removeItem(SIGNUP_INTENT_SESSION_KEY);
  }
  return destination;
}
