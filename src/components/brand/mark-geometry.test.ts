import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { markSvg } from "./mark-geometry";

const ROOT = path.resolve(__dirname, "../../..");

describe("brand assets", () => {
  it("keeps public/icons/mark.svg in step with the mark's geometry", () => {
    // Out of step? Re-run scripts/brand/render-icons.tsx in the container.
    expect(fs.readFileSync(path.join(ROOT, "public/icons/mark.svg"), "utf8")).toBe(markSvg());
  });

  it("points the manifest at icons that exist, with a maskable one", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "public/manifest.json"), "utf8"));
    for (const icon of manifest.icons) {
      expect(fs.existsSync(path.join(ROOT, "public", icon.src)), icon.src).toBe(true);
    }
    expect(manifest.icons.some((i: { purpose: string }) => i.purpose === "maskable")).toBe(true);
    expect(manifest.theme_color).toBe("#050b16");
  });
});
