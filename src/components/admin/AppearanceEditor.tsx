import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../../store/useStore';
import { entitlementsForPlan, isAdvancedTheme } from '../../domain/membershipPlans';
import { 
  ArrowLeft, 
  Shuffle, 
  Check, 
  ChevronRight, 
  ChevronDown,
  X,
  Square, 
  Smile, 
  Palette, 
  Type,
  Layers,
  Image as ImageIcon,
  Zap,
  LoaderCircle,
  UserRound,
  Grid3X3,
  Video
} from 'lucide-react';
import clsx from 'clsx';
import { ColorPickerPopover } from './ColorPickerPopover';
import { getThemeDesignPreset, getThemeWallpaperStyle } from '../../domain/themePresets';
import { designFonts as fonts, isPremiumDesignFont } from '../../domain/designFonts';
import { ensureDesignFontsLoaded } from '../../services/fontLoader';
import { GiphyPicker } from './GiphyPicker';
import { MAX_BACKGROUND_VIDEO_BYTES, uploadPublicBackgroundVideo, uploadPublicImage } from '../../services/storageService';
import ProfileEditor from './ProfileEditor';
import { getBackgroundPatternStyle } from '../../domain/backgroundPatterns';

const themes = [
  { id: 'minimalist', nameKo: '미니멀', nameEn: 'Minimalist', classes: 'bg-[#FAF9F6] border-gray-200 text-gray-900' },
  { id: 'neon-dark', nameKo: '네온 다크', nameEn: 'Neon Dark', classes: 'bg-gray-900 border-indigo-500 text-white' },
  { id: 'soft-gradient', nameKo: '소프트 그라데이션', nameEn: 'Soft Gradient', classes: 'bg-gradient-to-r from-pink-200 via-purple-200 to-indigo-300 border-transparent text-indigo-950' },
  { id: 'air', nameKo: '에어', nameEn: 'Air', classes: 'bg-gray-100 border-gray-300 text-gray-900' },
  { id: 'neo-pop', nameKo: '네오 팝', nameEn: 'Neo Pop', classes: 'bg-gradient-to-tr from-yellow-300 via-pink-400 to-indigo-500 border-2 border-black text-black shadow-[3px_3px_0px_0px_rgba(0,0,0,1)]' },
  { id: 'neo-sunshine', nameKo: '네오 선샤인', nameEn: 'Neo Sunshine', classes: 'bg-amber-400 border-2 border-[#18120B] text-[#18120B] shadow-[3px_3px_0px_0px_rgba(24,18,11,1)]' },
  { id: 'neo-cyber', nameKo: '네오 사이버', nameEn: 'Neo Cyber', classes: 'bg-slate-950 border-2 border-cyan-300 text-cyan-100 shadow-[3px_3px_0px_0px_rgba(34,211,238,.65)]' },
  { id: 'neo-mint', nameKo: '네오 민트', nameEn: 'Neo Mint', classes: 'bg-emerald-300 border-2 border-black text-black shadow-[3px_3px_0px_0px_rgba(0,0,0,1)]' },
  { id: 'bloom', nameKo: '블룸', nameEn: 'Bloom', classes: 'bg-gradient-to-br from-pink-400 to-rose-600 text-rose-950' },
  { id: 'sunbloom', nameKo: '선블룸', nameEn: 'Sunbloom', classes: 'bg-gradient-to-br from-amber-200 via-yellow-300 to-amber-400 border-amber-300 text-amber-950' },
  { id: 'blocks', nameKo: '블록', nameEn: 'Blocks', classes: 'bg-purple-600 border-purple-800 text-white' },
  { id: 'groove', nameKo: '그루브', nameEn: 'Groove', classes: 'bg-gradient-to-r from-amber-500 via-red-500 to-purple-600 text-white' },
  { id: 'lake', nameKo: '레이크', nameEn: 'Lake', classes: 'bg-slate-800 border-slate-700 text-white' },
  { id: 'nourish', nameKo: '너리시', nameEn: 'Nourish', classes: 'bg-emerald-700 border-emerald-900 text-white' },
];

const DEFAULT_STICKER_SIZE = 18;
const DEFAULT_STICKER_X = 50;
const DEFAULT_STICKER_Y = 16;
const SAMPLE_BACKGROUND_IMAGE_URL = '/samples/linkzip-background-demo.svg';
const SAMPLE_BACKGROUND_VIDEO_URL = '/samples/linkzip-background-demo.mp4';
const pageTextWeightOptions = [
  { value: 300, ko: '얇게', en: 'Light' },
  { value: undefined, ko: '보통', en: 'Regular' },
  { value: 700, ko: '굵게', en: 'Bold' },
] as const;

const backgroundGradients = [
  { id: 'sunset', label: '선셋', value: 'linear-gradient(145deg, #ffd7a8 0%, #ff9bb3 48%, #9c8cff 100%)' },
  { id: 'ocean', label: '오션', value: 'linear-gradient(145deg, #b8f3ff 0%, #68bde7 48%, #4169c1 100%)' },
  { id: 'lavender', label: '라벤더', value: 'linear-gradient(145deg, #f3dcff 0%, #c9b6ff 52%, #9d86ef 100%)' },
  { id: 'mint', label: '민트', value: 'linear-gradient(145deg, #d5fff0 0%, #83e5c4 52%, #58b6ae 100%)' },
  { id: 'midnight', label: '미드나잇', value: 'linear-gradient(145deg, #182136 0%, #29375f 50%, #684271 100%)' },
] as const;

const backgroundPatterns = [
  { id: 'dots', label: '도트' },
  { id: 'grid', label: '그리드' },
  { id: 'waves', label: '웨이브' },
  { id: 'checker', label: '체크' },
  { id: 'sprinkles', label: '스프링클' },
] as const;

const stickers = [
  { id: '', label: 'None', emoji: '' },
  { id: 'pop-star', label: 'Pop Star', emoji: '/stickers/pop-star.png' },
  { id: 'lavender-bow', label: 'Lavender Bow', emoji: '/stickers/lavender-bow.png' },
  { id: 'glossy-cherries', label: 'Glossy Cherries', emoji: '/stickers/glossy-cherries.png' },
  { id: 'dream-butterfly', label: 'Dream Butterfly', emoji: '/stickers/dream-butterfly.png' },
  { id: 'happy-flower', label: 'Happy Flower', emoji: '/stickers/happy-flower.png' },
  { id: 'star-smiley', label: 'Star Smiley', emoji: '/stickers/star-smiley.png' },
  { id: 'chrome-heart', label: 'Chrome Heart', emoji: '/stickers/chrome-heart-flame.png' },
];

