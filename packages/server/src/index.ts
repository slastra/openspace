import "./no-pm2.js";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { Server } from "colyseus";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { BUILD_INFO, ROOM_NAME, SERVER_PORT } from "@openspace/shared";
import { ArenaRoom } from "./rooms/ArenaRoom.js";

const PORT = Number(process.env.PORT ?? SERVER_PORT);
const CLIENT_DIST = process.env.CLIENT_DIST
  ? resolve(process.env.CLIENT_DIST)
  : resolve(process.cwd(), "packages/client/dist");

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".map": "application/json; charset=utf-8",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

async function tryServeFile(absPath: string): Promise<{ data: Buffer; type: string } | null> {
  try {
    const s = await stat(absPath);
    if (!s.isFile()) return null;
    const data = await readFile(absPath);
    return { data, type: MIME[extname(absPath)] ?? "application/octet-stream" };
  } catch {
    return null;
  }
}

// Pre-stringify BUILD_INFO once: it's invariant across the process
// lifetime and the /build-info handler runs on every reconnect poll
// from every disconnected client.
const BUILD_INFO_JSON = JSON.stringify(BUILD_INFO);

// Static client + /build-info. Colyseus 0.18 owns the HTTP server's request
// handling: its router (matchmaking etc.) answers first and everything else
// falls through to the `express` hook below, where this is mounted.
/** Vite's assets/ names carry a content hash, so they never change and can
 *  be cached forever. Everything else (index.html, favicon) must
 *  revalidate so a deploy is picked up on the next load. */
function cacheControlFor(path: string): string {
  if (path.startsWith("assets/")) return "public, max-age=31536000, immutable";
  return "no-cache";
}

async function serveStatic(req: IncomingMessage, res: ServerResponse) {
  if (!req.url || req.method !== "GET") {
    res.writeHead(405).end();
    return;
  }
  const urlPath = decodeURIComponent((req.url.split("?")[0] ?? "/") || "/");
  // Build-info probe: serves the embedded git SHA + recent commits as
  // JSON. Clients hit this on disconnect to detect a redeploy and to
  // fetch release notes for the update modal. no-store because the SHA
  // is the very thing we need to be live.
  if (urlPath === "/build-info") {
    res.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    });
    res.end(BUILD_INFO_JSON);
    return;
  }
  // Block path traversal: normalize then ensure resolved path stays within CLIENT_DIST.
  const safe = normalize(urlPath).replace(/^[/\\]+/, "");
  const candidate = resolve(join(CLIENT_DIST, safe));
  if (!candidate.startsWith(CLIENT_DIST)) {
    res.writeHead(403).end();
    return;
  }
  const direct = await tryServeFile(candidate);
  if (direct) {
    res.writeHead(200, { "content-type": direct.type, "cache-control": cacheControlFor(safe) });
    res.end(direct.data);
    return;
  }
  // A missing file (anything with an extension) is a real 404: answering
  // with index.html would hand HTML to a script tag or an image request.
  if (extname(safe) !== "") {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("not found");
    return;
  }
  // SPA fallback to index.html
  const fallback = await tryServeFile(join(CLIENT_DIST, "index.html"));
  if (fallback) {
    res.writeHead(200, { "content-type": fallback.type, "cache-control": "no-cache" });
    res.end(fallback.data);
    return;
  }
  res.writeHead(404).end("not found");
}

const httpServer = createServer();

const gameServer = new Server({
  transport: new WebSocketTransport({ server: httpServer }),
  express: (app) => {
    app.use(serveStatic);
  },
});

gameServer.define(ROOM_NAME, ArenaRoom);

gameServer
  .listen(PORT)
  .then(() => {
    console.log(
      `[server] listening on port ${PORT}, build=${BUILD_INFO.sha}, serving client from ${CLIENT_DIST}`,
    );
  })
  .catch((err) => {
    console.error("[server] failed to start", err);
    process.exit(1);
  });
