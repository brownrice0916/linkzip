import type { AnnouncementBannerSettings } from '../store/useStore';

export const DEFAULT_ANNOUNCEMENT_BANNER: AnnouncementBannerSettings = {
  enabled: false,
  text: '',
  backgroundColor: '#314D91',
  textColor: '#FFD1E8',
  speed: 'normal',
  durationSeconds: 16,
};

export const ANNOUNCEMENT_BANNER_DURATION: Record<AnnouncementBannerSettings['speed'], number> = {
  slow: 24,
  normal: 16,
  fast: 10,
};

export const ANNOUNCEMENT_BANNER_MIN_DURATION_SECONDS = 8;
export const ANNOUNCEMENT_BANNER_MAX_DURATION_SECONDS = 60;

const clampAnnouncementBannerDuration = (value: number): number => Math.min(
  ANNOUNCEMENT_BANNER_MAX_DURATION_SECONDS,
  Math.max(ANNOUNCEMENT_BANNER_MIN_DURATION_SECONDS, Math.round(value)),
);

type AnnouncementBannerDurationInput =
  | AnnouncementBannerSettings['speed']
  | Pick<AnnouncementBannerSettings, 'speed' | 'durationSeconds'>
  | undefined;

export const getAnnouncementBannerDuration = (
  input: AnnouncementBannerDurationInput,
): number => {
  if (typeof input === 'object' && input !== null) {
    if (Number.isFinite(input.durationSeconds)) {
      return clampAnnouncementBannerDuration(Number(input.durationSeconds));
    }
    return ANNOUNCEMENT_BANNER_DURATION[input.speed || 'normal'];
  }
  return ANNOUNCEMENT_BANNER_DURATION[input || 'normal'];
};

export const announcementDurationToSliderValue = (durationSeconds: number): number =>
  ANNOUNCEMENT_BANNER_MIN_DURATION_SECONDS + ANNOUNCEMENT_BANNER_MAX_DURATION_SECONDS
  - clampAnnouncementBannerDuration(durationSeconds);

export const announcementSliderValueToDuration = (sliderValue: number): number =>
  clampAnnouncementBannerDuration(
    ANNOUNCEMENT_BANNER_MIN_DURATION_SECONDS + ANNOUNCEMENT_BANNER_MAX_DURATION_SECONDS
    - sliderValue,
  );

export const getAnnouncementBannerSettings = (
  settings: AnnouncementBannerSettings | undefined,
): AnnouncementBannerSettings => {
  const merged = {
    ...DEFAULT_ANNOUNCEMENT_BANNER,
    ...settings,
  };
  return {
    ...merged,
    durationSeconds: getAnnouncementBannerDuration(settings),
  };
};

export const shouldShowAnnouncementBanner = (
  settings: AnnouncementBannerSettings | undefined,
): boolean => Boolean(settings?.enabled && settings.text.trim());
