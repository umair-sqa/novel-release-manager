const { json, isAuthenticated, bearerToken, githubFetch } = require("../lib/server");
const { loadProjectRegistry, resolveProjectPath, isSafeRepositoryPath } = require("../lib/project-resolver");

const OWNER = "umair-sqa";
const REPO = "my-novels";
const MAX_DOCUMENT_BYTES = 1_500_000;
const BLOCKED_PROJECT_SECTIONS = /(^|\/)(07-CHAPTERS|chapters|10-ARCHIVE|archive|11-REVISION|revision|09-RESEARCH|research)(\/|$)/i;

module.exports = async function handler(req, res) {
  if (req.method !== "GET") return json(res, 405, { error: "Method not allowed." });
  if (!isAuthenticated(req)) return json(res, 401, { error: "Authentication required." });
  const query = req.query || {};
  const requestedPath = String(query.path || "");
  if (!isSafeRepositoryPath(requestedPath) || !/\.md$/i.test(requestedPath)) {
    return json(res, 400, { error: "A safe Markdown document path is required." });
  }

  try {
    const token = bearerToken(req);
    let filePath;
    let projectId = null;
    let sourceType = "project";
    if (requestedPath.startsWith("00-SHARED-UNIVERSES/")) {
      if (!/^00-SHARED-UNIVERSES\/[a-z0-9-]+\/.+\.md$/i.test(requestedPath)) {
        return json(res, 400, { error: "Only Markdown reference documents inside a registered shared universe can be opened." });
      }
      filePath = requestedPath;
      sourceType = "shared-universe";
    } else {
      const projects = await loadProjectRegistry(token);
      const resolved = resolveProjectPath(projects, { projectId: query.projectId, path: requestedPath });
      if (BLOCKED_PROJECT_SECTIONS.test(resolved.relativePath)) {
        return json(res, 400, { error: "Archived, research, revision and chapter files are not available in the active project document reader." });
      }
      filePath = resolved.storagePath;
      projectId = resolved.project.projectId;
    }

    const tree = await githubFetch("https://api.github.com/repos/" + OWNER + "/" + REPO + "/git/trees/main?recursive=1", token);
    if (!Array.isArray(tree.tree) || tree.truncated) return json(res, 502, { error: "GitHub returned an incomplete repository listing." });
    if (!tree.tree.some((file) => file.type === "blob" && file.path === filePath)) {
      return json(res, 404, { error: "Document was not found in the canonical repository." });
    }
    const safePath = filePath.split("/").map(encodeURIComponent).join("/");
    const file = await githubFetch("https://api.github.com/repos/" + OWNER + "/" + REPO + "/contents/" + safePath + "?ref=main", token);
    if (file.type !== "file" || file.encoding !== "base64" || typeof file.content !== "string") {
      return json(res, 422, { error: "GitHub did not return a readable Markdown document." });
    }
    const content = Buffer.from(file.content.replace(/\s/g, ""), "base64").toString("utf8");
    if (Buffer.byteLength(content, "utf8") > MAX_DOCUMENT_BYTES) return json(res, 413, { error: "This document is too large to display." });
    return json(res, 200, { projectId, sourceType, path: filePath, title: file.name, url: file.html_url, content });
  } catch (error) {
    return json(res, error.status || 400, { error: error.message || "Unable to read this document." });
  }
};
