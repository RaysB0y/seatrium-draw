import { createHash, timingSafeEqual } from "node:crypto";

function digest(value) {
  return createHash("sha256").update(value, "utf8").digest();
}

function safeEqual(left, right) {
  return timingSafeEqual(digest(left), digest(right));
}

export function validateAdminConfiguration(required = process.env.NODE_ENV === "production") {
  const username = process.env.ADMIN_USER;
  const password = process.env.ADMIN_PASSWORD;

  if (!username && !password && !required) return;
  if (!username || username.trim() !== username || username.includes(":")) {
    throw new Error("ADMIN_USER must be set without surrounding whitespace or a colon.");
  }
  if (!password || password.length < 6) {
    throw new Error("ADMIN_PASSWORD must contain at least 6 characters.");
  }
}

export function requireAdminAuth(request, response, next) {
  const expectedUsername = process.env.ADMIN_USER || "";
  const expectedPassword = process.env.ADMIN_PASSWORD || "";
  if (!expectedUsername && !expectedPassword && process.env.NODE_ENV !== "production") {
    return next();
  }
  const authorization = request.get("authorization") || "";
  const match = /^Basic ([A-Za-z0-9+/]+={0,2})$/.exec(authorization);
  let username = "";
  let password = "";

  if (match) {
    const decoded = Buffer.from(match[1], "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    if (separator >= 0) {
      username = decoded.slice(0, separator);
      password = decoded.slice(separator + 1);
    }
  }

  const validUsername = safeEqual(username, expectedUsername);
  const validPassword = safeEqual(password, expectedPassword);
  if (expectedUsername && expectedPassword && validUsername && validPassword) {
    return next();
  }

  response.setHeader("WWW-Authenticate", 'Basic realm="Global Compliance Admin", charset="UTF-8"');
  return response.status(401).json({ success: false, message: "Autentikasi admin diperlukan." });
}

export function requireAdminAction(request, response, next) {
  if (request.get("x-requested-with") !== "GlobalComplianceAdmin") {
    return response.status(403).json({ success: false, message: "Header keamanan permintaan tidak valid." });
  }
  return next();
}
