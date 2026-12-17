"use strict";

// Builds the public reader catalog. Only chapters whose release record says
// publicationStatus === "published" are exposed. Nothing else from the
// encrypted release state (approvals, contracts, activity, notes) leaves here.

const OWNER = "umair-sqa";
const REPO = "my-novels";

function cleanTitle(filename) {
  return filename.replace(/^CHAPTER-\d+-?/i, "").replace(/\.md$/i, "").replace(/[-_]/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase()).trim();
}

function rawUrl(path) {
  return "https://raw.githubusercontent.com/" + OWNER + "/" + REPO + "/main/" +
    path.split("/").map(encodeURIComponent).join("/");
}

function novelRecord(state, project) {
  const novels = (state && state.novels) || {};
  return novels[project.stateKey] || novels[project.folder] || novels[project.projectId] || null;
}

function publishedChapters(record) {
  const chapters = (record && record.chapters) || {};
  const out = new Map();
  for (const [key, value] of Object.entries(chapters)) {
    const number = Number(key);
    if (!Number.isInteger(number) || number < 1) continue;
    if (value && value.publicationStatus === "published") {
      out.set(number, typeof value.updatedAt === "string" ? value.updatedAt : "");
    }
  }
  return out;
}

function safeListingUrl(value) {
  const url = String(value || "");
  return /^https:\/\/(www\.|m\.)?webnovel\.com\/[^\s"'<>]*$/i.test(url) ? url : "";
}

function chapterFilesFor(project, files) {
  const prefix = project.storagePath + "/07-CHAPTERS/";
  const byNumber = new Map();
  for (const file of files) {
    if (file.type !== "blob" || !file.path.startsWith(prefix)) continue;
    const name = file.path.slice(prefix.length);
    if (name.includes("/")) continue;
    const match = name.match(/^CHAPTER-(\d+).*\.md$/i);
    if (!match) continue;
    const number = Number(match[1]);
    if (!byNumber.has(number)) byNumber.set(number, file.path);
  }
  return byNumber;
}

function coverFor(project, files) {
  const cover = files.find((file) =>
    file.type === "blob" && file.path.startsWith(project.storagePath + "/") &&
    /\.(png|jpe?g|webp)$/i.test(file.path) &&
    !/(archive|revision|research)/i.test(file.path) &&
    /(^|\/)(cover|artwork|assets?)(\/|$)|cover\./i.test(file.path)
  );
  return cover ? rawUrl(cover.path) : "";
}

function buildCatalog(projects, files, state) {
  const novels = [];
  for (const project of projects) {
    const record = novelRecord(state, project);
    const published = publishedChapters(record);
    if (!published.size) continue;
    const paths = chapterFilesFor(project, files);
    const chapters = [];
    for (const [number, releasedAt] of published) {
      const path = paths.get(number);
      if (!path) continue;
      chapters.push({ number, title: cleanTitle(path.split("/").pop()) || "Chapter " + number, releasedAt });
    }
    if (!chapters.length) continue;
    chapters.sort((a, b) => a.number - b.number);
    const latestAt = chapters.reduce((max, ch) => (ch.releasedAt > max ? ch.releasedAt : max), "");
    novels.push({
      id: project.folder,
      title: String(project.title || project.projectId),
      genre: String(project.genre || ""),
      type: project.type === "fanfiction" ? "fanfiction" : "original",
      synopsis: String(project.synopsis || project.description || project.logline || ""),
      coverUrl: coverFor(project, files),
      webNovelUrl: safeListingUrl(record && record.contract && record.contract.webNovelUrl),
      chapters,
      latestAt
    });
  }
  novels.sort((a, b) => (b.latestAt || "").localeCompare(a.latestAt || "") || a.title.localeCompare(b.title));
  return novels;
}

function resolvePublishedChapter(projects, files, state, novelId, number) {
  const project = projects.find((item) => item.folder === novelId);
  if (!project) return null;
  if (!publishedChapters(novelRecord(state, project)).has(number)) return null;
  const path = chapterFilesFor(project, files).get(number);
  return path ? { project, path, rawUrl: rawUrl(path) } : null;
}

function stripFrontMatter(markdown) {
  return String(markdown || "").replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
}

module.exports = { buildCatalog, resolvePublishedChapter, publishedChapters, stripFrontMatter, cleanTitle };
