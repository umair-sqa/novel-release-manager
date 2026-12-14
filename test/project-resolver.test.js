const test = require("node:test");
const assert = require("node:assert/strict");
const {
  isSafeRepositoryPath,
  normalizeProject,
  resolveProjectPath,
  parseLegacyIndex
} = require("../lib/project-resolver");

const project = normalizeProject({
  projectId: "ember-of-the-fallen-leaf",
  title: "Ember of the Fallen Leaf",
  type: "fanfiction",
  storage: { path: "01-FANFICTION/ember-of-the-fallen-leaf" },
  legacy: { folderSlug: "ember-of-the-fallen-leaf", stateKey: "ember-of-the-fallen-leaf" },
  universes: [{ universeId: "naruto", version: "1.0.0" }]
});
const otherProject = normalizeProject({
  projectId: "wolf-sovereign",
  title: "Wolf Sovereign",
  type: "original",
  storage: { path: "02-ORIGINAL-NOVELS/wolf-sovereign" },
  legacy: { folderSlug: "wolf-sovereign", stateKey: "wolf-sovereign" },
  universes: []
});
const projects = [project, otherProject];

test("accepts safe repository paths and rejects traversal", () => {
  assert.equal(isSafeRepositoryPath("01-FANFICTION/ember/07-CHAPTERS/CHAPTER-0001.md"), true);
  for (const path of ["../secrets", "a/../b", "/absolute/path", "a\\\\b", "a/%2e%2e/b", "a//b"]) {
    assert.equal(isSafeRepositoryPath(path), false, path);
  }
});

test("keeps stable identity, storage path and legacy release key separate", () => {
  assert.equal(project.projectId, "ember-of-the-fallen-leaf");
  assert.equal(project.storagePath, "01-FANFICTION/ember-of-the-fallen-leaf");
  assert.equal(project.stateKey, "ember-of-the-fallen-leaf");
  assert.equal(project.universes[0].version, "1.0.0");
});

test("resolves both the new and legacy absolute path aliases", () => {
  const newer = resolveProjectPath(projects, { path: "01-FANFICTION/ember-of-the-fallen-leaf/07-CHAPTERS/CHAPTER-0001.md" });
  const older = resolveProjectPath(projects, { path: "ember-of-the-fallen-leaf/07-CHAPTERS/CHAPTER-0001.md" });
  const byId = resolveProjectPath(projects, { projectId: project.projectId, path: "07-CHAPTERS/CHAPTER-0001.md" });
  assert.equal(newer.storagePath, "01-FANFICTION/ember-of-the-fallen-leaf/07-CHAPTERS/CHAPTER-0001.md");
  assert.equal(older.storagePath, newer.storagePath);
  assert.equal(byId.storagePath, newer.storagePath);
});

test("rejects traversal and paths belonging to a different project", () => {
  assert.throws(() => resolveProjectPath(projects, { projectId: project.projectId, path: "wolf-sovereign/07-CHAPTERS/CHAPTER-0001.md" }));
  assert.throws(() => resolveProjectPath(projects, { projectId: project.projectId, path: "../outside.md" }));
});

test("legacy index fallback remains readable before migration", () => {
  const fixture = [
    "| Novel | Folder | Genre | Status | Progress |",
    "| Test | [my-novel/](my-novel/) | Fantasy | IDEA | 0 chapters |"
  ].join("\n");
  const parsed = parseLegacyIndex(fixture);
  assert.equal(parsed.length, 1);
  const legacy = normalizeProject(parsed[0]);
  assert.equal(legacy.storagePath, "my-novel");
  assert.equal(legacy.stateKey, "my-novel");
});
