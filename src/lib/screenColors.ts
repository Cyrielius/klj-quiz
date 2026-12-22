/** Per-quiz colours for the beamer screens (never for PDF slides). */

export const DEFAULT_SCREEN_BG = '#db0000';
export const DEFAULT_SCREEN_TEXT = '#ffffff';
/** WCAG AA for large text; beamer text is almost always large and bold. */
export const MIN_SCREEN_CONTRAST = 3;

const HEX6 = /^#[0-9a-f]{6}$/i;
const HEX3 = /^#[0-9a-f]{3}$/i;

export function normalizeScreenColor(value: string | null | undefined, fallback: string): string {
  const raw = (value ?? '').trim();
  if (HEX6.test(raw)) return raw.toLowerCase();
  if (HEX3.test(raw)) return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`.toLowerCase();
  return fallback.toLowerCase();
}

function luminance(hex: string): number {
  const clean = normalizeScreenColor(hex, DEFAULT_SCREEN_BG);
  const channels = [1, 3, 5].map((i) => parseInt(clean.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  const high = Math.max(la, lb);
  const low = Math.min(la, lb);
  return (high + 0.05) / (low + 0.05);
}

/** Black or white, whichever reads best on this background. */
export function readableTextColor(bg: string): string {
  return contrastRatio(bg, '#ffffff') >= contrastRatio(bg, '#1b1b1b') ? '#ffffff' : '#1b1b1b';
}

export function rgbChannels(hex: string): string {
  const clean = normalizeScreenColor(hex, DEFAULT_SCREEN_BG);
  return [1, 3, 5].map((i) => parseInt(clean.slice(i, i + 2), 16)).join(', ');
}

export interface ScreenTheme {
  bg: string;
  text: string;
  /** Colour for accents on the white panels/cards: the background if it reads well, otherwise dark ink. */
  accent: string;
  /** Readable text colour on top of an accent-coloured badge. */
  accentText: string;
  bgRgb: string;
  textRgb: string;
  /** True when the requested text colour had too little contrast and was replaced by black/white. */
  textAdjusted: boolean;
  /** Contrast ratio of the requested background and text colours. */
  contrast: number;
  /** Contrast ratio that is actually shown (after a readability correction, if any). */
  effectiveContrast: number;
}

export function resolveScreenTheme(bgInput?: string | null, textInput?: string | null, autoContrast = true): ScreenTheme {
  const bg = normalizeScreenColor(bgInput, DEFAULT_SCREEN_BG);
  const requestedText = normalizeScreenColor(textInput, DEFAULT_SCREEN_TEXT);
  const contrast = contrastRatio(bg, requestedText);
  const textAdjusted = autoContrast && contrast < MIN_SCREEN_CONTRAST;
  const text = textAdjusted ? readableTextColor(bg) : requestedText;
  const accent = contrastRatio(bg, '#ffffff') >= MIN_SCREEN_CONTRAST ? bg : '#1b1b1b';
  const accentText = contrastRatio(accent, '#ffffff') >= MIN_SCREEN_CONTRAST ? '#ffffff' : '#1b1b1b';
  return {
    bg,
    text,
    accent,
    accentText,
    bgRgb: rgbChannels(bg),
    textRgb: rgbChannels(text),
    textAdjusted,
    contrast,
    effectiveContrast: contrastRatio(bg, text),
  };
}
