/**
 * The Tides mark's geometry, shared by <BrandMark>, the generated icons
 * (`scripts/brand/render-icons.tsx`), the Open Graph image and the static
 * `public/icons/mark.svg` (a test keeps that file in step with this one).
 *
 * A wave that turns into a rising line, on a 40×40 grid.
 */
export const MARK_SIZE = 40;
/** Corner radius of the squircle the mark sits in. */
export const MARK_RADIUS = 12;
export const MARK_STROKE = 3.2;
export const MARK_PATHS = [
  "M8 25c3.2 0 4.4-4 7.6-4s4.4 4 7.6 4c2.6 0 4-2.4 5.6-6.2L32 12",
  "M27 12h5v5",
] as const;

/** Vertical centre of the glyph's strokes (they sit a little high in the tile). */
const GLYPH_CENTER_Y = 18.5;

/** The dark theme's colours, for files that can't read CSS variables. */
export const MARK_COLORS = { brand: "#5ceadd", ink: "#04201e", abyss: "#050b16" } as const;

/**
 * The mark as a standalone SVG document. `tile: false` draws the glyph alone
 * over a full-bleed fill (maskable and Apple icons, which the OS crops),
 * centred and scaled by `glyph`.
 */
export function markSvg({
  tile = true,
  glyph = 1,
  colors = MARK_COLORS,
}: {
  tile?: boolean;
  glyph?: number;
  colors?: { brand: string; ink: string };
} = {}): string {
  const half = MARK_SIZE / 2;
  const background = tile
    ? `<rect width="${MARK_SIZE}" height="${MARK_SIZE}" rx="${MARK_RADIUS}" fill="${colors.brand}"/>`
    : `<rect width="${MARK_SIZE}" height="${MARK_SIZE}" fill="${colors.brand}"/>`;
  const paths = MARK_PATHS.map(
    (d) =>
      `<path d="${d}" fill="none" stroke="${colors.ink}" stroke-width="${MARK_STROKE}" stroke-linecap="round" stroke-linejoin="round"/>`,
  ).join("");
  const body =
    glyph === 1
      ? paths
      : `<g transform="translate(${half} ${half}) scale(${glyph}) translate(${-half} ${-(tile ? half : GLYPH_CENTER_Y)})">${paths}</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${MARK_SIZE} ${MARK_SIZE}"><title>Financial Coach</title>${background}${body}</svg>\n`;
}
