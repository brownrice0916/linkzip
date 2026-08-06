import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { QRCodeCanvas } from 'qrcode.react';
import LinkTreePreview from '../components/LinkTreePreview';
import type { UserProfile, SocialLink, CustomLink, DesignSettings } from '../store/useStore';
import { getCachedPublicProfile, resolveUserByUsername, type ResolvedUser } from '../services/userService';
import { recordPageView } from '../services/analyticsService';

type PublicPageData = {
  uid: string;
  profile: UserProfile;
  templateType: 'color' | 'preset';
  templateValue: string;
  socialLinks: SocialLink[];
  customLinks: CustomLink[];
  design: Partial<DesignSettings>;
  showLinkZipBranding: boolean;
};

type PublicProfileError = 'network' | 'permission';

const canonicalProfileUrl = (username?: string) => {
  const cleanUsername = username?.trim();
  return cleanUsername ? `https://linkzip.kr/${encodeURIComponent(cleanUsername)}` : null;
};

const classifyPublicProfileError = (error: unknown): PublicProfileError => {
  if (!error || typeof error !== 'object' || !('code' in error)) return 'network';
  const code = String((error as { code?: unknown }).code || '');
  return code === 'permission-denied' || code === 'firestore/permission-denied'
    ? 'permission'
    : 'network';
};

const toPublicPageData = (resolvedUser: ResolvedUser): PublicPageData => {
  const docData = resolvedUser.data;
  return {
    uid: resolvedUser.uid,
    profile: docData.profile || { name: '', username: '', bio: '', avatarUrl: '' },
    templateType: docData.template?.type || 'preset',
    templateValue: docData.template?.value || 'minimalist',
    socialLinks: docData.socialLinks || [],
    customLinks: docData.customLinks || [],
    design: docData.design || {},
    // New public profiles carry the owner's plan. For older documents, keep
    // the previous saved watermark choice as a compatibility fallback.
    showLinkZipBranding: docData.membershipPlan
      ? docData.membershipPlan === 'basic'
      : docData.forceWatermark === true || docData.profile?.hideWatermark !== true,
  };
};

