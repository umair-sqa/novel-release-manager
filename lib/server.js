const crypto = require("crypto");

function json(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.end(JSON.stringify(payload));
}

function cookieValue(req, name) {
  const header = req.headers.cookie || "";
  const pair = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(name + "="));
  return pair ? decodeURIComponent(pair.slice(name.length + 1)) : "";
}

function signature(value) {
  return crypto.createHmac("sha256", process.env.SESSION_SECRET || "missing-session-secret").update(value).digest("hex");
}

function isAuthenticated(req) {
  if (!process.env.APP_ACCESS_PASSWORD || !process.env.SESSION_SECRET) return false;
  const raw = cookieValue(req, "nrm_session");
  const [payload, supplied] = raw.split(".");
  if (!payload || !supplied) return false;
  const expected = signature(payload);
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return Number(decoded.exp) > Date.now();
  } catch {
    return false;
  }
}

function bearerToken(req) {
  const value = req.headers.authorization || "";
  return value.startsWith("Bearer ") ? value.slice(7).trim() : "";
}

async function githubFetch(url, token, options = {}) {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "novel-release-manager"
  };
  if (token) headers.Authorization = "Bearer " + token;
  const response = await fetch(url, { ...options, headers: { ...headers, ...(options.headers || {}) } });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = { message: raw.slice(0, 500) }; }
  if (!response.ok) {
    const error = new Error((data && data.message) || ("GitHub request failed: " + response.status));
    error.status = response.status;
    throw error;
  }
  return data;
}

function encryptionKey() {
  const encoded = process.env.STATE_ENCRYPTION_KEY || "";
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32) throw new Error("STATE_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
  return key;
}

function encryptState(state) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(state), "utf8"), cipher.final()]);
  return {
    version: 1,
    algorithm: "aes-256-gcm",
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: encrypted.toString("base64")
  };
}

function decryptState(record) {
  if (!record || record.version !== 1 || record.algorithm !== "aes-256-gcm") {
    return { version: 1, novels: {}, activity: [] };
  }
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(record.iv, "base64"));
  decipher.setAuthTag(Buffer.from(record.tag, "base64"));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(record.data, "base64")),
    decipher.final()
  ]).toString("utf8");
  const state = JSON.parse(plain);
  if (!state || typeof state !== "object" || !state.novels) return { version: 1, novels: {}, activity: [] };
  return state;
}

module.exports = { json, isAuthenticated, bearerToken, githubFetch, encryptState, decryptState };
