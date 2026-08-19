import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkDirection,
  decide,
  events,
  getState,
  reset,
  setIntent,
  setMuted,
  setStance
} from "./core/service.mjs";
import { clearCompanion, writeCompanion } from "./core/companion.mjs";
import { resolveProjectDir, statePath } from "./core/storage.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, "../public");

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8"
};

function sendJson(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store"
  });
  response.end(body);
}

function sendError(response, status, error) {
  sendJson(response, status, { error: error instanceof Error ? error.message : String(error) });
}

async function bodyJson(request, limit = 1_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new Error("Request body is too large.");
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  return text ? JSON.parse(text) : {};
}

function serveStatic(response, pathname) {
  const requested = pathname === "/" ? "/index.html" : pathname;
  const safePath = path.normalize(requested).replace(/^(\.\.[/\\])+/, "");
  const file = path.join(publicDir, safePath);
  if (!file.startsWith(publicDir)) return false;
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return false;
    const body = fs.readFileSync(file);
    response.writeHead(200, {
      "Content-Type": mimeTypes[path.extname(file)] || "application/octet-stream",
      "Content-Length": body.length,
      "Cache-Control": path.extname(file) === ".html" ? "no-store" : "public, max-age=300"
    });
    response.end(body);
    return true;
  } catch {
    return false;
  }
}

export function createHoopServer(options = {}) {
  const projectDir = resolveProjectDir(options.projectDir);
  const clients = new Set();
  const watchedStateFile = statePath(projectDir);
  let lastBroadcast = "";

  const broadcast = (state) => {
    const signature = JSON.stringify([
      state.updatedAt,
      state.status,
      state.pendingDecision?.id || "",
      state.lastDecision?.id || "",
      state.muted
    ]);
    if (signature === lastBroadcast) return;
    lastBroadcast = signature;
    const payload = `data: ${JSON.stringify(state)}\n\n`;
    for (const client of clients) client.write(payload);
  };

  const onState = (state) => {
    if (state.project.root !== projectDir) return;
    broadcast(state);
  };
  events.on("state", onState);

  fs.watchFile(watchedStateFile, { interval: 200 }, (current, previous) => {
    if (current.mtimeMs === previous.mtimeMs && current.size === previous.size) return;
    broadcast(getState(projectDir));
  });

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");

    try {
      if (request.method === "GET" && url.pathname === "/api/state") {
        return sendJson(response, 200, getState(projectDir));
      }

      if (request.method === "GET" && url.pathname === "/events") {
        response.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive"
        });
        response.write(`data: ${JSON.stringify(getState(projectDir))}\n\n`);
        clients.add(response);
        request.on("close", () => clients.delete(response));
        return;
      }

      if (request.method === "POST" && url.pathname === "/api/intent") {
        const body = await bodyJson(request);
        return sendJson(response, 200, setIntent(projectDir, body.prompt, { newTask: body.newTask !== false, source: "ui" }));
      }

      if (request.method === "POST" && url.pathname === "/api/check") {
        const body = await bodyJson(request);
        return sendJson(response, 200, checkDirection(projectDir, body));
      }

      if (request.method === "POST" && url.pathname === "/api/decision") {
        const body = await bodyJson(request);
        return sendJson(response, 200, decide(projectDir, body.action, body.note));
      }

      if (request.method === "POST" && url.pathname === "/api/stance") {
        const body = await bodyJson(request);
        return sendJson(response, 200, setStance(projectDir, body.stance));
      }

      if (request.method === "POST" && url.pathname === "/api/mute") {
        const body = await bodyJson(request);
        return sendJson(response, 200, setMuted(projectDir, body.muted));
      }

      if (request.method === "POST" && url.pathname === "/api/reset") {
        return sendJson(response, 200, reset(projectDir));
      }

      if (request.method === "GET" && serveStatic(response, url.pathname)) return;
      sendJson(response, 404, { error: "Not found" });
    } catch (error) {
      sendError(response, 400, error);
    }
  });

  server.on("close", () => {
    events.off("state", onState);
    fs.unwatchFile(watchedStateFile);
    for (const client of clients) client.end();
    clients.clear();
  });

  return { server, projectDir };
}

export async function startServer(options = {}) {
  const { server, projectDir } = createHoopServer(options);
  const port = Number(options.port ?? process.env.HOOP_PORT ?? 4317);
  const host = options.host || "127.0.0.1";
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;
  const url = `http://${host}:${actualPort}`;
  writeCompanion(projectDir, { url, surface: options.surface || "overlay" });
  const heartbeat = setInterval(() => writeCompanion(projectDir, { url, surface: options.surface || "overlay" }), 5_000);
  heartbeat.unref?.();
  server.once("close", () => {
    clearInterval(heartbeat);
    clearCompanion(projectDir);
  });
  return { server, projectDir, host, port: actualPort, url };
}
