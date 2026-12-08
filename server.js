import path from "path";
import { fileURLToPath } from "url";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import express from "express";
import dotenv from "dotenv";
import { pool } from "./src/config/database.js";
import { initializeDatabase } from "./src/database/init.js";
import participantsRouter from "./src/routes/participants.js";
import spinRouter from "./src/routes/spin.js";
import { validateAdminConfiguration } from "./src/middleware/adminAuth.js";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.disable("x-powered-by");
app.use((request, response, next) => {
  const requestId = randomUUID();
  const requestPath = request.path;
  const startedAt = Date.now();
  request.requestId = requestId;
  response.setHeader("X-Request-ID", requestId);
  response.on("finish", () => {
    const isApiRequest = requestPath.startsWith("/api/");
    const isApiAction = isApiRequest && request.method !== "GET" && request.method !== "HEAD";
    if (!isApiRequest && response.statusCode < 400) return;
    if (isApiRequest && !isApiAction && response.statusCode < 400) return;

    const log = {
      requestId,
      method: request.method,
      path: requestPath,
      status: response.statusCode,
      durationMs: Date.now() - startedAt
    };
    const output = JSON.stringify(log);
    if (response.statusCode >= 500) console.error(`HTTP ${output}`);
    else if (response.statusCode >= 400) console.warn(`HTTP ${output}`);
    else console.log(`HTTP ${output}`);
  });
  next();
});
app.use((_request, response, next) => {
  response.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  response.setHeader("Pragma", "no-cache");
  response.setHeader("Expires", "0");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
  );
  next();
});
app.use(express.json({ limit: "1mb" }));

app.use("/api", participantsRouter);
app.use("/api", spinRouter);

app.get("/healthz", (_request, response) => {
  response.json({ success: true, status: "alive" });
});

app.get("/readyz", async (_request, response) => {
  try {
    await pool.query("SELECT 1");
    response.json({ success: true, status: "ready" });
  } catch (_error) {
    response.status(503).json({ success: false, status: "database unavailable" });
  }
});

app.get(["/", "/dashboard", "/dashboard.html", "/index.html"], (_request, response) => {
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  response.sendFile(path.join(__dirname, "public", "index.html"));
});

app.get(["/draw", "/draw.html", "/slot", "/slot-machine"], (_request, response) => {
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  response.sendFile(path.join(__dirname, "public", "draw.html"));
});

app.get("/home", (_request, response) => {
  response.redirect(302, "/dashboard");
});

app.get("/favicon.ico", (_request, response) => {
  response.sendFile(path.join(__dirname, "public", "assets", "seatrium-logo.png"));
});

app.get("/libs/confetti.browser.js", (_request, response, next) => {
  response.sendFile(path.join(__dirname, "node_modules", "canvas-confetti", "dist", "confetti.browser.js"), (error) => {
    if (error) next(error);
  });
});
app.use(express.static(path.join(__dirname, "public"), {
  index: false,
  extensions: ["html"],
  etag: false,
  lastModified: false,
  maxAge: 0
}));

app.get("/draw-display", (_request, response) => {
  response.redirect(302, "/draw.html?display=1");
});

app.get("/logo", (_request, response) => {
  response.redirect(302, "/assets/seatrium-logo.png");
});

app.use((request, response) => {
  if (request.method === "GET" && !request.path.startsWith("/api/")) {
    return response.status(404).send("Not Found");
  }
  response.status(404).json({ success: false, message: "Endpoint tidak ditemukan." });
});

app.use((error, request, response, _next) => {
  console.error("Application request failed:", JSON.stringify({
    requestId: request.requestId,
    method: request.method,
    path: request.path,
    message: error.message,
    code: error.code
  }));
  if (error.type === "entity.too.large") {
    return response.status(413).json({ success: false, message: "Payload terlalu besar.", requestId: request.requestId });
  }
  if (error instanceof SyntaxError) {
    return response.status(400).json({ success: false, message: "Format JSON tidak valid.", requestId: request.requestId });
  }
  return response.status(500).json({
    success: false,
    message: "Terjadi kesalahan pada server.",
    requestId: request.requestId
  });
});

const port = Number(process.env.PORT || 3000);
const servers = [];

async function start() {
  validateAdminConfiguration();
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }
  await initializeDatabase();
  const hosts = process.env.NODE_ENV === "production"
    ? ["0.0.0.0"]
    : ["::1", "127.0.0.1"];

  for (const host of hosts) {
    const listener = createServer(app);
    try {
      await new Promise((resolve, reject) => {
        listener.once("error", reject);
        listener.listen(port, host, resolve);
      });
      servers.push(listener);
      console.log(`Spin Draw listening on ${host}:${port}.`);
    } catch (error) {
      if (host === "::1" && ["EAFNOSUPPORT", "EADDRNOTAVAIL"].includes(error.code)) {
        console.warn(`IPv6 loopback is unavailable; use http://127.0.0.1:${port}/ in this environment.`);
        continue;
      }
      if (error.code === "EADDRINUSE") {
        throw new Error(`Port ${port} on ${host} is already in use. Stop the old app or other process, then retry.`);
      }
      throw error;
    }
  }

  console.log(`Dashboard: http://localhost:${port}/`);
  console.log(`Draw controls: http://localhost:${port}/draw.html`);
  console.log(`Draw display: http://localhost:${port}/draw.html?display=1`);
}

async function shutdown(signal) {
  console.log(`Received ${signal}. Shutting down.`);
  await Promise.all(servers.map((server) =>
    new Promise((resolve) => server.close(resolve))
  ));
  await pool.end();
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

start().catch((error) => {
  console.error("Application startup failed:", error.message);
  pool.end().finally(() => process.exit(1));
});
