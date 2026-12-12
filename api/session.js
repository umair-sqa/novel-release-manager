const crypto = require("crypto");
const { json } = require("../lib/server");

function safeEqual(left, right) {
  const a = Buffer.from(String(left || ""));
  const b = Buffer.from(String(right || ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function sign(value) {
  return crypto.createHmac("sha256", process.env.SESSION_SECRET || "missing-session-secret").update(value).digest("hex");
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  if (req.method === "GET") {
    const { isAuthenticated } = require("../lib/server");
    return json(res, 200, { authenticated: isAuthenticated(req), configured: Boolean(process.env.APP_ACCESS_PASSWORD && process.env.SESSION_SECRET) });
  }
  if (req.method === "DELETE") {
    res.setHeader("Set-Cookie", "nrm_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0");
    return json(res, 200, { success: true });
  }
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed." });
  if (!process.env.APP_ACCESS_PASSWORD || !process.env.SESSION_SECRET) {
    return json(res, 503, { error: "Dashboard access is not configured. Add APP_ACCESS_PASSWORD and SESSION_SECRET in Vercel." });
  }
  const password = req.body && req.body.password;
  if (!safeEqual(password, process.env.APP_ACCESS_PASSWORD)) return json(res, 401, { error: "Incorrect password." });
  const payload = Buffer.from(JSON.stringify({ exp: Date.now() + 7 * 24 * 60 * 60 * 1000 })).toString("base64url");
  const token = payload + "." + sign(payload);
  res.setHeader("Set-Cookie", "nrm_session=" + encodeURIComponent(token) + "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800");
  return json(res, 200, { success: true });
};
