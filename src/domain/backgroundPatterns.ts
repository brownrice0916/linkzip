import type { CSSProperties } from 'react';

export type BackgroundPatternId = 'dots' | 'grid' | 'waves' | 'checker' | 'sprinkles';

const parseHex = (color: string) => {
  const match = color.trim().match(/^#([0-9a-f]{6})$/i);
  if (!match) return null;
  const value = match[1];
  return {
    red: parseInt(value.slice(0, 2), 16),
    green: parseInt(value.slice(2, 4), 16),
    blue: parseInt(value.slice(4, 6), 16),
  };
};

const mixChannel = (value: number, target: number, amount: number) => Math.round(value + (target - value) * amount);

export const derivePatternBackgroundColor = (patternColor: string) => {
  const rgb = parseHex(patternColor);
  if (!rgb) return '#F4F1F8';
  const luminance = (0.2126 * rgb.red + 0.7152 * rgb.green + 0.0722 * rgb.blue) / 255;
  const target = luminance > 0.88 ? 0 : 255;
  const amount = luminance > 0.88 ? 0.09 : 0.88;
  return `#${[rgb.red, rgb.green, rgb.blue]
    .map((value) => mixChannel(value, target, amount).toString(16).padStart(2, '0'))
    .join('')}`.toUpperCase();
};

const patternColors = (patternColor: string) => {
  const rgb = parseHex(patternColor);
  if (!rgb) return { primary: patternColor, secondary: 'rgba(124, 58, 237, 0.7)' };
  return {
    primary: `rgba(${rgb.red}, ${rgb.green}, ${rgb.blue}, 0.72)`,
    secondary: `rgba(${rgb.blue}, ${rgb.red}, ${rgb.green}, 0.58)`,
  };
};

export const getBackgroundPatternStyle = (pattern: BackgroundPatternId | string, patternColor: string): CSSProperties => {
  const { primary, secondary } = patternColors(patternColor);
  const shared: CSSProperties = { backgroundColor: derivePatternBackgroundColor(patternColor) };

  switch (pattern) {
    case 'grid':
      return { ...shared, backgroundImage: `linear-gradient(${primary} 1px, transparent 1px), linear-gradient(90deg, ${primary} 1px, transparent 1px)`, backgroundSize: '20px 20px' };
    case 'waves':
      return { ...shared, backgroundImage: `radial-gradient(ellipse at 50% 100%, transparent 55%, ${primary} 57%, transparent 60%)`, backgroundSize: '34px 22px' };
    case 'checker':
      return { ...shared, backgroundImage: `linear-gradient(45deg, ${primary} 25%, transparent 25%, transparent 75%, ${primary} 75%), linear-gradient(45deg, ${primary} 25%, transparent 25%, transparent 75%, ${primary} 75%)`, backgroundPosition: '0 0, 12px 12px', backgroundSize: '24px 24px' };
    case 'sprinkles':
      return { ...shared, backgroundImage: `repeating-linear-gradient(125deg, transparent 0 16px, ${primary} 17px 19px, transparent 20px 34px), repeating-linear-gradient(35deg, transparent 0 22px, ${secondary} 23px 25px, transparent 26px 40px)` };
    case 'dots':
    default:
      return { ...shared, backgroundImage: `radial-gradient(${primary} 1.8px, transparent 1.8px)`, backgroundSize: '18px 18px' };
  }
};
