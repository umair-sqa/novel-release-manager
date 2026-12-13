const { json, isAuthenticated, bearerToken, githubFetch } = require("../lib/server");
const { loadProjectRegistry, resolveProjectPath } = require("../lib/project-resolver");

const OWNER = "umair-sqa";
const REPO = "my-novels";
const MAX_CHAPTER_BYTES = 1_500_000;

module.exports = async function handler(req, res) {
  if (req.method !== "GET") return json(res, 405, { error: "Method not allowed." });
  if (!isAuthenticated(req)) return json(res, 401, { error: "Authentication required." });
  const query = req.query || {};
  const ref = String(query.ref || "main");
  if (ref !== "main") return json(res, 400, { error: "Only the canonical main branch is supported by the chapter reader." });

  try {
    const token = bearerToken(req);
    const projects = await loadProjectRegistry(token);
    const resolved = resolveProjectPath(projects, {
      projectId: query.projectId,
      path: query.path
    });
    if (!/^07-CHAPTERS\/CHAPTER-\d+[^/]*\.md$/i.test(resolved.relativePath)) {
      return json(res, 400, { error: "Only chapter files from a project's 07-CHAPTERS folder can be read." });
    }
    const filePath = resolved.storagePath;
    const safePath = filePath.split("/").map(encodeURIComponent).join("/");
    const file = await githubFetch(
      "https://api.github.com/repos/" + OWNER + "/" + REPO + "/contents/" + safePath + "?ref=main",
      token
    );
    if (file.type !== "file" || file.encoding !== "base64" || typeof file.content !== "string") {
      return json(res, 422, { error: "GitHub did not return a readable text chapter." });
    }
    const content = Buffer.from(file.content.replace(/\s/g, ""), "base64").toString("utf8");
    const bytes = Buffer.byteLength(content, "utf8");
    if (bytes > MAX_CHAPTER_BYTES) return json(res, 413, { error: "This chapter is too large to display in the browser reader." });
    if (content.startsWith("version https://git-lfs.github.com/spec/v1")) {
      return json(res, 422, { error: "This chapter is stored in Git LFS and cannot be read through the GitHub contents API." });
    }
    return json(res, 200, {
      projectId: resolved.project.projectId,
      title: file.name.replace(/^CHAPTER-\d+-?/i, "").replace(/\.md$/i, "").replace(/[-_]/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase()),
      path: filePath,
      legacyPath: resolved.legacyPath,
      sha: file.sha,
      url: file.html_url,
      ref: "main",
      bytes,
      content
    });
  } catch (error) {
    return json(res, error.status || 400, { error: error.message || "Unable to read this chapter from GitHub." });
  }
};
