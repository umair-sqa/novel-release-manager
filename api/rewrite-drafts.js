const { json, isAuthenticated, bearerToken, githubFetch } = require("../lib/server");

const OWNER = "umair-sqa";
const REPO = "my-novels";
const BRANCH = "rewrite/uchiha-sovereign-book1";
const PROJECT_ID = "naruto-the-world-madara-could-not-control";
const ROOT = "01-FANFICTION/naruto-the-world-madara-could-not-control/_pipeline/rewrite/book1/";
const CACHE_TTL_MS = 5 * 60 * 1000;
const inventoryCache = new Map();

const ARC_LABELS = {
  "arc01-the-wars-last-night": "Arc 1 · The War's Last Night",
  "arc02-founding": "Arc 2 · Founding",
  "arc03-the-lab-children": "Arc 3 · The Lab Children",
  "arc04-charter-and-crown": "Arc 4 · Charter and Crown",
  "arc05-the-salt-sale": "Arc 5 · The Salt Sale",
  "arc06-trial-and-the-border": "Arc 6 · Trial and the Border"
};

function decode(file) {
  return Buffer.from(String(file.content || "").replace(/\s/g, ""), "base64").toString("utf8");
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET") return json(res, 405, { error: "Method not allowed." });
  if (!isAuthenticated(req)) return json(res, 401, { error: "Authentication required." });

  try {
    const token = bearerToken(req);
    const base = "https://api.github.com/repos/" + OWNER + "/" + REPO;
    const branch = await githubFetch(base + "/branches/" + encodeURIComponent(BRANCH), token);
    const commit = branch && branch.commit && branch.commit.sha;
    if (!/^[a-f0-9]{40}$/i.test(String(commit || ""))) {
      throw new Error("GitHub did not return a valid rewrite branch commit.");
    }

    const cached = inventoryCache.get(commit);
    if (cached && cached.expiresAt > Date.now()) {
      res.setHeader("Cache-Control", "private, max-age=300");
      return json(res, 200, cached.payload);
    }

    const tree = await githubFetch(base + "/git/trees/" + commit + "?recursive=1", token);
    if (tree.truncated || !Array.isArray(tree.tree)) {
      throw new Error("GitHub returned an incomplete rewrite tree. Retry after the rate limit resets.");
    }

    const readmePath = ROOT + "README.md";
    const readmeFile = await githubFetch(base + "/contents/" + readmePath.split("/").map(encodeURIComponent).join("/") + "?ref=" + encodeURIComponent(commit), token);
    const readme = readmeFile && readmeFile.type === "file" ? decode(readmeFile) : "";
    const metadata = new Map();
    const tick = String.fromCharCode(96);
    for (const line of readme.split(/\r?\n/)) {
      const cells = line.split("|").map((cell) => cell.trim());
      if (cells.length < 5 || !/^\d+$/.test(cells[1] || "")) continue;
      const number = Number(cells[1]);
      const relativePath = (cells[4] || "").replaceAll(tick, "").trim().split(/\s+\(/)[0];
      if (!/^arc\d{2}-[a-z0-9-]+\/chapter_\d{2}\.md$/i.test(relativePath)) continue;
      metadata.set(number, { title: cells[2] || "Chapter " + number, pov: cells[3] || "Not listed in README" });
    }

    const chapters = tree.tree.filter((file) =>
      file.type === "blob" &&
      file.path.startsWith(ROOT) &&
      /^arc\d{2}-[a-z0-9-]+\/chapter_\d{2}\.md$/i.test(file.path.slice(ROOT.length))
    ).map((file) => {
      const match = file.path.match(/chapter_(\d{2})\.md$/i);
      const number = Number(match[1]);
      const info = metadata.get(number) || {};
      const arcId = file.path.slice(ROOT.length).split("/")[0];
      return {
        number,
        title: info.title || "Chapter " + number,
        pov: info.pov || "Not listed in README",
        arcId,
        arcTitle: ARC_LABELS[arcId] || arcId.replace(/^arc\d+-/, "").replace(/-/g, " "),
        book: number <= 55 ? 1 : 2,
        path: file.path,
        sha: file.sha,
        url: "https://github.com/" + OWNER + "/" + REPO + "/blob/" + BRANCH + "/" + file.path.split("/").map(encodeURIComponent).join("/"),
        ref: BRANCH,
        draft: true
      };
    }).sort((a, b) => a.number - b.number);

    const reviewPath = "review-drafts/uchiha-sovereign/chapter-336-the-mark.md";
    const reviewBase = "https://api.github.com/repos/" + OWNER + "/novel-release-manager";
    const reviewFile = await githubFetch(reviewBase + "/contents/" + reviewPath.split("/").map(encodeURIComponent).join("/") + "?ref=main", token);
    if (reviewFile.type !== "file" || reviewFile.encoding !== "base64" || typeof reviewFile.content !== "string") {
      throw new Error("GitHub did not return the latest Uchiha Sovereign review draft.");
    }
    const reviewContent = decode(reviewFile);
    const latestReviewChapter = {
      number: 336,
      title: "The Mark",
      arcId: "arc22-scouts",
      arcTitle: "Arc 22 · Scouts",
      pov: "Toki",
      path: reviewPath,
      sha: reviewFile.sha,
      url: "https://github.com/umair-sqa/novel-release-manager/blob/main/" + reviewPath,
      ref: "manager-review",
      draft: true,
      reviewDraft: true,
      sourceLabel: "Arc 22 review manuscript",
      words: reviewContent.trim() ? reviewContent.trim().split(/\\s+/).length : 0
    };

    const payload = {
      projectId: PROJECT_ID,
      branch: BRANCH,
      commit,
      total: chapters.length,
      book1Count: chapters.filter((chapter) => chapter.book === 1).length,
      book2Count: chapters.filter((chapter) => chapter.book === 2).length,
      chapters,
      latestReviewChapter
    };
    inventoryCache.set(commit, { payload, expiresAt: Date.now() + CACHE_TTL_MS });
    res.setHeader("Cache-Control", "private, max-age=300");
    return json(res, 200, payload);
  } catch (error) {
    return json(res, error.status || 502, { error: error.message || "Unable to load the Uchiha Sovereign rewrite inventory." });
  }
};
