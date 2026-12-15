const { json, isAuthenticated, bearerToken, githubFetch } = require("../lib/server");
const { loadProjectRegistry, loadUniverseIndex } = require("../lib/project-resolver");

const OWNER = "umair-sqa";
const NOVELS_REPO = "my-novels";
const WRITING_REPO = "novel-prompt-book";
const REVIEW_REPO = "novel-review-prompt-book";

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

function universeDocumentCategory(relative) {
  const name = String(relative || "").split("/").pop().toLowerCase();
  if (/character|cast|directory/.test(name)) return "characters";
  if (/chronolog|timeline|history|arc/.test(name)) return "chronology";
  if (/geograph|nation|map|location|world.build/.test(name)) return "geography";
  if (/society|organization|clan|bloodline|politic|culture/.test(name)) return "society";
  if (/chakra|technique|ability|mechanic|power|beast|summon|magic/.test(name)) return "systems";
  if (/relationship|dialogue|voice/.test(name)) return "relationships";
  if (/anime|film|novel|media|manga|game|ova/.test(name)) return "media";
  if (/glossary|terminology|dictionary/.test(name)) return "terminology";
  if (/source|audit|verification|gap|intake|evidence|claim/.test(name)) return "sources";
  if (/overview|canon|readme/.test(name)) return "overview";
  return "reference";
}

function safeRawUrl(path) {
  return "https://raw.githubusercontent.com/" + OWNER + "/" + NOVELS_REPO + "/main/" +
    path.split("/").map(encodeURIComponent).join("/");
}

