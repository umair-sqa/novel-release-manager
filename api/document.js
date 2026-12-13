const { json, isAuthenticated, bearerToken, githubFetch } = require("../lib/server");
const OWNER = "umair-sqa";
const REPO = "my-novels";

module.exports = async function handler(req, res) {
  if (req.method !== "GET") return json(res, 405, { error: "Method not allowed." });
  if (!isAuthenticated(req)) return json(res, 401, { error: "Authentication required." });

  const path = String((req.query && req.query.path) || "");
  const match = path.match(/^([a-z0-9-]+)\/(.+\.md)$/i);
  if (!match || path.includes("..") || /(^|\/)(07-CHAPTERS|chapters|10-ARCHIVE|archive|11-REVISION|revision|09-RESEARCH|research)(\/|$)/i.test(path)) {
    return json(res, 400, { error: "Only active novel reference documents can be opened here." });
  }

  try {
    const token = bearerToken(req);
    const tree = await githubFetch("https://api.github.com/repos/" + OWNER + "/" + REPO + "/git/trees/main?recursive=1", token);
    if (!Array.isArray(tree.tree) || !tree.tree.some(file => file.type === "blob" && file.path === path)) {
      return json(res, 404, { error: "Document was not found in the canonical repository." });
    }
    const safePath = path.split("/").map(encodeURIComponent).join("/");
    const file = await githubFetch("https://api.github.com/repos/" + OWNER + "/" + REPO + "/contents/" + safePath + "?ref=main", token);
    if (file.type !== "file" || file.encoding !== "base64" || typeof file.content !== "string") {
      return json(res, 422, { error: "GitHub did not return a readable Markdown document." });
    }
    const content = Buffer.from(file.content.replace(/\s/g, ""), "base64").toString("utf8");
    if (Buffer.byteLength(content, "utf8") > 1500000) return json(res, 413, { error: "This document is too large to display." });
    return json(res, 200, { path, title: file.name, url: file.html_url, content });
  } catch (error) {
    return json(res, error.status || 502, { error: error.message || "Unable to read this document." });
  }
};
