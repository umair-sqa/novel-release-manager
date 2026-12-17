const { json, githubFetch, decryptState } = require("../lib/server");
const { loadProjectRegistry } = require("../lib/project-resolver");
const { buildCatalog, resolvePublishedChapter, stripFrontMatter } = require("../lib/public-catalog");

// Public, unauthenticated reader API.
//   GET /api/public                       -> catalog of released chapters
//   GET /api/public?novel=<id>&chapter=<n> -> text of one released chapter
// Only chapters marked "Released" (publicationStatus "published") in the
// encrypted release state are ever returned.

const OWNER = "umair-sqa";
const STATE_URL = "https://api.github.com/repos/" + OWNER + "/novel-release-manager/contents/data/release-state.enc.json?ref=main";
const TREE_URL = "https://api.github.com/repos/" + OWNER + "/my-novels/git/trees/main?recursive=1";
const MAX_CHAPTER_BYTES = 1_500_000;
const CACHE_MS = 2 * 60 * 1000;
let cache = null;

// Optional read-only token (Vercel env GITHUB_READ_TOKEN) to lift GitHub's
// 60-requests-per-hour anonymous limit. Not required.
const readToken = () => process.env.GITHUB_READ_TOKEN || "";

async function loadSources() {
  if (cache && cache.expiresAt > Date.now()) return cache.value;
  const token = readToken();
  const [projects, tree, stateFile] = await Promise.all([
    loadProjectRegistry(token),
    githubFetch(TREE_URL, token),
    githubFetch(STATE_URL, token).catch((error) => { if (error.status === 404) return null; throw error; })
  ]);
  const state = stateFile
    ? decryptState(JSON.parse(Buffer.from(stateFile.content, "base64").toString("utf8")))
    : { version: 1, novels: {}, activity: [] };
  const value = { projects, files: Array.isArray(tree.tree) ? tree.tree : [], state };
  cache = { value, expiresAt: Date.now() + CACHE_MS };
  return value;
}

function publicCache(res) {
  res.setHeader("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=86400");
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET") return json(res, 405, { error: "Method not allowed." });
  const query = req.query || {};
  try {
    const { projects, files, state } = await loadSources();

    if (query.novel === undefined && query.chapter === undefined) {
      const novels = buildCatalog(projects, files, state);
      const payload = JSON.stringify({ generatedAt: new Date().toISOString(), novels });
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      publicCache(res);
      return res.end(payload);
    }

    const novelId = String(query.novel || "");
    const number = Number(query.chapter);
    if (!/^[a-z0-9][a-z0-9-]{0,99}$/i.test(novelId) || !Number.isInteger(number) || number < 1 || number > 9999) {
      return json(res, 400, { error: "Invalid chapter request." });
    }
    const target = resolvePublishedChapter(projects, files, state, novelId, number);
    if (!target) return json(res, 404, { error: "This chapter has not been released." });

    const response = await fetch(target.rawUrl, { headers: { "User-Agent": "novel-release-manager" } });
    if (!response.ok) return json(res, 502, { error: "The chapter text could not be loaded right now." });
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > MAX_CHAPTER_BYTES || text.startsWith("version https://git-lfs.github.com/spec/v1")) {
      return json(res, 422, { error: "This chapter cannot be displayed." });
    }
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    publicCache(res);
    return res.end(JSON.stringify({ novel: novelId, number, content: stripFrontMatter(text) }));
  } catch (error) {
    return json(res, 502, { error: "The library is unavailable right now. Please try again shortly." });
  }
};
