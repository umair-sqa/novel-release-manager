const { json, isAuthenticated, bearerToken, githubFetch } = require("../lib/server");
const { loadProjectRegistry, resolveProjectPath } = require("../lib/project-resolver");

const OWNER = "umair-sqa";
const REPO = "my-novels";
const MAX_CHAPTER_BYTES = 1_500_000;
const REWRITE_BRANCH = "rewrite/uchiha-sovereign-book1";
const REWRITE_ROOT = "01-FANFICTION/naruto-the-world-madara-could-not-control/_pipeline/rewrite/book1/";
const RESPONSE_TTL_MS = 5 * 60 * 1000;
const rewriteChapterCache = new Map();

module.exports = async function handler(req, res) {
  if (req.method !== "GET") return json(res, 405, { error: "Method not allowed." });
  if (!isAuthenticated(req)) return json(res, 401, { error: "Authentication required." });
  const query = req.query || {};
  const ref = String(query.ref || "main");
  const rewriteBranch = "rewrite/uchiha-sovereign-book1";
  const rewriteRoot = "01-FANFICTION/naruto-the-world-madara-could-not-control/_pipeline/rewrite/book1/";

  try {
    const token = bearerToken(req);
    let filePath;
    let projectId;
    let sourceUrl;
    let titleFromPath;
    if (ref === "manager-review") {
      const requested = String(query.path || "");
      const requestedProject = String(query.projectId || "");
      const reviewPath = "review-drafts/uchiha-sovereign/chapter-336-the-mark.md";
      if (requestedProject !== "naruto-the-world-madara-could-not-control" || requested !== reviewPath) {
        return json(res, 400, { error: "Only the registered Uchiha Sovereign Chapter 336 review draft can be read." });
      }
      filePath = reviewPath;
      projectId = requestedProject;
      titleFromPath = "The Mark";
      sourceUrl = "https://api.github.com/repos/umair-sqa/novel-release-manager/contents/" +
        reviewPath.split("/").map(encodeURIComponent).join("/") + "?ref=main";
    } else if (ref === rewriteBranch) {
      const requested = String(query.path || "");
      const requestedProject = String(query.projectId || "");
      const match = requested.match(/^01-FANFICTION\/naruto-the-world-madara-could-not-control\/_pipeline\/rewrite\/book1\/(arc\d{2}-[a-z0-9-]+)\/chapter_(\d{2})\.md$/i);
      if (requestedProject !== "naruto-the-world-madara-could-not-control" || !match ||
          !requested.startsWith(rewriteRoot) || Number(match[2]) < 1 || Number(match[2]) > 999) {
        return json(res, 400, { error: "Only Uchiha Sovereign rewrite chapter files in the designated project folder and branch can be read." });
      }
      filePath = requested;
      projectId = requestedProject;
      const commit = String(query.commit || "");
      if (!/^[a-f0-9]{40}$/i.test(commit)) {
        return json(res, 400, { error: "A valid rewrite branch commit is required. Refresh the Rewrite drafts inventory." });
      }
      titleFromPath = "Chapter " + Number(match[2]);
      const cacheKey = commit + ":" + filePath;
      const cached = rewriteChapterCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        res.setHeader("Cache-Control", "private, max-age=300");
        return json(res, 200, cached.payload);
      }
      sourceUrl = "https://api.github.com/repos/" + OWNER + "/" + REPO + "/contents/" +
        filePath.split("/").map(encodeURIComponent).join("/") + "?ref=" + encodeURIComponent(commit);
    } else {
      if (ref !== "main") return json(res, 400, { error: "This branch is not enabled in the chapter reader." });
      const projects = await loadProjectRegistry(token);
      const resolved = resolveProjectPath(projects, {
        projectId: query.projectId,
        path: query.path
      });
      if (!/^07-CHAPTERS\/CHAPTER-\d+[^/]*\.md$/i.test(resolved.relativePath)) {
        return json(res, 400, { error: "Only chapter files from a project's 07-CHAPTERS folder can be read." });
      }
      filePath = resolved.storagePath;
      projectId = resolved.project.projectId;
      titleFromPath = filePath.split("/").pop().replace(/^CHAPTER-\d+-?/i, "").replace(/\.md$/i, "").replace(/[-_]/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
      sourceUrl = "https://api.github.com/repos/" + OWNER + "/" + REPO + "/contents/" +
        filePath.split("/").map(encodeURIComponent).join("/") + "?ref=main";
    }
    const file = await githubFetch(sourceUrl, token);
    if (file.type !== "file" || file.encoding !== "base64" || typeof file.content !== "string") {
      return json(res, 422, { error: "GitHub did not return a readable text chapter." });
    }
    const content = Buffer.from(file.content.replace(/\s/g, ""), "base64").toString("utf8");
    const bytes = Buffer.byteLength(content, "utf8");
    if (bytes > MAX_CHAPTER_BYTES) return json(res, 413, { error: "This chapter is too large to display in the browser reader." });
    if (content.startsWith("version https://git-lfs.github.com/spec/v1")) {
      return json(res, 422, { error: "This chapter is stored in Git LFS and cannot be read through the GitHub contents API." });
    }
    const payload = {
      projectId,
      title: titleFromPath,
      path: filePath,
      sha: file.sha,
      url: file.html_url,
      ref,
      bytes,
      content
    };
    if (ref === REWRITE_BRANCH) {
      rewriteChapterCache.set(query.commit + ":" + filePath, { payload, expiresAt: Date.now() + RESPONSE_TTL_MS });
      res.setHeader("Cache-Control", "private, max-age=300");
    }
    return json(res, 200, payload);
  } catch (error) {
    return json(res, error.status || 400, { error: error.message || "Unable to read this chapter from GitHub." });
  }
};
