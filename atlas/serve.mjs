/**
 * `pnpm run atlas`: serves the atlas, in the dev container only.
 *
 *   docker compose run --rm --service-ports dev pnpm run atlas
 *
 * Then open http://127.0.0.1:3000. It serves the atlas folder and nothing
 * else, so the project's .env.local and database are out of reach. Like every
 * script of this project it doesn't run on the host: there it only prints the
 * command above. Only Node's standard library.
 */
import { existsSync, realpathSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ATLAS = path.dirname(fileURLToPath(import.meta.url));
const COMMAND = "docker compose run --rm --service-ports dev pnpm run atlas";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

/**
 * The file a request asks for, or null when it isn't one the atlas serves.
 *
 * @param {string} url
 * @param {string} root
 * @returns {string | null}
 */
export function fileFor(url, root = ATLAS) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(url, "http://atlas").pathname);
  } catch {
    return null;
  }
  if (pathname.includes("\0")) return null;
  const file = path.join(root, pathname.endsWith("/") ? `${pathname}index.html` : pathname);
  const inside = path.relative(root, file);
  if (inside.startsWith("..") || path.isAbsolute(inside)) return null;
  return Object.hasOwn(TYPES, path.extname(file)) ? file : null;
}

/** @param {string} root */
export function atlasServer(root = ATLAS) {
  const home = realpathSync(root);
  return createServer(async (req, res) => {
    /** @param {number} status */
    const refuse = (status) => res.writeHead(status, { "content-type": TYPES[".txt"] }).end();
    if (req.method !== "GET" && req.method !== "HEAD") return refuse(405);
    const file = fileFor(req.url ?? "/", home);
    if (!file) return refuse(404);
    try {
      // A link inside the folder must not lead out of it.
      if (!realpathSync(file).startsWith(home + path.sep)) return refuse(404);
      if (!(await stat(file)).isFile()) return refuse(404);
      const body = await readFile(file);
      res.writeHead(200, {
        "content-type": TYPES[/** @type {keyof typeof TYPES} */ (path.extname(file))],
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      });
      res.end(req.method === "HEAD" ? undefined : body);
    } catch {
      refuse(404);
    }
  });
}

function main() {
  if (!existsSync("/.dockerenv")) {
    console.error(`The atlas runs in the dev container:\n\n  ${COMMAND}\n`);
    process.exit(1);
  }
  const port = Number(process.env.PORT ?? 3000);
  // Every interface of the container; compose.yaml publishes the port on 127.0.0.1 only.
  atlasServer().listen(port, "0.0.0.0", () => {
    console.info(`The atlas is at http://127.0.0.1:${port} (Ctrl+C to stop)`);
  });
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