const PublicProfile = () => {
  const { username } = useParams<{ username: string }>();
  const initialCachedProfile = username ? getCachedPublicProfile(username) : null;
  const [loading, setLoading] = useState(!initialCachedProfile);
  const [userData, setUserData] = useState<PublicPageData | null>(() => initialCachedProfile ? toPublicPageData(initialCachedProfile) : null);
  const [resolvedUsername, setResolvedUsername] = useState<string | null>(() => initialCachedProfile ? username || null : null);
  const [loadError, setLoadError] = useState<PublicProfileError | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    let active = true;
    const fetchProfile = async () => {
      let hasCachedProfile = false;
      try {
        setLoadError(null);
        if (!username) {
          if (active) {
            setUserData(null);
            setResolvedUsername(null);
            setLoading(false);
          }
          return;
        }
        const cachedProfile = getCachedPublicProfile(username);
        if (cachedProfile) {
          hasCachedProfile = true;
          if (active) {
            setUserData(toPublicPageData(cachedProfile));
            setResolvedUsername(username);
            setLoading(false);
          }
        } else {
          setLoading(true);
        }
        const resolvedUser = await resolveUserByUsername(username);
        if (active && resolvedUser) {
          setUserData(toPublicPageData(resolvedUser));
          setResolvedUsername(username);
          void recordPageView(resolvedUser.uid).catch((error) => {
            console.warn('Unable to record page view:', error);
          });
        } else if (active && !resolvedUser) {
          setUserData(null);
          setResolvedUsername(username);
        }
      } catch (error) {
        if (active && !hasCachedProfile) {
          setUserData(null);
          setResolvedUsername(username || null);
          setLoadError(classifyPublicProfileError(error));
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    
    void fetchProfile();
    return () => { active = false; };
  }, [retryCount, username]);

  const profileUrl = canonicalProfileUrl(username);

  useEffect(() => {
    if (!userData || !username) return;
    const creatorName = userData.profile.name?.trim() || username;
    const description = userData.profile.bio?.trim() || `${creatorName}의 LinkZip 프로필`;
    const canonicalUrl = canonicalProfileUrl(username);
    if (!canonicalUrl) return;
    const previousTitle = document.title;
    document.title = `${creatorName} | LinkZip`;

    const setMeta = (selector: string, attribute: 'name' | 'property', key: string, content: string) => {
      let element = document.head.querySelector<HTMLMetaElement>(selector);
      if (!element) {
        element = document.createElement('meta');
        element.setAttribute(attribute, key);
        document.head.appendChild(element);
      }
      element.content = content;
    };
    setMeta('meta[name="description"]', 'name', 'description', description.slice(0, 160));
    setMeta('meta[property="og:title"]', 'property', 'og:title', `${creatorName} | LinkZip`);
    setMeta('meta[property="og:description"]', 'property', 'og:description', description.slice(0, 160));
    setMeta('meta[property="og:url"]', 'property', 'og:url', canonicalUrl);
    if (userData.profile.avatarUrl) setMeta('meta[property="og:image"]', 'property', 'og:image', userData.profile.avatarUrl);
    const canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (canonical) canonical.href = canonicalUrl;

    return () => {
      document.title = previousTitle;
    };
  }, [userData, username]);

  if (loading || resolvedUsername !== username) {
    return (
      <main className="flex min-h-[100svh] items-center justify-center bg-[#f7f7f4] px-5" aria-busy="true" aria-live="polite">
        <div className="w-full max-w-[480px] animate-pulse rounded-[2rem] bg-white p-7 text-center shadow-sm">
          <div className="mx-auto h-24 w-24 rounded-full bg-gray-200" aria-hidden="true" />
          <div className="mx-auto mt-6 h-6 w-36 rounded-full bg-gray-200" aria-hidden="true" />
          <div className="mx-auto mt-3 h-4 w-56 max-w-full rounded-full bg-gray-100" aria-hidden="true" />
          <p className="sr-only">프로필을 불러오는 중입니다.</p>
        </div>
      </main>
    );
  }

  if (!userData) {
    if (loadError) {
      const isPermissionError = loadError === 'permission';
      return (
        <main className="flex min-h-[100svh] flex-col items-center justify-center bg-gray-50 px-5 text-center" role="alert" aria-live="assertive">
          <h1 className="mb-2 text-2xl font-bold text-gray-900">
            {isPermissionError ? '프로필을 불러올 권한이 없습니다' : '프로필을 불러오지 못했습니다'}
          </h1>
          <p className="max-w-md text-gray-500">
            {isPermissionError
              ? '이 프로필은 현재 공개되어 있지 않거나 접근할 수 없습니다.'
              : '네트워크 연결을 확인한 뒤 잠시 후 다시 시도해주세요.'}
          </p>
          {!isPermissionError && (
            <button
              type="button"
              onClick={() => setRetryCount((count) => count + 1)}
              className="mt-6 inline-flex min-h-11 items-center justify-center rounded-full bg-gray-950 px-5 text-sm font-bold text-white outline-none transition hover:bg-gray-800 focus-visible:ring-2 focus-visible:ring-gray-950 focus-visible:ring-offset-2"
            >
              다시 시도
            </button>
          )}
          <a href="/" className="mt-3 inline-flex min-h-11 items-center justify-center rounded-full px-5 text-sm font-bold text-gray-700 outline-none transition hover:bg-gray-200 focus-visible:ring-2 focus-visible:ring-gray-950 focus-visible:ring-offset-2">LinkZip 홈으로</a>
        </main>
      );
    }
    return (
      <main className="flex min-h-[100svh] items-center justify-center bg-gray-50 px-5 text-center flex-col">
        <h1 className="text-2xl font-bold text-gray-900 mb-2">프로필을 찾을 수 없습니다</h1>
        <p className="text-gray-500">요청한 프로필이 없거나 아직 설정되지 않았습니다.</p>
        <a href="/" className="mt-6 inline-flex min-h-11 items-center justify-center rounded-full bg-gray-950 px-5 text-sm font-bold text-white outline-none transition focus-visible:ring-2 focus-visible:ring-gray-950 focus-visible:ring-offset-2">LinkZip 홈으로</a>
      </main>
    );
  }

  const { uid, profile, templateType, templateValue, socialLinks, customLinks, design, showLinkZipBranding } = userData;
  const outerBg = templateValue === 'minimalist' ? '#b6aba0' : '#0f172a';
  return (
    <div 
      className="relative min-h-[100svh] w-full overflow-x-clip sm:py-8"
      style={{ backgroundColor: templateType === 'color' ? '#b6aba0' : outerBg }}
    >
      <LinkTreePreview 
        profile={profile}
        templateType={templateType}
        templateValue={templateValue}
        socialLinks={socialLinks}
        customLinks={customLinks}
        ownerUid={uid}
        design={design}
        isPublic={true}
        showLinkZipBranding={showLinkZipBranding}
      />
      
      {/* Desktop QR Code */}
      {profileUrl && (
        <div className="fixed bottom-8 right-8 hidden flex-col items-center lg:flex">
          <span className="mb-2 text-xs font-semibold opacity-80" style={{ color: templateType === 'preset' && templateValue === 'neon-dark' ? 'white' : 'black' }}>
            휴대폰으로 보기
          </span>
          <div
            role="img"
            aria-label={`${profile.name || username || '현재'} 공개 프로필 QR 코드`}
            data-qr-value={profileUrl}
            className="rounded-xl border border-black/10 bg-white p-2 shadow-lg"
          >
            <QRCodeCanvas value={profileUrl} size={80} marginSize={1} aria-hidden="true" />
          </div>
        </div>
      )}
    </div>
  );
};

export default PublicProfile;
