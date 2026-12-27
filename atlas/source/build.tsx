/**
 * Writes the atlas: `pnpm atlas:build`, in the dev container.
 *
 * Renders every chapter in both languages to plain HTML and compiles the
 * stylesheet from the app's own Tides tokens. The output is committed, so
 * reading the atlas needs no install; run this after changing `atlas/source`.
 */
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import tailwind from "@tailwindcss/postcss";
import { renderAtlas } from "./render";

const SOURCE = __dirname;
const ATLAS = path.resolve(SOURCE, "..");
const ROOT = path.resolve(ATLAS, "..");
const ASSETS = path.join(ATLAS, "assets");

/** PostCSS comes with Tailwind's plugin; it isn't a dependency of ours. */
const postcss = createRequire(require.resolve("@tailwindcss/postcss"))("postcss");

async function stylesheet() {
  const from = path.join(SOURCE, "atlas.css");
  const { css } = await postcss([tailwind({ base: SOURCE, optimize: { minify: true } })]).process(
    await readFile(from, "utf8"),
    { from },
  );
  await writeFile(path.join(ASSETS, "atlas.css"), css);
}

async function main() {
  const files = renderAtlas();
  await rm(path.join(ATLAS, "en"), { recursive: true, force: true });
  await rm(path.join(ATLAS, "es"), { recursive: true, force: true });
  await mkdir(ASSETS, { recursive: true });
  for (const [file, content] of files) {
    const to = path.join(ATLAS, file);
    await mkdir(path.dirname(to), { recursive: true });
    await writeFile(to, content);
  }
  await stylesheet();
  await copyFile(path.join(SOURCE, "atlas.js"), path.join(ASSETS, "atlas.js"));
  await copyFile(path.join(ROOT, "public/icons/mark.svg"), path.join(ASSETS, "mark.svg"));
  const fonts = path.join(ROOT, "src/app/fonts");
  await copyFile(
    path.join(fonts, "inter-latin-opsz-normal.woff2"),
    path.join(ASSETS, "inter.woff2"),
  );
  await copyFile(path.join(fonts, "OFL.txt"), path.join(ASSETS, "inter-OFL.txt"));
  console.info(`atlas: ${files.size} files written`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