const AppearanceEditor = () => {
  const { 
    profile,
    user,
    activeProfileId,
    setProfile,
    templateType, 
    templateValue, 
    setTemplate, 
    buttonStyle, 
    buttonRoundness, 
    buttonColor, 
    buttonTextColor,
    buttonBorderColor,
    buttonBorderWidth,
    buttonOpacity,
    buttonTextOpacity,
    fontFamily,
    titleFontFamily,
    pageTextWeight,
    pageTextColor,
    pageTextOpacity,
    backgroundOpacity,
    backgroundStyle,
    backgroundGradient,
    backgroundPattern,
    backgroundPatternColor,
    backgroundImageUrl,
    backgroundImageFit,
    backgroundVideoUrl,
    backgroundVideoBlur,
    textScale,
    textScalePercent,
    sticker,
    stickers: placedStickers,
    language,
    membershipPlan,
    setDesignSettings 
  } = useStore();
  const entitlements = entitlementsForPlan(membershipPlan);
  const maxPageStickers = entitlements.maxPageStickers;
  const maxAnimatedStickers = entitlements.maxAnimatedStickers;
  const tr = (ko: string, en: string) => language === 'ko' ? ko : en;
  const currentTextScalePercent = textScalePercent ?? ({ sm: 90, md: 100, lg: 115 }[textScale || 'md']);
  const selectedPageTextWeight = pageTextWeight === 300 || pageTextWeight === 700
    ? pageTextWeight
    : undefined;
  const stickerLabel = (id: string, fallback: string) => language === 'ko' ? ({
    '': '없음', 'pop-star': '팝 스타', 'lavender-bow': '라벤더 리본',
    'glossy-cherries': '글로시 체리', 'dream-butterfly': '드림 나비',
    'happy-flower': '해피 플라워', 'star-smiley': '스타 스마일', 'chrome-heart': '크롬 하트'
  }[id] || fallback) : fallback;
  const buttonStyleLabel = buttonStyle === 'glass' ? tr('글래스', 'Glass') : buttonStyle === 'outline' ? tr('테두리', 'Outline') : tr('단색', 'Solid');
  const selectedPreset = getThemeDesignPreset(templateValue);
  const selectedPatternColor = backgroundPatternColor || (templateType === 'color' ? templateValue : selectedPreset.backgroundColor);
  const selectedThemeName = themes.find((theme) => theme.id === templateValue);

  const [currentView, setCurrentView] = useState<'main' | 'profile' | 'theme' | 'buttons' | 'colors' | 'typography' | 'stickers'>('main');
  const [activeFontModal, setActiveFontModal] = useState<'page' | 'title' | null>(null);
  const [uploadingBackground, setUploadingBackground] = useState<'image' | 'video' | null>(null);
  const backgroundImageInputRef = useRef<HTMLInputElement | null>(null);
  const backgroundVideoInputRef = useRef<HTMLInputElement | null>(null);
  const activeStickers = Array.isArray(placedStickers)
    ? placedStickers
    : sticker
      ? [{ id: 'legacy-sticker', value: sticker, x: 62, y: 22, size: DEFAULT_STICKER_SIZE, animated: /^https?:\/\//.test(sticker) }]
      : [];
  const dismissMobileStickerSheet = () => {
    if (window.matchMedia('(max-width: 900px), (pointer: coarse)').matches) {
      window.dispatchEvent(new CustomEvent('linkzip:close-mobile-appearance-sheet'));
    }
  };

  const addSticker = (value: string, animated = false) => {
    if (activeStickers.length >= maxPageStickers) {
      alert(tr(`현재 플랜에서는 스티커를 최대 ${maxPageStickers}개까지 붙일 수 있어요.`, `Your current plan allows up to ${maxPageStickers} stickers.`));
      return;
    }
    if (animated && activeStickers.filter((item) => item.animated).length >= maxAnimatedStickers) {
      alert(maxAnimatedStickers === 0
        ? tr('움직이는 스티커는 크리에이터 플랜부터 사용할 수 있어요.', 'Animated stickers are available from Creator.')
        : tr(`현재 플랜에서는 움직이는 스티커를 최대 ${maxAnimatedStickers}개까지 붙일 수 있어요.`, `Your current plan allows up to ${maxAnimatedStickers} animated stickers.`));
      return;
    }
    const id = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `sticker-${Date.now()}`;
    setDesignSettings({
      sticker: '',
      stickers: [
        ...activeStickers,
        {
          id,
          value,
          x: DEFAULT_STICKER_X,
          y: DEFAULT_STICKER_Y,
          size: DEFAULT_STICKER_SIZE,
          animated,
        },
      ],
    });
    dismissMobileStickerSheet();
  };

  const clearAllStickers = () => {
    setDesignSettings({ sticker: '', stickers: [] });
    dismissMobileStickerSheet();
  };

  const handleBackgroundImageUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!entitlements.canUseAdvancedDesign) {
      alert(tr('배경 이미지 업로드는 크리에이터 플랜부터 사용할 수 있습니다.', 'Background image uploads require Creator.'));
      return;
    }
    if (!user?.uid) {
      alert(tr('로그인 후 배경 이미지를 업로드해 주세요.', 'Sign in to upload a background image.'));
      return;
    }
    if (!file.type.startsWith('image/')) {
      alert(tr('이미지 파일만 업로드할 수 있습니다.', 'Only image files can be uploaded.'));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      alert(tr('배경 이미지는 5MB 이하만 업로드할 수 있습니다.', 'Background images must be 5MB or smaller.'));
      return;
    }
    setUploadingBackground('image');
    try {
      const url = await uploadPublicImage(`profile-backgrounds/${user.uid}/images/${activeProfileId || 'primary'}`, file);
      setDesignSettings({ backgroundStyle: 'image', backgroundImageUrl: url, backgroundImageFit: 'cover' });
    } catch (error) {
      console.error('Background image upload failed', error);
      const isUnauthorized = typeof error === 'object' && error !== null && 'code' in error && error.code === 'storage/unauthorized';
      alert(isUnauthorized
        ? tr('이미지 업로드 권한을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.', 'Image upload permission could not be verified. Please try again shortly.')
        : tr('배경 이미지 업로드에 실패했습니다.', 'Failed to upload the background image.'));
    } finally {
      setUploadingBackground(null);
    }
  };

  const handleBackgroundVideoUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!entitlements.canUseAdvancedDesign) {
      alert(tr('배경 영상 업로드는 크리에이터 플랜부터 사용할 수 있습니다.', 'Background video uploads require Creator.'));
      return;
    }
    if (!user?.uid) {
      alert(tr('로그인 후 배경 영상을 업로드해 주세요.', 'Sign in to upload a background video.'));
      return;
    }
    if (!['video/mp4', 'video/webm'].includes(file.type)) {
      alert(tr('MP4 또는 WebM 영상만 업로드할 수 있습니다.', 'Only MP4 or WebM videos are supported.'));
      return;
    }
    if (file.size > MAX_BACKGROUND_VIDEO_BYTES) {
      alert(tr('배경 영상은 15MB 이하만 업로드할 수 있습니다.', 'Background videos must be 15MB or smaller.'));
      return;
    }
    setUploadingBackground('video');
    try {
      const url = await uploadPublicBackgroundVideo(user.uid, file);
      setDesignSettings({ backgroundStyle: 'video', backgroundVideoUrl: url });
    } catch (error) {
      console.error('Background video upload failed', error);
      const isUnauthorized = typeof error === 'object' && error !== null && 'code' in error && error.code === 'storage/unauthorized';
      alert(isUnauthorized
        ? tr('영상 업로드 권한을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.', 'Video upload permission could not be verified. Please try again shortly.')
        : error instanceof Error ? error.message : tr('배경 영상 업로드에 실패했습니다.', 'Failed to upload the background video.'));
    } finally {
      setUploadingBackground(null);
    }
  };

  useEffect(() => {
    const handleExternalView = (event: Event) => {
      const view = (event as CustomEvent<'profile' | 'theme' | 'buttons' | 'colors' | 'typography' | 'stickers'>).detail;
      if (view) setCurrentView(view);
    };
    window.addEventListener('linkzip:appearance-view', handleExternalView);
    return () => window.removeEventListener('linkzip:appearance-view', handleExternalView);
  }, []);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('linkzip:appearance-view-changed', { detail: currentView }));
  }, [currentView]);

  // The picker previews every option in its own typeface, so the whole list has
  // to be loaded once the sheet opens -- otherwise the labels silently fall back
  // to the page default and every option looks identical.
  useEffect(() => {
    if (!activeFontModal) return;
    ensureDesignFontsLoaded(fonts.map((f) => f.font));
  }, [activeFontModal]);

  const handleShuffleTheme = () => {
    const availableThemes = entitlements.canUseAdvancedDesign ? themes : themes.slice(0, 4);
    const randomIndex = Math.floor(Math.random() * availableThemes.length);
    const randomTheme = availableThemes[randomIndex];
    setTemplate('preset', randomTheme.id);
  };

  // Render Sub-Views
  if (currentView === 'profile') {
    return (
      <div className="appearance-editor appearance-subview appearance-editor-profile animate-fade-in pb-20 font-sans">
        <button
          type="button"
          onClick={() => setCurrentView('main')}
          className="mb-5 flex items-center gap-2 text-lg font-bold text-gray-900 transition hover:text-indigo-600"
        >
          <ArrowLeft className="h-5 w-5" /> {tr('프로필', 'Profile')}
        </button>
        <ProfileEditor />
      </div>
    );
  }

  if (currentView === 'theme') {
    return (
      <div className="appearance-editor appearance-subview appearance-editor-theme space-y-6 animate-fade-in pb-20 font-sans">
        {/* Sub-Header */}
        <div className="flex items-center justify-between">
          <button 
            onClick={() => setCurrentView('main')}
            className="flex items-center gap-2 text-lg font-bold text-gray-900 hover:text-indigo-600 transition"
          >
            <ArrowLeft className="w-5 h-5" /> {tr('테마', 'Theme')}
          </button>
          
          <button 
            onClick={handleShuffleTheme}
            className="flex items-center gap-2 px-4 py-2 border border-gray-300 rounded-full text-xs font-bold bg-white hover:bg-gray-50 shadow-xs transition"
          >
            <Shuffle className="w-4 h-4 text-gray-600" /> {tr('무작위 선택', 'Shuffle')}
          </button>
        </div>

        {/* Theme Grid */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100 space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            {themes.map((t) => {
              const isSelected = templateType === 'preset' && templateValue === t.id;
              const isLocked = !entitlements.canUseAdvancedDesign && isAdvancedTheme('preset', t.id);
              return (
                <button
                  key={t.id}
                  onClick={() => setTemplate('preset', t.id)}
                  className={clsx(
                    "flex flex-col items-center p-2 rounded-2xl border-2 transition-all text-center relative overflow-hidden group",
                    isSelected ? "border-black bg-gray-50 ring-2 ring-black" : "border-gray-200 hover:border-gray-300"
                  )}
                >
                  <div style={getThemeWallpaperStyle(t.id)} className={clsx("w-full h-24 rounded-xl border flex flex-col items-center justify-center p-2 mb-2 shadow-xs", t.classes)}>
                    <span className="font-bold text-xs">Aa</span>
                    <div className="w-12 h-2.5 rounded-full bg-current opacity-20 mt-2" />
                  </div>
                  <span className="text-xs font-bold text-gray-900">{language === 'ko' ? t.nameKo : t.nameEn}</span>
                  {isSelected && (
                    <div className="absolute top-3 right-3 bg-black text-white p-1 rounded-full shadow-md">
                      <Check className="w-3 h-3" />
                    </div>
                  )}
                  {isLocked && <span className="design-premium-badge absolute right-3 top-3" aria-label={tr('유료 디자인', 'Premium design')}><Zap aria-hidden="true" /></span>}
                </button>
              );
            })}
          </div>
        </div>

        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100 space-y-5">
          <div>
            <h3 className="text-sm font-bold text-gray-900">{tr('배경 직접 설정', 'Custom background')}</h3>
            <p className="mt-1 text-xs text-gray-400">{tr('색상을 고르면 바로 전체 배경에 적용됩니다.', 'Choose a color to apply it to the full background.')}</p>
          </div>
          <ColorPickerPopover
            label={tr('배경 색상', 'Background color')}
            value={templateType === 'color' ? templateValue : selectedPreset.backgroundColor}
            opacity={backgroundOpacity ?? 100}
            onChange={(color) => setTemplate('color', color)}
            onOpacityChange={(opacity) => setDesignSettings({ backgroundOpacity: opacity })}
            suggested={['#FAF9F6', '#FFFFFF', '#FDEBDB', '#022B49', '#000000', '#C9CBEE']}
          />
        </div>
      </div>
    );
  }

  if (currentView === 'buttons') {
    return (
      <div className="appearance-editor appearance-subview appearance-editor-buttons space-y-6 animate-fade-in pb-20 font-sans">
        <button 
          onClick={() => setCurrentView('main')}
          className="flex items-center gap-3 text-xl font-bold text-gray-900 hover:text-indigo-600 transition"
        >
          <ArrowLeft className="w-6 h-6" /> {tr('버튼', 'Buttons')}
        </button>

        <div className="bg-white p-6 rounded-3xl shadow-xs border border-gray-100 space-y-8">
          
          {/* Button Style */}
          <div className="space-y-3">
            <h3 className="text-base font-bold text-gray-900">{tr('버튼 스타일', 'Button style')}</h3>
            <div className="grid grid-cols-3 gap-3">
              
              {/* Solid */}
              <button
                onClick={() => setDesignSettings({
                  buttonStyle: 'solid',
                  buttonBorderWidth: 0,
                })}
                className={clsx(
                  "flex flex-col items-center justify-center p-3 rounded-2xl border-2 transition-all gap-2 bg-white",
                  buttonStyle === 'solid' ? "border-black ring-1 ring-black" : "border-gray-200 hover:border-gray-300"
                )}
              >
                <div className="w-full h-16 bg-gray-300 rounded-xl flex items-center justify-center relative">
                  <div className="w-14 h-6 bg-white rounded-full shadow-xs" />
                </div>
                <span className="text-xs font-bold text-gray-900 mt-1">{tr('단색', 'Solid')}</span>
              </button>

              {/* Glass */}
              <button
                onClick={() => setDesignSettings({
                  buttonStyle: 'glass',
                  buttonBorderWidth: 0,
                })}
                className={clsx(
                  "flex flex-col items-center justify-center p-3 rounded-2xl border-2 transition-all gap-2 bg-white",
                  buttonStyle === 'glass' ? "border-black ring-1 ring-black" : "border-gray-200 hover:border-gray-300"
                )}
              >
                <div className="w-full h-16 bg-gray-300 rounded-xl flex items-center justify-center relative">
                  <div className="w-14 h-6 bg-white/40 border border-white/60 rounded-full" />
                </div>
                <span className="text-xs font-bold text-gray-900 mt-1">{tr('유리', 'Glass')}</span>
              </button>

              {/* Outline */}
              <button
                onClick={() => setDesignSettings({
                  buttonStyle: 'outline',
                  buttonBorderWidth: buttonBorderWidth && buttonBorderWidth > 0 ? buttonBorderWidth : 2,
                  buttonBorderColor: buttonBorderColor || buttonTextColor || '#111827',
                })}
                className={clsx(
                  "flex flex-col items-center justify-center p-3 rounded-2xl border-2 transition-all gap-2 bg-white",
                  buttonStyle === 'outline' ? "border-black ring-1 ring-black" : "border-gray-200 hover:border-gray-300"
                )}
              >
                <div className="w-full h-16 bg-gray-300 rounded-xl flex items-center justify-center">
                  <div className="w-14 h-6 border-2 border-white rounded-full" />
                </div>
                <span className="text-xs font-bold text-gray-900 mt-1">{tr('테두리', 'Outline')}</span>
              </button>
            </div>
          </div>

          {/* Corner Roundness */}
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-gray-900">{tr('모서리 둥글기', 'Corner roundness')}</h3>
            <div className="grid grid-cols-4 gap-3">
              {[
                { id: 'none', svgPath: "M5 19V5h14" },
                { id: 'sm', svgPath: "M5 19V9a4 4 0 0 1 4-4h10" },
                { id: 'md', svgPath: "M5 19V12a7 7 0 0 1 7-7h7" },
                { id: 'full', svgPath: "M5 19C5 11 11 5 19 5" },
              ].map((r) => {
                const isSelected = buttonRoundness === r.id;
                return (
                  <button
                    key={r.id}
                    onClick={() => setDesignSettings({ buttonRoundness: r.id as any })}
                    className={clsx(
                      "flex items-center justify-center p-3 h-14 rounded-2xl border-2 transition-all bg-white",
                      isSelected ? "border-blue-600 text-blue-600 ring-1 ring-blue-600" : "border-gray-200 text-gray-700 hover:border-gray-300"
                    )}
                  >
                    <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none">
                      <path d={r.svgPath} stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Button Shadow */}
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-gray-900">{tr('버튼 그림자', 'Button shadow')}</h3>
            <div className="grid grid-cols-4 gap-3">
              {[
                { id: 'none', label: tr('없음', 'None') },
                { id: 'soft', label: tr('부드럽게', 'Soft') },
                { id: 'strong', label: tr('강하게', 'Strong') },
                { id: 'hard', label: tr('또렷하게', 'Hard') },
              ].map((s) => {
                const isSelected = (useStore.getState().buttonShadow || 'soft') === s.id;
                return (
                  <button
                    key={s.id}
                    onClick={() => setDesignSettings({ buttonShadow: s.id as any })}
                    className={clsx(
                      "py-3 rounded-2xl border-2 transition-all text-xs font-bold bg-white text-center",
                      isSelected ? "border-black text-black ring-1 ring-black" : "border-gray-200 text-gray-700 hover:border-gray-300"
                    )}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Button Color & Opacity */}
          <div className="space-y-3 pt-2">
            <div><span className="text-sm font-bold text-gray-900 block">{tr('버튼 색상', 'Button color')}</span><span className="text-[11px] text-gray-400">{tr('색상과 투명도를 함께 조절합니다', 'Adjust color and opacity together')}</span></div>
            <ColorPickerPopover label={tr('버튼 색상', 'Button color')} value={buttonColor || '#FFFFFF'} opacity={buttonOpacity ?? 100} onChange={(color) => setDesignSettings({ buttonColor: color })} onOpacityChange={(nextOpacity) => setDesignSettings({ buttonColor: buttonColor || '#FFFFFF', buttonOpacity: nextOpacity })} suggested={['#022B49', '#FFFFFF', '#FDEBDB', '#000000', '#7C3AED', '#EC4899', '#10B981', '#F59E0B']} />
          </div>

          {/* Button Text Color */}
          <div className="space-y-3">
            <div><span className="text-sm font-bold text-gray-900 block">{tr('버튼 글자색', 'Button text color')}</span><span className="text-[11px] text-gray-400">{tr('글자색과 투명도를 별도로 조절합니다', 'Adjust text color and opacity separately')}</span></div>
            <ColorPickerPopover label={tr('버튼 글자색', 'Button text color')} value={buttonTextColor || '#000000'} opacity={buttonTextOpacity ?? 100} onChange={(color) => setDesignSettings({ buttonTextColor: color })} onOpacityChange={(nextOpacity) => setDesignSettings({ buttonTextColor: buttonTextColor || '#000000', buttonTextOpacity: nextOpacity })} suggested={['#000000', '#FFFFFF', '#111827', '#4B5563', '#7C3AED', '#DC2626']} />
          </div>

          <div className="space-y-4 rounded-2xl border border-gray-200 bg-gray-50/70 p-4">
            <div>
              <span className="block text-sm font-bold text-gray-900">{tr('버튼 테두리', 'Button border')}</span>
              <span className="text-[11px] text-gray-400">{tr('테두리 색상과 굵기를 조절합니다', 'Adjust border color and thickness')}</span>
            </div>
            <ColorPickerPopover
              label={tr('테두리 색상', 'Border color')}
              value={buttonBorderColor || buttonTextColor || '#111827'}
              opacity={100}
              onChange={(color) => setDesignSettings({ buttonBorderColor: color })}
              suggested={['#111827', '#FFFFFF', '#D1D5DB', '#7C3AED', '#EC4899', '#10B981']}
            />
            <label className="block space-y-2">
              <span className="flex items-center justify-between text-sm font-bold text-gray-900">
                <span>{tr('테두리 굵기', 'Border thickness')}</span>
                <span className="tabular-nums text-gray-500">{buttonBorderWidth ?? 0}px</span>
              </span>
              <input
                type="range"
                min="0"
                max="8"
                step="1"
                value={buttonBorderWidth ?? 0}
                onChange={(event) => setDesignSettings({ buttonBorderWidth: Number(event.target.value) })}
                className="w-full accent-black"
              />
            </label>
          </div>

        </div>
      </div>
    );
  }

  if (currentView === 'colors' || currentView === 'typography') {
    return (
      <div className={clsx("appearance-editor appearance-subview space-y-6 animate-fade-in pb-20 font-sans", currentView === 'colors' ? 'appearance-editor-colors' : 'appearance-editor-typography')}>
        <button 
          onClick={() => setCurrentView('main')}
          className="flex items-center gap-2 text-lg font-bold text-gray-900 hover:text-indigo-600 transition"
        >
          <ArrowLeft className="w-5 h-5" /> {currentView === 'colors' ? tr('배경', 'Background') : tr('글꼴', 'Typography')}
        </button>

        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100 space-y-6">
          {currentView === 'typography' && <>
          {/* Page font Modal Trigger */}
          <div className="flex items-center justify-between py-1">
            <span className="text-sm font-bold text-gray-900">{tr('페이지 글꼴', 'Page font')}</span>
            <button
              onClick={() => setActiveFontModal('page')}
              className="px-5 py-2.5 rounded-2xl bg-[#F7F7F5] border border-gray-200 text-sm font-bold text-gray-900 hover:bg-gray-200 hover:border-gray-300 transition-all shadow-xs cursor-pointer flex items-center gap-2"
            >
              <span style={{ fontFamily: `'${fontFamily}', sans-serif` }}>
                {fontFamily || 'Inter'}
              </span>
            </button>
          </div>

          {/* Title font Modal Trigger */}
          <div className="flex items-center justify-between py-1">
            <div>
              <span className="text-sm font-bold text-gray-900 block">{tr('제목 글꼴', 'Alternative title font')}</span>
              <span className="text-xs text-gray-400">{tr('기본적으로 페이지 글꼴을 따릅니다', 'Matches page font by default')}</span>
            </div>
            <button
              onClick={() => setActiveFontModal('title')}
              className="px-5 py-2.5 rounded-2xl bg-[#F7F7F5] border border-gray-200 text-sm font-bold text-gray-900 hover:bg-gray-200 hover:border-gray-300 transition-all shadow-xs cursor-pointer flex items-center gap-2"
            >
              <span style={{ fontFamily: titleFontFamily ? `'${titleFontFamily}', sans-serif` : `'${fontFamily}', sans-serif` }}>
                {titleFontFamily || 'Auto'}
              </span>
            </button>
          </div>

          {/* Page text size */}
          <div className="py-1">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <span className="block text-sm font-bold text-gray-900">{tr('글자 크기', 'Text size')}</span>
                <span className="text-xs text-gray-400">{tr('페이지 본문 글자 크기를 세밀하게 조절합니다', 'Fine-tune the page copy size')}</span>
              </div>
              <output className="min-w-14 rounded-xl bg-[#F7F7F5] px-3 py-1.5 text-center text-sm font-black text-gray-900">
                {currentTextScalePercent}%
              </output>
            </div>
            <div className="mb-2 grid grid-cols-3 gap-2 rounded-2xl bg-[#F7F7F5] p-1">
              {([
                { value: 'sm', percent: 90, ko: '작게', en: 'Small' },
                { value: 'md', percent: 100, ko: '중간', en: 'Medium' },
                { value: 'lg', percent: 115, ko: '크게', en: 'Large' },
              ] as const).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setDesignSettings({ textScale: option.value, textScalePercent: option.percent })}
                  aria-pressed={currentTextScalePercent === option.percent}
                  className={clsx(
                    'cursor-pointer rounded-xl py-2.5 text-sm font-bold transition-all',
                    currentTextScalePercent === option.percent
                      ? 'bg-white text-gray-900 shadow-xs ring-1 ring-gray-300'
                      : 'text-gray-500 hover:bg-white/70',
                  )}
                >
                  {tr(option.ko, option.en)}
                </button>
              ))}
            </div>
            <div className="rounded-2xl border border-gray-200 bg-[#F7F7F5] px-4 py-4">
              <input
                type="range"
                min="80"
                max="140"
                step="1"
                value={currentTextScalePercent}
                onInput={(event) => setDesignSettings({ textScalePercent: Number(event.currentTarget.value) })}
                aria-label={tr('글자 크기', 'Text size')}
                className="h-2 w-full cursor-pointer accent-black"
              />
              <div className="mt-2 flex justify-between text-[11px] font-bold text-gray-400" aria-hidden="true">
                <span>80%</span>
                <span>110%</span>
                <span>140%</span>
              </div>
            </div>
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setDesignSettings({ textScale: 'md', textScalePercent: 100 })}
                className="cursor-pointer rounded-xl px-3 py-1.5 text-xs font-bold text-gray-500 transition hover:bg-gray-100 hover:text-gray-900"
              >
                {tr('기본값으로', 'Reset to default')}
              </button>
            </div>
          </div>

          {/* Page text weight */}
          <div className="border-t border-gray-100 pt-6">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <span className="block text-sm font-bold text-gray-900">{tr('글자 굵기', 'Text weight')}</span>
                <span className="text-xs text-gray-400">{tr('페이지 전체 글자 굵기를 조절합니다', 'Adjust the weight of all page copy')}</span>
              </div>
              <output className="min-w-14 rounded-xl bg-[#F7F7F5] px-3 py-1.5 text-center text-sm font-black text-gray-900">
                {tr(
                  pageTextWeightOptions.find((option) => option.value === selectedPageTextWeight)?.ko || '보통',
                  pageTextWeightOptions.find((option) => option.value === selectedPageTextWeight)?.en || 'Regular',
                )}
              </output>
            </div>
            <div className="grid grid-cols-3 gap-2 rounded-2xl bg-[#F7F7F5] p-1.5">
              {pageTextWeightOptions.map((option) => {
                const isSelected = selectedPageTextWeight === option.value;
                return (
                  <button
                    key={option.ko}
                    type="button"
                    onClick={() => setDesignSettings({ pageTextWeight: option.value })}
                    aria-pressed={isSelected}
                    className={clsx(
                      'min-w-0 cursor-pointer rounded-xl px-2 py-2.5 text-gray-700 transition-all',
                      isSelected
                        ? 'bg-white text-gray-950 shadow-xs ring-1 ring-gray-300'
                        : 'hover:bg-white/70',
                    )}
                    style={{ fontWeight: option.value || 400 }}
                  >
                    <span className="block truncate text-xs">{tr(option.ko, option.en)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Modal Overlay */}
          {activeFontModal && createPortal(
            <div className="fixed inset-0 z-[30000] flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
              <div className="relative flex max-h-[85vh] w-full max-w-md flex-col rounded-[24px] border border-[#d8d2c7] bg-[#fffdf8] p-5 shadow-[0_22px_65px_rgba(0,0,0,0.30)] animate-in fade-in zoom-in-95 sm:p-6">
                
                {/* Modal Header */}
                <div className="flex items-center justify-between pb-4 border-b border-gray-100 mb-4 shrink-0 relative">
                  <h3 className="text-base font-bold text-gray-900 mx-auto">
                    {activeFontModal === 'page' ? tr('페이지 글꼴', 'Page font') : tr('제목 글꼴', 'Title font')}
                  </h3>
                  <button
                    onClick={() => setActiveFontModal(null)}
                    className="absolute right-0 top-0 w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-600 transition cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Scrollable Font Grid */}
                <div className="overflow-y-auto flex-1 pr-1 space-y-4">
                  {/* Title font Auto Option */}
                  {activeFontModal === 'title' && (
                    <button
                      onClick={() => {
                        setDesignSettings({ titleFontFamily: '' });
                        setActiveFontModal(null);
                      }}
                      className={clsx(
                        "w-full h-14 rounded-2xl flex items-center justify-center text-sm font-bold transition-all mb-3 cursor-pointer",
                        !titleFontFamily ? "border-2 border-black bg-[#F5F5F0]" : "bg-[#F7F7F5] hover:bg-gray-200 border border-transparent"
                      )}
                    >
                      {tr('자동 (페이지 글꼴과 동일)', 'Auto (same as page font)')}
                    </button>
                  )}

                  {/* Korean Fonts Section */}
                  <div>
                    <div className="mb-2 px-1 text-[11px] font-bold uppercase tracking-wider text-[#b45309]">
                      🇰🇷 한글 추천 폰트
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      {fonts.filter(f => f.category === 'korean').map((f) => {
                        const isSelected = activeFontModal === 'page' 
                          ? (fontFamily === f.font || fontFamily === f.id)
                          : (titleFontFamily === f.font);
                        const isLocked = !entitlements.canUseAdvancedDesign && isPremiumDesignFont(f.font);
                        return (
                          <button
                            key={f.id}
                            onClick={() => {
                              if (activeFontModal === 'page') {
                                setDesignSettings({ fontFamily: f.font });
                              } else {
                                setDesignSettings({ titleFontFamily: f.font });
                              }
                              setActiveFontModal(null);
                            }}
                            className={clsx(
                              "font-option-card h-14 px-3 rounded-2xl flex items-center justify-center text-sm transition-all relative overflow-hidden cursor-pointer",
                              isSelected 
                                ? "border-2 border-black bg-[#F5F5F0] shadow-xs font-bold text-gray-900" 
                                : "bg-[#F7F7F5] hover:bg-gray-200 text-gray-800 font-medium border border-transparent"
                            )}
                          >
                            <span className="truncate pr-1 mx-auto text-center" style={{ fontFamily: `'${f.font}', sans-serif` }}>
                              {f.name.split(' (')[0]}
                            </span>
                            {isLocked && <span className="design-premium-badge absolute right-2" aria-label={tr('유료 글꼴', 'Premium font')}><Zap aria-hidden="true" /></span>}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Global Fonts Section */}
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#ff5f35] mb-2 px-1">
                      🌐 글로벌 폰트
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      {fonts.filter(f => f.category !== 'korean').map((f) => {
                        const isSelected = activeFontModal === 'page' 
                          ? (fontFamily === f.font || fontFamily === f.id)
                          : (titleFontFamily === f.font);
                        const isLocked = !entitlements.canUseAdvancedDesign && isPremiumDesignFont(f.font);
                        return (
                          <button
                            key={f.id}
                            onClick={() => {
                              if (activeFontModal === 'page') {
                                setDesignSettings({ fontFamily: f.font });
                              } else {
                                setDesignSettings({ titleFontFamily: f.font });
                              }
                              setActiveFontModal(null);
                            }}
                            className={clsx(
                              "font-option-card h-14 px-3 rounded-2xl flex items-center justify-center text-sm transition-all relative overflow-hidden cursor-pointer",
                              isSelected 
                                ? "border-2 border-black bg-[#F5F5F0] shadow-xs font-bold text-gray-900" 
                                : "bg-[#F7F7F5] hover:bg-gray-200 text-gray-800 font-medium border border-transparent"
                            )}
                          >
                            <span className="truncate pr-1 mx-auto text-center" style={{ fontFamily: `'${f.font}', sans-serif` }}>
                              {f.name}
                            </span>
                            {isLocked && <span className="design-premium-badge absolute right-2" aria-label={tr('유료 글꼴', 'Premium font')}><Zap aria-hidden="true" /></span>}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                </div>
              </div>
            </div>,
            document.body,
          )}

          <hr className="border-gray-100" />

          {/* Page Text Color */}
          <div className="space-y-2">
            <span className="text-xs font-bold text-gray-700">{tr('페이지 글자색', 'Page text color')}</span>
            <ColorPickerPopover
              label={tr('페이지 글자색', 'Page text color')}
              value={pageTextColor || selectedPreset.pageTextColor}
              opacity={pageTextOpacity ?? 100}
              onChange={(color) => setDesignSettings({ pageTextColor: color })}
              onOpacityChange={(opacity) => setDesignSettings({ pageTextColor: pageTextColor || '#000000', pageTextOpacity: opacity })}
              suggested={['#000000', '#FFFFFF', '#111827', '#4B5563', '#7C3AED', '#DC2626']}
            />
          </div>

          </>}

          {currentView === 'colors' && <>
          <div className="space-y-3">
            <div><h3 className="text-sm font-black text-gray-900">{tr('배경 스타일', 'Background style')}</h3><p className="mt-1 text-[11px] font-medium text-gray-400">{tr('단색, 그라데이션, 벽지, 이미지 또는 영상을 선택하세요.', 'Choose a color, gradient, wallpaper, image, or video.')}</p></div>
            <div className="grid grid-cols-5 gap-2">
              {([
                ['fill', tr('단색', 'Fill'), <Palette key="fill" className="h-5 w-5" />],
                ['gradient', tr('그라데이션', 'Gradient'), <Layers key="gradient" className="h-5 w-5" />],
                ['pattern', tr('벽지', 'Wallpaper'), <Grid3X3 key="pattern" className="h-5 w-5" />],
                ['image', tr('이미지', 'Image'), <ImageIcon key="image" className="h-5 w-5" />],
                ['video', tr('영상', 'Video'), <Video key="video" className="h-5 w-5" />],
              ] as const).map(([style, label, icon]) => {
                const isPaidFeature = style === 'pattern' || style === 'image' || style === 'video';
                const activeStyle = backgroundStyle || (backgroundVideoUrl ? 'video' : backgroundImageUrl ? 'image' : 'fill');
                return <button key={style} type="button" onClick={() => {
                  if (isPaidFeature && !entitlements.canUseAdvancedDesign) {
                    alert(tr('벽지, 이미지, 영상 배경은 크리에이터 플랜부터 사용할 수 있습니다.', 'Wallpaper, image, and video backgrounds require Creator.'));
                    return;
                  }
                  setDesignSettings({ backgroundStyle: style });
                }} className={clsx('relative flex min-h-20 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 p-2 text-[10px] font-black transition', activeStyle === style ? 'border-black bg-gray-50 shadow-sm' : 'border-gray-200 bg-white hover:border-gray-400')}>
                  {icon}<span>{label}</span>
                  {isPaidFeature && <span className="design-premium-badge absolute right-1.5 top-1.5" aria-label={tr('크리에이터 기능', 'Creator feature')}><Zap aria-hidden="true" /></span>}
                </button>;
              })}
            </div>
          </div>

          {(backgroundStyle || 'fill') === 'fill' && <div className="space-y-2">
            <span className="text-xs font-bold text-gray-700">{tr('배경 색상', 'Background color')}</span>
            <ColorPickerPopover label={tr('배경 색상', 'Background color')} value={templateType === 'color' ? templateValue : selectedPreset.backgroundColor} opacity={backgroundOpacity ?? 100} onChange={(color) => { setTemplate('color', color); setDesignSettings({ backgroundStyle: 'fill' }); }} onOpacityChange={(opacity) => setDesignSettings({ backgroundOpacity: opacity })} suggested={['#FAF9F6', '#FFFFFF', '#FDEBDB', '#022B49', '#000000', '#C9CBEE']} />
          </div>}

          {backgroundStyle === 'gradient' && <div className="space-y-2"><span className="text-xs font-bold text-gray-700">{tr('그라데이션 선택', 'Choose a gradient')}</span><div className="grid grid-cols-5 gap-2">{backgroundGradients.map((item) => <button key={item.id} type="button" onClick={() => setDesignSettings({ backgroundStyle: 'gradient', backgroundGradient: item.id })} className={clsx('overflow-hidden rounded-2xl border-2 bg-white p-1.5 text-[10px] font-black', (backgroundGradient || 'sunset') === item.id ? 'border-black' : 'border-gray-200')}><span className="mb-1.5 block aspect-square rounded-xl" style={{ backgroundImage: item.value }} /><span>{item.label}</span></button>)}</div></div>}

          {backgroundStyle === 'pattern' && <div className="space-y-5">
            <div className="space-y-2">
              <span className="text-xs font-bold text-gray-700">{tr('패턴 색상', 'Pattern color')}</span>
              <ColorPickerPopover
                label={tr('패턴 색상', 'Pattern color')}
                value={selectedPatternColor}
                opacity={backgroundOpacity ?? 100}
                onChange={(color) => setDesignSettings({ backgroundStyle: 'pattern', backgroundPatternColor: color })}
                onOpacityChange={(opacity) => setDesignSettings({ backgroundOpacity: opacity })}
                suggested={['#912222', '#F472B6', '#0F766E', '#2563EB', '#7C3AED', '#111827']}
              />
            </div>
            <div className="space-y-2">
              <span className="text-xs font-bold text-gray-700">{tr('벽지 선택', 'Choose a wallpaper')}</span>
              <div className="grid grid-cols-5 gap-2">{backgroundPatterns.map((item) => <button key={item.id} type="button" onClick={() => setDesignSettings({ backgroundStyle: 'pattern', backgroundPattern: item.id })} className={clsx('overflow-hidden rounded-2xl border-2 bg-white p-1.5 text-[10px] font-black', (backgroundPattern || 'dots') === item.id ? 'border-black' : 'border-gray-200')}><span className="mb-1.5 block aspect-square rounded-xl" style={getBackgroundPatternStyle(item.id, selectedPatternColor)} /><span>{item.label}</span></button>)}</div>
            </div>
          </div>}

          {backgroundStyle === 'image' && <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setDesignSettings({ backgroundStyle: 'image', backgroundImageUrl: SAMPLE_BACKGROUND_IMAGE_URL, backgroundImageFit: 'cover' })} className={clsx('overflow-hidden rounded-2xl border-2 bg-white p-1.5 text-[10px] font-black', backgroundImageUrl === SAMPLE_BACKGROUND_IMAGE_URL ? 'border-black' : 'border-gray-200')}><img src={SAMPLE_BACKGROUND_IMAGE_URL} alt="" className="aspect-video w-full rounded-xl object-cover" /><span className="mt-2 block">{tr('기본 샘플', 'Sample')}</span></button>
              <button type="button" onClick={() => backgroundImageInputRef.current?.click()} className="flex min-h-24 flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-gray-300 bg-gray-50 text-[10px] font-black hover:border-black"><ImageIcon className="h-5 w-5" /><span>{tr('내 이미지 업로드', 'Upload image')}</span><small className="font-bold text-gray-400">JPG · PNG · WebP · 5MB</small></button>
            </div>
            {backgroundImageUrl && <div className="overflow-hidden rounded-2xl border-2 border-[#171714] bg-[#f4f1e8]"><div className="relative aspect-video overflow-hidden"><img src={backgroundImageUrl} alt="" className={clsx('h-full w-full', backgroundImageFit === 'contain' ? 'object-contain' : backgroundImageFit === 'tile' ? 'object-none' : 'object-cover')} /><button type="button" onClick={() => setDesignSettings({ backgroundImageUrl: '' })} className="absolute right-3 top-3 rounded-full border-2 border-black bg-[#ff5f35] px-3 py-2 text-[10px] font-black">{tr('제거', 'Remove')}</button></div><div className="grid grid-cols-3 gap-1 border-t-2 border-black bg-white p-2">{(['cover','contain','tile'] as const).map((fit) => <button key={fit} type="button" onClick={() => setDesignSettings({ backgroundImageFit: fit })} className={clsx('rounded-xl py-2 text-[10px] font-black', (backgroundImageFit || 'cover') === fit ? 'bg-black text-white' : 'text-gray-500')}>{fit === 'cover' ? tr('채우기','Cover') : fit === 'contain' ? tr('전체 보기','Contain') : tr('반복','Tile')}</button>)}</div></div>}
          </div>}

          {backgroundStyle === 'video' && <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setDesignSettings({ backgroundStyle: 'video', backgroundVideoUrl: SAMPLE_BACKGROUND_VIDEO_URL })} className={clsx('overflow-hidden rounded-2xl border-2 bg-white p-1.5 text-[10px] font-black', backgroundVideoUrl === SAMPLE_BACKGROUND_VIDEO_URL ? 'border-black' : 'border-gray-200')}><video src={SAMPLE_BACKGROUND_VIDEO_URL} muted autoPlay loop playsInline className="aspect-video w-full rounded-xl object-cover" /><span className="mt-2 block">{tr('기본 샘플', 'Sample')}</span></button>
              <button type="button" onClick={() => backgroundVideoInputRef.current?.click()} className="flex min-h-24 flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-gray-300 bg-gray-50 text-[10px] font-black hover:border-black"><Video className="h-5 w-5" /><span>{tr('내 영상 업로드', 'Upload video')}</span><small className="font-bold text-gray-400">MP4 · WebM · 15MB</small></button>
            </div>
            {backgroundVideoUrl && <div className="overflow-hidden rounded-2xl border-2 border-black bg-black"><div className="relative aspect-video overflow-hidden"><video src={backgroundVideoUrl} muted autoPlay loop playsInline className="h-full w-full object-cover" style={{ filter: `blur(${backgroundVideoBlur ?? 0}px)`, transform: `scale(${1 + (backgroundVideoBlur ?? 0) / 160})` }} /><button type="button" onClick={() => setDesignSettings({ backgroundVideoUrl: '' })} className="absolute right-3 top-3 rounded-full border-2 border-black bg-[#ff5f35] px-3 py-2 text-[10px] font-black">{tr('제거', 'Remove')}</button></div><div className="space-y-2 border-t-2 border-black bg-white px-3 py-3"><div className="flex items-center justify-between text-[10px] font-black"><span>{tr('영상 블러', 'Video blur')}</span><span>{backgroundVideoBlur ?? 0}px</span></div><input type="range" min="0" max="20" step="1" value={backgroundVideoBlur ?? 0} onInput={(event) => setDesignSettings({ backgroundVideoBlur: Number(event.currentTarget.value) })} aria-label={tr('영상 블러 강도', 'Video blur intensity')} className="w-full accent-black" /><p className="text-[10px] font-bold text-gray-400">MP4 · WebM · {tr('최대 15MB · 무음 자동 반복', 'Up to 15MB · muted autoplay loop')}</p></div></div>}
          </div>}

          {uploadingBackground && <div className="flex min-h-28 items-center justify-center rounded-2xl bg-gray-50"><LoaderCircle className="h-6 w-6 animate-spin text-gray-400" /></div>}
          <input ref={backgroundImageInputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={handleBackgroundImageUpload} disabled={Boolean(uploadingBackground)} className="hidden" />
          <input ref={backgroundVideoInputRef} type="file" accept="video/mp4,video/webm" onChange={handleBackgroundVideoUpload} disabled={Boolean(uploadingBackground)} className="hidden" />
          </>}
        </div>
      </div>
    );
  }

  if (currentView === 'stickers') {
    return (
      <div className="appearance-editor appearance-subview appearance-editor-stickers space-y-6 animate-fade-in pb-20 font-sans">
        <button 
          onClick={() => setCurrentView('main')}
          className="flex items-center gap-2 text-lg font-bold text-gray-900 hover:text-indigo-600 transition"
        >
          <ArrowLeft className="w-5 h-5" /> {tr('스티커', 'Stickers')}
        </button>

        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100 space-y-6">
          <div>
            <h3 className="text-sm font-bold text-gray-900 mb-1">{tr('페이지 꾸미기', 'Decorate your page')}</h3>
            <p className="text-xs text-gray-400">{tr('드래그로 이동하고, PC에서는 모서리 핸들을 끌거나 모바일에서는 두 손가락으로 크기를 조절하세요.', 'Drag to move. Resize with the corner handle on desktop or pinch with two fingers on mobile.')}</p>
          </div>

          <div className="grid grid-cols-4 sm:grid-cols-5 gap-4">
            {stickers.map((s) => {
              const isSelected = s.id === '' ? activeStickers.length === 0 : activeStickers.some((item) => item.value === s.emoji);
              return (
                <button
                  key={s.id}
                  onClick={() => s.id === '' ? clearAllStickers() : addSticker(s.emoji)}
                  disabled={s.id !== '' && activeStickers.length >= maxPageStickers}
                  className={clsx(
                    "flex flex-col items-center justify-center p-3 rounded-2xl border-2 transition-all gap-1 aspect-square",
                    isSelected ? "border-black bg-gray-50 ring-2 ring-black scale-105" : "border-gray-200 hover:bg-gray-50",
                    s.id !== '' && activeStickers.length >= maxPageStickers && "cursor-not-allowed opacity-45"
                  )}
                >
                  {s.id === '' ? <span className="flex h-12 w-12 items-center justify-center rounded-full bg-gray-100 text-gray-400 sm:h-16 sm:w-16"><X className="h-6 w-6" /></span> : <img src={s.emoji} alt="" className="h-12 w-12 object-contain sm:h-16 sm:w-16" />}
                  <span className="text-[10px] font-bold text-gray-600">{stickerLabel(s.id, s.label)}</span>
                </button>
              );
            })}
          </div>
          {activeStickers.length > 0 && <button type="button" onClick={() => setDesignSettings({ stickers: activeStickers.map((item) => ({ ...item, x: DEFAULT_STICKER_X, y: DEFAULT_STICKER_Y })) })} className="w-full rounded-2xl border border-gray-200 py-3 text-xs font-black text-gray-700 transition hover:bg-gray-50">{tr('전체 위치 초기화', 'Reset all positions')}</button>}
          <div className="border-t border-gray-100 pt-5">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div><h3 className="text-sm font-black text-gray-900">{tr('움직이는 스티커', 'Animated stickers')}</h3><p className="mt-1 text-xs font-medium text-gray-400">{maxAnimatedStickers === 0 ? tr('크리에이터 플랜부터 사용할 수 있습니다.', 'Available from Creator.') : tr(`현재 플랜에서 최대 ${maxAnimatedStickers}개까지 추가할 수 있습니다.`, `Add up to ${maxAnimatedStickers} on your plan.`)}</p></div>
              {!entitlements.canUseAnimatedStickers && <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#171714] bg-[#d9ff67] px-2 py-1 text-[9px] font-black"><Zap className="h-3 w-3" /> {tr('크리에이터', 'Creator')}</span>}
            </div>
            <GiphyPicker kind="stickers" onSelect={(url) => addSticker(url, true)} />
          </div>
        </div>
      </div>
    );
  }

  // Main Design Menu Overview (Screenshot 1)
  return (
    <div className="appearance-editor appearance-editor-main animate-fade-in pb-20 font-sans">
      <div className="appearance-settings-list space-y-3">
        <button
          type="button"
          onClick={() => setCurrentView('profile')}
          className="group flex min-h-[72px] w-full cursor-pointer items-center justify-between rounded-2xl border border-gray-200 bg-white p-4 text-left shadow-xs transition-all hover:-translate-y-0.5 hover:border-gray-400 hover:shadow-md"
        >
          <div className="flex min-w-0 items-center gap-4">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-gray-200 bg-gray-100 shadow-xs">
            {profile.avatarUrl ? <img src={profile.avatarUrl} alt="" className="h-full w-full object-cover" /> : <UserRound className="h-5 w-5 text-gray-500" />}
            </div>
            <span className="truncate text-sm font-bold text-gray-900">{tr('프로필', 'Profile')}</span>
          </div>
          <div className="flex min-w-0 shrink-0 items-center gap-2 pl-3 text-xs font-semibold text-gray-500 group-hover:text-black">
            <span className="max-w-28 truncate">{profile.name || profile.username || tr('설정', 'Edit')}</span><ChevronRight className="h-4 w-4 shrink-0" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => setCurrentView('theme')}
          className="group flex min-h-[72px] w-full cursor-pointer items-center justify-between rounded-2xl border border-gray-200 bg-white p-4 text-left shadow-xs transition-all hover:-translate-y-0.5 hover:border-gray-400 hover:shadow-md"
        >
          <div className="flex min-w-0 items-center gap-4">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-gray-200 bg-gradient-to-tr from-amber-200 via-pink-200 to-indigo-200 text-sm font-bold shadow-xs">Aa</div>
            <span className="truncate text-sm font-bold text-gray-900">{tr('테마', 'Theme')}</span>
          </div>
          <div className="flex min-w-0 shrink-0 items-center gap-2 pl-3 text-xs font-semibold text-gray-500 group-hover:text-black">
            <span className="max-w-28 truncate">{templateType === 'preset' ? (language === 'ko' ? selectedThemeName?.nameKo : selectedThemeName?.nameEn) : tr('사용자 지정', 'Custom')}</span><ChevronRight className="h-4 w-4 shrink-0" />
          </div>
        </button>

        <button type="button" onClick={() => setCurrentView('colors')} className="group flex min-h-[72px] w-full cursor-pointer items-center justify-between rounded-2xl border border-gray-200 bg-white p-4 text-left shadow-xs transition-all hover:-translate-y-0.5 hover:border-gray-400 hover:shadow-md">
            <div className="flex items-center gap-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-200 bg-amber-100"><ImageIcon className="h-5 w-5 text-amber-700" /></div>
              <span className="font-bold text-sm text-gray-900">{tr('배경', 'Background')}</span>
            </div>
            <div className="flex shrink-0 items-center gap-2 pl-3 text-xs font-semibold text-gray-500 group-hover:text-black"><span className="h-4 w-4 rounded-full border border-black/10" style={{ backgroundColor: templateType === 'color' ? templateValue : selectedPreset.backgroundColor }} /><ChevronRight className="h-4 w-4 shrink-0" /></div>
        </button>

        <button type="button" onClick={() => setCurrentView('typography')} className="group flex min-h-[72px] w-full cursor-pointer items-center justify-between rounded-2xl border border-gray-200 bg-white p-4 text-left shadow-xs transition-all hover:-translate-y-0.5 hover:border-gray-400 hover:shadow-md">
            <div className="flex items-center gap-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-100"><Type className="h-5 w-5 text-slate-700" /></div>
              <span className="font-bold text-sm text-gray-900">{tr('글꼴', 'Typography')}</span>
            </div>
            <div className="flex shrink-0 items-center gap-2 pl-3 text-xs font-semibold text-gray-500 group-hover:text-black"><span className="max-w-24 truncate">{fontFamily.toUpperCase()}</span><ChevronRight className="h-4 w-4 shrink-0" /></div>
        </button>

        <button type="button" onClick={() => setCurrentView('buttons')} className="group flex min-h-[72px] w-full cursor-pointer items-center justify-between rounded-2xl border border-gray-200 bg-white p-4 text-left shadow-xs transition-all hover:-translate-y-0.5 hover:border-gray-400 hover:shadow-md">
            <div className="flex items-center gap-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-indigo-200 bg-indigo-100"><Square className="h-5 w-5 text-indigo-700" /></div>
              <span className="font-bold text-sm text-gray-900">{tr('버튼', 'Buttons')}</span>
            </div>
            <div className="flex shrink-0 items-center gap-2 pl-3 text-xs font-semibold capitalize text-gray-500 group-hover:text-black"><span>{buttonStyleLabel}</span><ChevronRight className="h-4 w-4 shrink-0" /></div>
        </button>

        <button type="button" onClick={() => setCurrentView('stickers')} className="group flex min-h-[72px] w-full cursor-pointer items-center justify-between rounded-2xl border border-gray-200 bg-white p-4 text-left shadow-xs transition-all hover:-translate-y-0.5 hover:border-gray-400 hover:shadow-md">
            <div className="flex items-center gap-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-pink-200 bg-pink-100"><Smile className="h-5 w-5 text-pink-600" /></div>
              <span className="font-bold text-sm text-gray-900">{tr('스티커', 'Stickers')}</span>
            </div>
            <div className="flex shrink-0 items-center gap-2 pl-3 text-xs font-semibold text-gray-500 group-hover:text-black"><span>{activeStickers.length ? tr(`${activeStickers.length}개`, `${activeStickers.length} added`) : tr('꾸미기', 'Decorate')}</span><ChevronRight className="h-4 w-4 shrink-0" /></div>
        </button>
      </div>
    </div>
  );
};

export default AppearanceEditor;
