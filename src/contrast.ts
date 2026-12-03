// Channels are 0..1 (as Figma returns them).
function linearize(c: number): number {
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function luminance(c: { r: number; g: number; b: number }): number {
  return 0.2126 * linearize(c.r) + 0.7152 * linearize(c.g) + 0.0722 * linearize(c.b);
}

/**
 * Composite a (possibly translucent) foreground color over an opaque background
 * using straight alpha-over. Returns an opaque color. Used so a fill at, say,
 * 40% opacity is blended against what's behind it before contrast is measured,
 * instead of being treated as a fully solid background.
 */
export function compositeOver(
  fg: { r: number; g: number; b: number },
  fgAlpha: number,
  bg: { r: number; g: number; b: number },
): { r: number; g: number; b: number } {
  const a = Math.min(1, Math.max(0, fgAlpha));
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
  };
}

/** WCAG contrast ratio between two colors (1..21). */
export function contrastRatio(
  a: { r: number; g: number; b: number },
  b: { r: number; g: number; b: number },
): number {
  const la = luminance(a);
  const lb = luminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Large text per WCAG: ≥ 24px, or ≥ 18.66px when bold (weight ≥ 700).
 * AA threshold is 3:1 for large text, 4.5:1 otherwise.
 */
export function isLargeText(fontSize?: number, fontWeight?: number): boolean {
  if (!fontSize) return false;
  if (fontSize >= 24) return true;
  return fontSize >= 18.66 && (fontWeight ?? 400) >= 700;
}

export function passesAA(ratio: number, largeText: boolean): boolean {
  return ratio >= (largeText ? 3 : 4.5);
}
