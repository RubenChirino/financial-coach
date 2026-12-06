import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ensurePrivateFiles } from "./private-files";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "coach-db-"));
  dirs.push(d);
  return d;
}

const modeOf = (p: string) => fs.statSync(p).mode & 0o777;

// Windows has no owner/group/other modes (chmod there only toggles
// read-only), so only the existence, size and content checks apply there.
const posix = process.platform !== "win32";

describe("ensurePrivateFiles", () => {
  it("creates a missing database file outside the data directory as 0600", () => {
    const root = tmp();
    const dataDir = path.join(root, "data");
    const dbFile = path.join(root, "elsewhere.db");
    ensurePrivateFiles(dataDir, dbFile);
    if (posix) {
      expect(modeOf(dataDir)).toBe(0o700);
      expect(modeOf(dbFile)).toBe(0o600);
    }
    expect(fs.statSync(dbFile).size).toBe(0);
  });

  it("tightens an existing database without touching its contents", () => {
    const root = tmp();
    const dbFile = path.join(root, "x.db");
    fs.writeFileSync(dbFile, "data", { mode: 0o644 });
    ensurePrivateFiles(root, dbFile);
    if (posix) expect(modeOf(dbFile)).toBe(0o600);
    expect(fs.readFileSync(dbFile, "utf8")).toBe("data");
  });

  it("leaves a database whose directory is missing to the driver", () => {
    const root = tmp();
    const dbFile = path.join(root, "missing", "x.db");
    expect(() => ensurePrivateFiles(root, dbFile)).not.toThrow();
    expect(fs.existsSync(dbFile)).toBe(false);
  });
});
