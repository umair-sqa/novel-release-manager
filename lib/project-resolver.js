const { githubFetch } = require("./server");

const OWNER = "umair-sqa";
const REPO = "my-novels";

function isSafeRepositoryPath(value) {
  if (typeof value !== "string" || !value || value.length > 800) return false;
  if (value.startsWith("/") || value.includes("\\") || value.includes("\0") || value.includes("?") || value.includes("#")) return false;
  if (/%2f|%5c|%2e/i.test(value)) return false;
  return value.split("/").every((part) => part && part !== "." && part !== "..");
}

function normalizeProject(record) {
  if (!record || typeof record !== "object") throw new Error("Invalid project manifest.");
  const projectId = String(record.projectId || "");
  const slug = /^[a-z0-9][a-z0-9-]{0,99}$/i;
  if (!slug.test(projectId)) throw new Error("Project manifest has an invalid projectId.");
  const storagePath = String((record.storage && record.storage.path) || record.storagePath || record.path || "");
  if (!isSafeRepositoryPath(storagePath)) throw new Error("Project manifest has an unsafe storage path.");
  const isLegacyRoot = record.allowLegacyRoot === true && storagePath === projectId;
  if (!isLegacyRoot && !/^(01-FANFICTION|02-ORIGINAL-NOVELS)\//.test(storagePath)) {
    throw new Error("Project storage path is outside a registered project section.");
  }
  const legacySlug = String((record.legacy && record.legacy.folderSlug) || record.legacyFolderSlug || projectId);
  if (!slug.test(legacySlug)) throw new Error("Project manifest has an invalid legacy folder alias.");
  const universes = Array.isArray(record.universes) ? record.universes.filter((item) =>
    item && /^[a-z0-9][a-z0-9-]*$/i.test(String(item.universeId || "")) &&
    /^\d+\.\d+\.\d+$/.test(String(item.version || ""))
  ) : [];
  return {
    ...record,
    projectId,
    folder: legacySlug,
    stateKey: String((record.legacy && record.legacy.stateKey) || record.stateKey || legacySlug),
    storagePath,
    type: record.type === "fanfiction" ? "fanfiction" : "original",
    universes
  };
}

function findProject(projects, identifier) {
  const value = String(identifier || "");
  if (!value) return null;
  return projects.find((project) =>
    project.projectId === value || project.folder === value || project.stateKey === value
  ) || null;
}

function resolveProjectPath(projects, options) {
  const opts = options || {};
  const requested = String(opts.path || "");
  let project = opts.projectId ? findProject(projects, opts.projectId) : null;
  let relativePath = requested;

  if (requested) {
    if (!isSafeRepositoryPath(requested)) throw new Error("Invalid repository path.");
    const match = projects.find((item) =>
      requested === item.storagePath || requested.startsWith(item.storagePath + "/") ||
      requested === item.folder || requested.startsWith(item.folder + "/")
    );
    if (match) {
      if (project && match.projectId !== project.projectId) throw new Error("Path does not belong to the selected project.");
      project = match;
      if (requested === match.storagePath || requested === match.folder) relativePath = "";
      else if (requested.startsWith(match.storagePath + "/")) relativePath = requested.slice(match.storagePath.length + 1);
      else relativePath = requested.slice(match.folder.length + 1);
    }
  }

  if (!project) throw new Error("Project was not found. Refresh the portfolio and try again.");
  if (relativePath && !isSafeRepositoryPath(relativePath)) throw new Error("Invalid project-relative path.");
  return {
    project,
    relativePath,
    storagePath: relativePath ? project.storagePath + "/" + relativePath : project.storagePath,
    legacyPath: relativePath ? project.folder + "/" + relativePath : project.folder
  };
}

function parseLegacyIndex(markdown) {
  const rows = [];
  for (const line of String(markdown || "").split(/\r?\n/)) {
    const match = line.match(/^\|\s*([^|]+)\|\s*\[([^\]]+)\]\(([^)]+)\)\s*\|\s*([^|]+)\|\s*([^|]+)\|\s*([^|]+)\|\s*$/);
    if (!match) continue;
    const title = match[1].trim();
    const folder = match[3].split("/")[0];
    if (!folder || title === "Novel" || folder.startsWith("---")) continue;
    const fanfiction = folder === "naruto-the-world-madara-could-not-control" || folder === "ember-of-the-fallen-leaf";
    rows.push({
      projectId: folder,
      title,
      type: fanfiction ? "fanfiction" : "original",
      status: match[5].trim(),
      genre: match[4].trim(),
      folder,
      stateKey: folder,
      storagePath: folder,
      path: folder,
      allowLegacyRoot: true,
      universes: []
    });
  }
  return rows;
}

async function readJsonFile(path, token) {
  const url = "https://api.github.com/repos/" + OWNER + "/" + REPO + "/contents/" +
    path.split("/").map(encodeURIComponent).join("/") + "?ref=main";
  const file = await githubFetch(url, token);
  if (file.type !== "file" || file.encoding !== "base64" || typeof file.content !== "string") {
    throw new Error("GitHub did not return a readable " + path + " file.");
  }
  return JSON.parse(Buffer.from(file.content.replace(/\s/g, ""), "base64").toString("utf8"));
}

async function loadProjectRegistry(token) {
  let index;
  try {
    index = await readJsonFile("PROJECT-INDEX.json", token);
  } catch (error) {
    if (error.status !== 404) throw error;
    const legacy = await githubFetch("https://api.github.com/repos/" + OWNER + "/" + REPO + "/contents/NOVEL-INDEX.md?ref=main", token);
    const markdown = Buffer.from(legacy.content, "base64").toString("utf8");
    return parseLegacyIndex(markdown).map(normalizeProject);
  }
  if (!index || !Array.isArray(index.projects)) throw new Error("PROJECT-INDEX.json is invalid.");
  const records = await Promise.all(index.projects.map(async (item) => {
    const manifestPath = String(item.manifest || "");
    if (!isSafeRepositoryPath(manifestPath)) throw new Error("Project index contains an unsafe manifest path.");
    try {
      const manifest = await readJsonFile(manifestPath, token);
      return normalizeProject({
        ...manifest,
        path: item.path,
        legacyFolderSlug: item.legacyFolderSlug || (manifest.legacy && manifest.legacy.folderSlug)
      });
    } catch (error) {
      if (error.status === 404) return normalizeProject(item);
      throw error;
    }
  }));
  const ids = new Set();
  const paths = new Set();
  for (const item of records) {
    if (ids.has(item.projectId) || paths.has(item.storagePath)) throw new Error("Project index contains duplicate project identities or paths.");
    ids.add(item.projectId);
    paths.add(item.storagePath);
  }
  return records;
}

async function loadUniverseIndex(token) {
  return readJsonFile("UNIVERSE-INDEX.json", token);
}

module.exports = {
  isSafeRepositoryPath,
  normalizeProject,
  findProject,
  resolveProjectPath,
  parseLegacyIndex,
  loadProjectRegistry,
  loadUniverseIndex
};
