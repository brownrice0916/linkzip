import { saveUserProfilesData } from './userService';
import { useStore, type StorefrontSettings } from '../store/useStore';

export const saveCurrentStorefront = async (storefront: StorefrontSettings): Promise<void> => {
  const state = useStore.getState();
  if (!state.user?.uid) throw new Error('로그인 정보를 확인할 수 없습니다. 다시 로그인해 주세요.');
  const uid = state.user.uid;
  const profileId = state.activeProfileId;

  const previousProfile = state.profile;
  state.setProfile({
    ...state.profile,
    storefront: {
      ...storefront,
      checkoutAvailability: storefront.checkoutAvailability === 'internal' ? 'internal' : 'external_only',
      products: (storefront.products || []).map((product) => product.productType === 'digital_file'
        ? product
        : {...product, enabled: false}),
    },
  });
  state.syncActiveProfileWorkspace();
  const latest = useStore.getState();

  try {
    await saveUserProfilesData(uid, latest.profileWorkspaces, latest.activeProfileId);
    const current = useStore.getState();
    if (current.user?.uid === uid && current.activeProfileId === profileId) current.markSaved();
  } catch (error) {
    const failedState = useStore.getState();
    if (failedState.user?.uid === uid && failedState.activeProfileId === profileId) {
      failedState.setProfile(previousProfile);
      failedState.syncActiveProfileWorkspace();
    }
    throw error;
  }
};
