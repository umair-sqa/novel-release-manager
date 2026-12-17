const test = require("node:test");
const assert = require("node:assert/strict");
const { buildCatalog, resolvePublishedChapter, stripFrontMatter } = require("../lib/public-catalog");

const projects = [
  { projectId: "uchiha", folder: "naruto-x", stateKey: "naruto-x", storagePath: "01-FANFICTION/naruto-x", title: "Uchiha Sovereign", type: "fanfiction", genre: "Action" },
  { projectId: "wyrm", folder: "wyrm", stateKey: "wyrm", storagePath: "02-ORIGINAL-NOVELS/wyrm", title: "Wyrm", type: "original" }
];
const files = [
  { type: "blob", path: "01-FANFICTION/naruto-x/07-CHAPTERS/CHAPTER-01-the-fall.md" },
  { type: "blob", path: "01-FANFICTION/naruto-x/07-CHAPTERS/CHAPTER-02-ashes.md" },
  { type: "blob", path: "01-FANFICTION/naruto-x/07-CHAPTERS/CHAPTER-03-secret.md" },
  { type: "blob", path: "02-ORIGINAL-NOVELS/wyrm/07-CHAPTERS/CHAPTER-01.md" }
];
const state = {
  version: 1,
  activity: [{ secret: true }],
  novels: {
    "naruto-x": {
      contract: { status: "Contracted", webNovelUrl: "https://www.webnovel.com/book/123", decisionDate: "2027-01-01" },
      chapters: {
        1: { publicationStatus: "published", approval: "approved", updatedAt: "2026-12-01T00:00:00Z" },
        2: { publicationStatus: "published", updatedAt: "2026-12-05T00:00:00Z" },
        3: { publicationStatus: "scheduled", approval: "approved" }
      }
    },
    wyrm: { chapters: { 1: { approval: "approved" } } }
  }
};

test("lists only released chapters and novels with releases", () => {
  const catalog = buildCatalog(projects, files, state);
  assert.equal(catalog.length, 1);
  assert.deepEqual(catalog[0].chapters.map((c) => c.number), [1, 2]);
  assert.equal(catalog[0].chapters[1].title, "Ashes");
  assert.equal(catalog[0].webNovelUrl, "https://www.webnovel.com/book/123");
  assert.equal(catalog[0].latestAt, "2026-12-05T00:00:00Z");
});

test("leaks no private release metadata", () => {
  const text = JSON.stringify(buildCatalog(projects, files, state));
  for (const word of ["approval", "Contracted", "decisionDate", "activity", "scheduled", "secret"]) assert.ok(!text.includes(word), word);
});

test("refuses unreleased or unknown chapters", () => {
  assert.ok(resolvePublishedChapter(projects, files, state, "naruto-x", 2));
  assert.equal(resolvePublishedChapter(projects, files, state, "naruto-x", 3), null);
  assert.equal(resolvePublishedChapter(projects, files, state, "wyrm", 1), null);
  assert.equal(resolvePublishedChapter(projects, files, state, "nope", 1), null);
});

test("ignores non-WebNovel listing URLs", () => {
  const s = structuredClone(state);
  s.novels["naruto-x"].contract.webNovelUrl = "javascript:alert(1)";
  assert.equal(buildCatalog(projects, files, s)[0].webNovelUrl, "");
});

test("strips YAML front matter", () => {
  assert.equal(stripFrontMatter("---\nstatus: draft\n---\n# Chapter 1\nText"), "# Chapter 1\nText");
});
