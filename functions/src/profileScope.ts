import {instagramProfileId, ownsInstagramProfile, instagramConnectionId} from './instagramProfileScope.js';

export const profileIdFromRequest = instagramProfileId;
export const ownsProfile = ownsInstagramProfile;
export const profileConnectionId = instagramConnectionId;

// Preserve legacy data only for primary. Secondary profiles never fall back to
// an account-wide collection, even when their own document does not exist yet.
export function profileDocumentPath(collection: string, uid: string, profileId: string): string {
  return profileId === 'primary' ? `${collection}/${uid}` : `${collection}/${uid}/profiles/${profileId}`;
}

export function privateProfilePath(uid: string, profileId: string): string {
  return profileId === 'primary' ? `users/${uid}` : `users/${uid}/profileData/${profileId}`;
}

type PrivateWorkspace = {
  profile?: {
    username?: unknown;
    verifiedAccount?: Record<string, unknown>;
    storefront?: {products?: unknown};
  };
  customLinks?: unknown;
};

export function privateWorkspaceForUsername(user: Record<string, any> | undefined, username: string): PrivateWorkspace | undefined {
  if (!user) return undefined;
  const normalize = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase() : '';
  const workspaces = Array.isArray(user.profileWorkspaces) ? user.profileWorkspaces : [];
  if (workspaces.length) {
    // An existing empty workspace is authoritative, including unset bank data.
    return workspaces.find((workspace) => normalize(workspace?.profile?.username) === normalize(username));
  }
  return normalize(user.profile?.username || user.username) === normalize(username) ? user : undefined;
}
