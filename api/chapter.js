const { json, isAuthenticated, bearerToken, githubFetch } = require("../lib/server");

const OWNER = "umair-sqa";
const REPO = "my-novels";
const MAX_CHAPTER_BYTES = 1_500_000;

module.exports = async function handler(req, res) {
  if (req.method !== "GET") return json(res, 405, { error: "Method not allowed." });
  if (!isAuthenticated(req)) return json(res, 401, { error: "Authentication required." });

  const requestedPath = String((req.query && req.query.path) || "");
  const match = requestedPath.match(/^([a-z0-9-]+)\/(07-CHAPTERS)\/(CHAPTER-\d+[^/]*\.md)$/i);
  if (!match) return json(res, 400, { error: "Only chapter files from a novel's 07-CHAPTERS folder can be read." });

  const token = bearerToken(req);
  const ref = String((req.query && req.query.ref) || "main");
  if (ref !== "main") return json(res, 400, { error: "Only the canonical main branch is supported by the chapter reader." });

  try {
    const safePath = requestedPath.split("/").map(encodeURIComponent).join("/");
    const file = await githubFetch(
      "https://api.github.com/repos/" + OWNER + "/" + REPO + "/contents/" + safePath + "?ref=" + encodeURIComponent(ref),
      token
    );

    if (file.type !== "file" || file.encoding !== "base64" || typeof file.content !== "string") {
      return json(res, 422, { error: "GitHub did not return a readable text chapter." });
    }

    const content = Buffer.from(file.content.replace(/\s/g, ""), "base64").toString("utf8");
    if (Buffer.byteLength(content, "utf8") > MAX_CHAPTER_BYTES) {
      return json(res, 413, { error: "This chapter is too large to display in the browser reader." });
    }
    if (content.startsWith("version https://git-lfs.github.com/spec/v1")) {
      return json(res, 422, { error: "This chapter is stored in Git LFS and cannot be read through the GitHub contents API." });
    }

    return json(res, 200, {
      title: file.name.replace(/^CHAPTER-\d+-?/i, "").replace(/\.md$/i, "").replace(/[-_]/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase()),
      path: requestedPath,
      sha: file.sha,
      url: file.html_url,
      ref,
      bytes: Buffer.byteLength(content, "utf8"),
      content
    });
  } catch (error) {
    return json(res, error.status || 502, { error: error.message || "Unable to read this chapter from GitHub." });
  }
};