function documentCategory(relative) {
  const base = relative.split("/").pop();
  const normalized = base.toLowerCase();
  if (/character|cast|relationship/.test(normalized)) return "characters";
  if (/world|setting|ecology|biology|geography|climate|fauna|magic|physical|civilization|atlas/.test(normalized)) return "worldbuilding";
  if (/outline|structure|roadmap|arc|plan/.test(normalized)) return "outlines";
  if (/continuity|timeline|canon|ledger|chronology/.test(normalized) || relative.startsWith("08-CONTINUITY/")) return "storybook";
  if (/novel.brief/.test(normalized)) return "about";
  if (/story.book|story.bible|readme/.test(normalized)) return "storybook";
  return "about";
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET") return json(res, 405, { error: "Method not allowed." });
  if (!isAuthenticated(req)) return json(res, 401, { error: "Authentication required." });
  const token = bearerToken(req);
  try {
    const base = "https://api.github.com/repos/" + OWNER + "/" + NOVELS_REPO;
    const [registerFile, tree, branches, pulls, projects, universeIndex] = await Promise.all([
      githubFetch(base + "/contents/RELEASE-REGISTER.md?ref=main", token),
      githubFetch(base + "/git/trees/main?recursive=1", token),
      githubFetch(base + "/branches?per_page=100", token),
      githubFetch(base + "/pulls?state=open&per_page=100", token),
      loadProjectRegistry(token),
      loadUniverseIndex(token).catch(() => ({ schemaVersion: 1, universes: [] }))
    ]);
    if (tree.truncated) throw new Error("GitHub returned a truncated manuscript tree. Refresh again before using incomplete data.");
    const register = Buffer.from(registerFile.content, "base64").toString("utf8");
    const files = Array.isArray(tree.tree) ? tree.tree : [];
    const novels = projects.map((row) => {
      const chapterPrefix = row.storagePath + "/07-CHAPTERS/";
      const chapterFiles = files
        .filter((file) => file.type === "blob" && file.path.startsWith(chapterPrefix) && /^CHAPTER-\d+.*\.md$/i.test(file.path.split("/").pop()))
        .sort((a, b) => a.path.localeCompare(b.path));
      const chapters = chapterFiles.map((file) => {
        const match = file.path.match(/CHAPTER-(\d+)/i);
        const number = match ? Number(match[1]) : 0;
        return {
          number,
          title: cleanTitle(file.path.split("/").pop()),
          path: file.path,
          sha: file.sha,
          url: "https://github.com/" + OWNER + "/" + NOVELS_REPO + "/blob/main/" + file.path.split("/").map(encodeURIComponent).join("/"),
          evidence: inferEvidence(row.folder, number),
          platformStatus: "Unverified"
        };
      });
      const projectFiles = files.filter((file) => file.type === "blob" && file.path.startsWith(row.storagePath + "/"));
      const markdownFiles = projectFiles.filter((file) =>
        /\.md$/i.test(file.path) &&
        !/(^|\/)(07-CHAPTERS|chapters|10-ARCHIVE|archive|11-REVISION|revision|09-RESEARCH|research)(\/|$)/i.test(file.path)
      );
      const documents = markdownFiles.map((file) => {
        const relative = file.path.slice(row.storagePath.length + 1);
        const baseName = relative.split("/").pop();
        return {
          title: baseName.replace(/\.md$/i, "").replace(/^\d+-/, "").replace(/[-_]/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase()),
          path: file.path,
          category: documentCategory(relative),
          url: "https://github.com/" + OWNER + "/" + NOVELS_REPO + "/blob/main/" + file.path.split("/").map(encodeURIComponent).join("/"),
          size: file.size
        };
      });
      const coverFile = projectFiles.find((file) =>
        /\.(png|jpe?g|webp)$/i.test(file.path) &&
        !/(archive|revision|research)/i.test(file.path) &&
        /(^|\/)(cover|artwork|assets?)(\/|$)|cover\./i.test(file.path)
      );
      const registerRow = register.split(/\r?\n/).find((line) => line.includes("(" + row.storagePath + "/)"));
      return {
        ...row,
        description: "",
        coverUrl: coverFile ? safeRawUrl(coverFile.path) : "",
        documents,
        chapterCount: chapters.length,
        chapters,
        releaseEvidence: registerRow || "",
        repositoryUrl: "https://github.com/" + OWNER + "/" + NOVELS_REPO + "/tree/main/" + row.storagePath,
        universes: row.universes || []
      };
    });
    const universeRecords = Array.isArray(universeIndex.universes) ? universeIndex.universes : [];
    const universes = universeRecords.map((universe) => {
      const prefix = String(universe.path || "");
      const documents = files
        .filter((file) => file.type === "blob" && prefix && file.path.startsWith(prefix + "/") && /\.md$/i.test(file.path))
        .map((file) => {
          const relative = file.path.slice(prefix.length + 1);
          const filename = relative.split("/").pop();
          return {
            title: filename.replace(/\.md$/i, "").replace(/^\d+-/, "").replace(/[-_]/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase()),
            path: file.path,
            relativePath: relative,
            category: universeDocumentCategory(relative),
            url: "https://github.com/" + OWNER + "/" + NOVELS_REPO + "/blob/main/" + file.path.split("/").map(encodeURIComponent).join("/"),
            size: file.size
          };
        })
        .sort((a, b) => a.path.localeCompare(b.path));
      return {
        ...universe,
        documents,
        documentCount: documents.length,
        linkedProjects: novels.filter((novel) => novel.universes.some((ref) => ref.universeId === universe.universeId))
          .map((novel) => ({ projectId: novel.projectId, title: novel.title, folder: novel.folder, storagePath: novel.storagePath }))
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
      source: { repository: OWNER + "/" + NOVELS_REPO, branch: "main", commit: tree.sha, updated: "Complete tree response" },
      projects: novels,
      novels,
      universes,
      totalChapters: novels.reduce((sum, novel) => sum + novel.chapterCount, 0),
      branches: branches.map((branch) => branch.name),
      openPullRequests: pulls.map((pr) => ({ number: pr.number, title: pr.title, url: pr.html_url, draft: pr.draft, head: pr.head && pr.head.ref, base: pr.base && pr.base.ref })),
      promptConnections,
      notes: [
        "Project identity is a stable projectId; legacy folder slugs remain the release-state key during compatibility.",
        "Projects use pinned shared-universe versions. A newer universe version is never adopted automatically.",
        "GitHub chapter presence does not prove WebNovel publication.",
        "Platform publication is unverified until manually recorded or independently verified.",
        "Only chapter-specific evidence recorded in RELEASE-REGISTER.md is pre-populated.",
        "Dashboard chapter counts are raw CHAPTER-* Markdown files present in the repository; they may differ from dated Release Register snapshots and are not approval or canon counts."
      ]
    });
  } catch (error) {
    return json(res, error.status || 502, { error: error.message || "Unable to synchronize GitHub repositories." });
  }
};
