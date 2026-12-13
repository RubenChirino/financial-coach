import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

/** What each `isOwner` check answers, in order. */
const owner = vi.hoisted(() => ({ answers: [] as boolean[] }));
vi.mock("@/lib/auth/people", () => ({ isOwner: async () => owner.answers.shift() ?? false }));
vi.mock("@/lib/auth/session", () => ({ getCurrentSession: async () => ({ userId: 1 }) }));
vi.mock("@/lib/env", () => ({ env: () => ({ AUTH_MODE: "local" }) }));
vi.mock("@/lib/security/csrf", () => ({ guardCsrf: () => null }));

const { POST } = await import("./route");

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "fc-restore-"));
const data = path.join(dir, "data");
const staged = path.join(data, "financial-coach.db.restore");
vi.spyOn(process, "cwd").mockReturnValue(dir);

afterAll(async () => {
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await fs.rm(data, { recursive: true, force: true });
  await fs.mkdir(data);
});

function upload(content: string) {
  const body = new FormData();
  body.set("file", new File([`SQLite format 3\0${content}`], "backup.db"));
  return POST(new NextRequest("http://localhost/api/backup/restore", { method: "POST", body }));
}

describe("restoring a backup", () => {
  it("stages the owner's upload, and the next one replaces it", async () => {
    owner.answers = [true, true, true, true];
    expect((await upload("first")).status).toBe(200);
    expect((await upload("second")).status).toBe(200);
    expect(await fs.readFile(staged, "utf8")).toBe("SQLite format 3\0second");
    expect((await fs.stat(staged)).mode & 0o777).toBe(0o600);
    expect((await fs.readdir(data)).sort()).toEqual([
      ".restore-pending",
      "financial-coach.db.restore",
    ]);
  });

  it("leaves the staged file alone when they stopped being the owner during the upload", async () => {
    await fs.writeFile(staged, "the new owner's");
    owner.answers = [true, false];
    const res = await upload("the former owner's");
    expect(res.status).toBe(403);
    expect(await fs.readFile(staged, "utf8")).toBe("the new owner's");
    expect(await fs.readdir(data)).toEqual(["financial-coach.db.restore"]);
  });
});
