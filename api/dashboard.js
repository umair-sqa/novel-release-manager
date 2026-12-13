const { json, isAuthenticated, bearerToken, githubFetch } = require("../lib/server");

const OWNER = "umair-sqa";
const NOVELS_REPO = "my-novels";
const WRITING_REPO = "novel-prompt-book";
const REVIEW_REPO = "novel-review-prompt-book";

function parseNovelIndex(markdown) {
  const rows = [];
  for (const line of markdown.split("\n")) {
    const match = line.match(/^\|\s*([^|]+)\|\s*\[([^\]]+)\]\(([^)]+)\)\s*\|\s*([^|]+)\|\s*([^|]+)\|\s*([^|]+)\|\s*$/);
    if (!match) continue;
    const title = match[1].trim();
    const folder = match[3].split("/")[0];
    if (!folder || title === "Novel" || folder.startsWith("---")) continue;
    rows.push({
      title,
      folder,
      genre: match[4].trim(),
      status: match[5].trim(),
      progress: match[6].trim()
    });
  }
  return rows;
}

function cleanTitle(filename) {
  return filename.replace(/^CHAPTER-\d+-?/i, "").replace(/\.md$/i, "").replace(/[-_]/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function inferEvidence(slug, number) {
  if (slug === "naruto-the-world-madara-could-not-control" && (number === 78 || number === 79)) {
    return { gate: "12-category PASS", approval: "Promoted in GitHub ledger", note: "Release register records a target slot, not verified WebNovel publication.", targetDate: number === 78 ? "2027-01-02" : "2027-01-03" };
  }
  if (slug === "the-last-winter-of-wyrm" && number <= 20) {
    return { gate: "PASS with scope restrictions", approval: "Canon baseline through Chapter 20", note: "Restricted manuscript gate only; not external publication approval." };
  }
  if (slug === "the-last-winter-of-wyrm" && number >= 21 && number <= 34) {
    return { gate: "PASS with watchpoints", approval: "Non-canon continuation draft", note: "Chapters 21–34 remain quarantined continuation drafts." };
  }
  if (slug === "ember-of-the-fallen-leaf" && [1, 3, 4].includes(number)) {
    return { gate: "Author-approved", approval: "Approved", note: "Approval recorded in the release register." };
  }
  if (slug === "ember-of-the-fallen-leaf" && number === 2) {
    return { gate: "Rebuild authorized", approval: "Not approved", note: "v0.4 is a working source for a fresh rebuild; it is not approved text." };
  }
  if (slug === "ember-of-the-fallen-leaf" && number >= 5) {
    return { gate: "Not approved", approval: "Awaiting author approval", note: "The release register does not record author approval for this chapter." };
  }
  if (slug === "wolf-sovereign" && number === 6) {
    return { gate: "Active text not reviewed", approval: "Unapproved", note: "A historical PASS belongs to a different archived rewrite candidate." };
  }
  if (slug === "the-shadow-that-cultivates") {
    return { gate: "Legacy manuscript", approval: "Rebuild paused", note: "Legacy chapters are not the rebuilt manuscript; rebuild Chapter 1 candidates are on separate branches." };
  }
  return { gate: "Not specified", approval: "Not recorded", note: "No chapter-specific approval evidence was found in the release register." };
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET") return json(res, 405, { error: "Method not allowed." });
  if (!isAuthenticated(req)) return json(res, 401, { error: "Authentication required." });
  const token = bearerToken(req);
  try {
    const base = "https://api.github.com/repos/" + OWNER + "/" + NOVELS_REPO;
    const [indexFile, registerFile, tree, branches, pulls] = await Promise.all([
      githubFetch(base + "/contents/NOVEL-INDEX.md"),
      githubFetch(base + "/contents/RELEASE-REGISTER.md"),
      githubFetch(base + "/git/trees/main?recursive=1"),
      githubFetch(base + "/branches?per_page=100"),
      githubFetch(base + "/pulls?state=open&per_page=100")
    ]);
    const index = Buffer.from(indexFile.content, "base64").toString("utf8");
    const register = Buffer.from(registerFile.content, "base64").toString("utf8");
    const files = Array.isArray(tree.tree) ? tree.tree : [];
    const indexRows = parseNovelIndex(index);
    const novels = indexRows.map((row) => {
      const chapterFiles = files
        .filter((file) => file.type === "blob" && file.path.startsWith(row.folder + "/07-CHAPTERS/") && /^CHAPTER-\d+.*\.md$/i.test(file.path.split("/").pop()))
        .sort((a, b) => a.path.localeCompare(b.path));
      const chapters = chapterFiles.map((file) => {
        const match = file.path.match(/CHAPTER-(\d+)/i);
        const number = match ? Number(match[1]) : 0;
        const evidence = inferEvidence(row.folder, number);
        return {
          number,
          title: cleanTitle(file.path.split("/").pop()),
          path: file.path,
          sha: file.sha,
          url: "https://github.com/" + OWNER + "/" + NOVELS_REPO + "/blob/main/" + file.path,
          evidence,
          platformStatus: "Unverified"
        };
      });
      const novelFiles = files.filter(file => file.type === "blob" && file.path.startsWith(row.folder + "/"));
      const markdownFiles = novelFiles.filter(file => /\.md$/i.test(file.path) && !/(^|\/)(07-CHAPTERS|chapters|10-ARCHIVE|archive|11-REVISION|revision|09-RESEARCH|research)(\/|$)/i.test(file.path));
      const documents = markdownFiles.map(file => {
        const relative=file.path.slice(row.folder.length+1),base=relative.split("/").pop(),normalized=base.toLowerCase();
        let category="about";
        if(/character|cast|relationship/.test(normalized))category="characters";
        else if(/world|setting|ecology|biology|geography|climate|fauna|magic|physical|civilization|atlas/.test(normalized))category="worldbuilding";
        else if(/outline|structure|roadmap|arc|plan/.test(normalized))category="outlines";
        else if(/continuity|timeline|canon|ledger|chronology/.test(normalized)||relative.startsWith("08-CONTINUITY/"))category="storybook";
        else if(/novel.brief/.test(normalized))category="about";
        else if(/story.book|story.bible|readme/.test(normalized))category="storybook";
        return {title:base.replace(/\.md$/i,"").replace(/^\d+-/,"").replace(/[-_]/g," ").replace(/\b\w/g,letter=>letter.toUpperCase()),path:file.path,category,url:"https://github.com/"+OWNER+"/"+NOVELS_REPO+"/blob/main/"+file.path,size:file.size};
      });
      const coverFile=novelFiles.find(file=>/\.(png|jpe?g|webp)$/i.test(file.path)&&!/(archive|revision|research)/i.test(file.path)&&/(^|\/)(cover|artwork|assets?)(\/|$)|cover\./i.test(file.path));
      const registerRow = register.split("\\n").find((line) => line.includes("(" + row.folder + "/)"));
      return {
        ...row,
        description: "",
        coverUrl: coverFile ? "https://raw.githubusercontent.com/" + OWNER + "/" + NOVELS_REPO + "/main/" + coverFile.path.split("/").map(encodeURIComponent).join("/") : "",
        documents,
        chapterCount: chapters.length,
        chapters,
        releaseEvidence: registerRow || "",
        repositoryUrl: "https://github.com/" + OWNER + "/" + NOVELS_REPO + "/tree/main/" + row.folder
      };
    });
    const privateRepos = [
      { name: WRITING_REPO, label: "Writing prompt book" },
      { name: REVIEW_REPO, label: "Review prompt book" }
    ];
    const promptConnections = await Promise.all(privateRepos.map(async (repo) => {
      if (!token) return { ...repo, connected: false, reason: "Token required for private repository access." };
      try {
        const result = await githubFetch("https://api.github.com/repos/" + OWNER + "/" + repo.name, token);
        return { ...repo, connected: true, branch: result.default_branch, url: result.html_url };
      } catch (error) {
        return { ...repo, connected: false, reason: error.status === 404 ? "Token cannot access this private repository." : error.message };
      }
    }));
    return json(res, 200, {
      syncedAt: new Date().toISOString(),
      source: { repository: OWNER + "/" + NOVELS_REPO, branch: "main", commit: tree.sha, updated: tree.truncated ? "Partial tree response" : "Complete tree response" },
      novels,
      totalChapters: novels.reduce((sum, novel) => sum + novel.chapterCount, 0),
      branches: branches.map((branch) => branch.name),
      openPullRequests: pulls.map((pr) => ({ number: pr.number, title: pr.title, url: pr.html_url, draft: pr.draft, head: pr.head && pr.head.ref, base: pr.base && pr.base.ref })),
      promptConnections,
      notes: [
        "GitHub chapter presence does not prove WebNovel publication.",
        "Platform publication is unverified until manually recorded or independently verified.",
        "Only chapter-specific evidence recorded in RELEASE-REGISTER.md is pre-populated."
      ]
    });
  } catch (error) {
    return json(res, error.status || 502, { error: error.message || "Unable to synchronize GitHub repositories." });
  }
};
