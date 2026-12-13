import path from "node:path";
import { localFilePath } from "../src/db/url";

/**
 * The database target as it is safe to print: no user name, password, query
 * string or fragment (a libSQL URL can carry `?authToken=`). Scheme, host and
 * path stay, so the database can still be recognised. A `file:` target is
 * printed as configured, followed by the absolute file it opens from `cwd`
 * when that differs: a relative path names another file from another
 * directory, and the operator compares the file, not the setting.
 */
export function printableTarget(url: string, cwd: string = process.cwd()): string {
  const bare = url.replace(/[?#].*$/, "");
  if (bare.startsWith("file:")) {
    const file = localFilePath(bare);
    if (file === null) return bare;
    const absolute = path.resolve(cwd, file);
    return absolute === file ? bare : `${bare} (${absolute})`;
  }
  try {
    const u = new URL(bare);
    u.username = "";
    u.password = "";
    return u.toString();
  } catch {
    return bare.replace(/\/\/[^/@]*@/, "//");
  }
}
