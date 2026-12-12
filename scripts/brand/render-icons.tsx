/**
 * Renders the app's icons from the Tides mark, with `next/og` (Satori and
 * Resvg), so they match <BrandMark> exactly. Run in the dev container after
 * changing `src/components/brand/mark-geometry.ts`:
 *
 *   pnpm exec tsx scripts/brand/render-icons.tsx
 *
 * Writes, all committed:
 * - public/icons/mark.svg            the mark, also the SVG favicon
 * - public/icons/icon-192.png, -512  "any": the squircle on transparency
 * - public/icons/icon-maskable-512   "maskable": full bleed, glyph in the safe zone
 * - public/icons/apple-touch-icon    180px full bleed (iOS rounds the corners)
 * - public/favicon.ico               16, 32 and 48px PNGs in one ICO
 */
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";
import { markSvg } from "../../src/components/brand/mark-geometry";

const ROOT = path.resolve(__dirname, "../..");
const ICONS = path.join(ROOT, "public/icons");

async function png(svg: string, size: number): Promise<Buffer> {
  const src = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
  const res = new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex" }}>
      {/* biome-ignore lint/performance/noImgElement: Satori renders plain <img> */}
      <img src={src} width={size} height={size} alt="" />
    </div>,
    { width: size, height: size },
  );
  return Buffer.from(await res.arrayBuffer());
}

/** An ICO file whose entries are PNGs (supported by every current browser). */
function ico(entries: { size: number; data: Buffer }[]): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  let offset = 6 + 16 * entries.length;
  const dir = entries.map(({ size, data }) => {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt8(0, 2);
    e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    return e;
  });
  return Buffer.concat([header, ...dir, ...entries.map((e) => e.data)]);
}

async function main() {
  const tile = markSvg();
  // The maskable safe zone is the centre circle of 80% (radius 40%): at
  // 0.85 the glyph's far corner is about 34% from the centre.
  const bleed = markSvg({ tile: false, glyph: 0.85 });
  await writeFile(path.join(ICONS, "mark.svg"), tile);
  await writeFile(path.join(ICONS, "icon-192.png"), await png(tile, 192));
  await writeFile(path.join(ICONS, "icon-512.png"), await png(tile, 512));
  await writeFile(path.join(ICONS, "icon-maskable-512.png"), await png(bleed, 512));
  await writeFile(
    path.join(ICONS, "apple-touch-icon.png"),
    await png(markSvg({ tile: false, glyph: 1 }), 180),
  );
  const sizes = [16, 32, 48];
  const entries = await Promise.all(
    sizes.map(async (size) => ({ size, data: await png(tile, size) })),
  );
  await writeFile(path.join(ROOT, "public/favicon.ico"), ico(entries));
  console.info("icons written");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
