import { designFonts, SELF_HOSTED_DESIGN_FONTS } from '../domain/designFonts';

const loadedFonts = new Set<string>();

const SYSTEM_FONTS = new Set([
  '', 'sans', 'serif', 'mono', 'sans-serif', 'serif', 'monospace',
  'system-ui', 'Arial',
  ...SELF_HOSTED_DESIGN_FONTS,
]);

// Axes for families whose Google Fonts entry publishes no 400 weight, read off
// the font catalogue itself: requesting one of those without an axis returns
// HTTP 400, and because every pending family shares a single stylesheet request,
// one bad family would take the whole batch down with it.
const GOOGLE_FONT_AXES: Record<string, string> = Object.fromEntries(
  designFonts.filter((option) => option.googleAxis).map((option) => [option.font, option.googleAxis!]),
);

const toFamilyParam = (font: string) => {
  const name = encodeURIComponent(font).replace(/%20/g, '+');
  const axis = GOOGLE_FONT_AXES[font];
  return `family=${name}${axis ? `:${axis}` : ''}`;
};

/**
 * Load every family in one stylesheet request. The font picker previews each
 * option in its own typeface, so it needs the whole list at once -- issuing one
 * <link> per family would mean dozens of round trips when the sheet opens.
 */
export const ensureDesignFontsLoaded = (fontFamilies: (string | undefined)[]) => {
  if (typeof document === 'undefined') return;
  const pending = [...new Set(fontFamilies.map((font) => font?.trim() || ''))]
    .filter((font) => font && !SYSTEM_FONTS.has(font) && !loadedFonts.has(font));
  if (pending.length === 0) return;

  pending.forEach((font) => loadedFonts.add(font));
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  // Request one face per family. Browsers synthesize heavier UI weights when a
  // family does not publish them, which keeps a chosen font from turning into
  // six blocking downloads on mobile.
  link.href = `https://fonts.googleapis.com/css2?${pending.map(toFamilyParam).join('&')}&display=swap`;
  link.dataset.linkzipFont = pending.join(',');
  document.head.appendChild(link);
};

export const ensureDesignFontLoaded = (fontFamily: string | undefined) => {
  ensureDesignFontsLoaded([fontFamily]);
};
