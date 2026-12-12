const { json, isAuthenticated, bearerToken, githubFetch, encryptState, decryptState } = require("../lib/server");

const OWNER = "umair-sqa";
const REPO = "novel-release-manager";
const PATH = "data/release-state.enc.json";
const API_URL = "https://api.github.com/repos/" + OWNER + "/" + REPO + "/contents/" + PATH;

async function readEncrypted(token) {
  try {
    const file = await githubFetch(API_URL + "?ref=main", token);
    const parsed = JSON.parse(Buffer.from(file.content, "base64").toString("utf8"));
    return { state: decryptState(parsed), sha: file.sha };
  } catch (error) {
    if (error.status === 404) return { state: { version: 1, novels: {}, activity: [] }, sha: null };
    throw error;
  }
}

module.exports = async function handler(req, res) {
  if (!isAuthenticated(req)) return json(res, 401, { error: "Authentication required." });
  try {
    if (req.method === "GET") {
      const result = await readEncrypted("");
      return json(res, 200, { state: result.state, persisted: Boolean(result.sha) });
    }
    if (req.method !== "PUT") return json(res, 405, { error: "Method not allowed." });
    const token = bearerToken(req);
    if (!token) return json(res, 401, { error: "Connect a GitHub token to save release records across devices." });
    const state = req.body && req.body.state;
    if (!state || typeof state !== "object" || !state.novels || !Array.isArray(state.activity)) {
      return json(res, 400, { error: "Invalid release state." });
    }
    if (JSON.stringify(state).length > 900000) return json(res, 413, { error: "Release state is too large." });
    const current = await readEncrypted(token);
    const encrypted = encryptState(state);
    const body = {
      message: "Update encrypted novel release records",
      content: Buffer.from(JSON.stringify(encrypted, null, 2), "utf8").toString("base64"),
      branch: "main"
    };
    if (current.sha) body.sha = current.sha;
    const saved = await githubFetch(API_URL, token, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    return json(res, 200, { success: true, persisted: true, commit: saved.commit && saved.commit.sha, updatedAt: new Date().toISOString() });
  } catch (error) {
    return json(res, error.status || 502, { error: error.message || "Unable to save release records." });
  }
};
