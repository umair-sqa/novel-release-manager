const { deflateRawSync } = require("zlib");
const { json, isAuthenticated, bearerToken, githubFetch } = require("../lib/server");
const { loadProjectRegistry, findProject } = require("../lib/project-resolver");

const OWNER = "umair-sqa";
const REPO = "my-novels";
const MAX_FILES = 800;
const MAX_TOTAL_BYTES = 40 * 1024 * 1024;
const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function zipDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  };
}
function buildZip(entries) {
  const localParts = [], centralParts = [];
  let offset = 0;
  const stamp = zipDateTime();
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const raw = entry.data;
    const compressed = deflateRawSync(raw, { level: 6 });
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(stamp.time, 10);
    local.writeUInt16LE(stamp.date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(stamp.time, 12);
    central.writeUInt16LE(stamp.date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralDirectory, end]);
}
async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await worker(items[index]);
    }
  }));
  return results;
}
module.exports = async function handler(req, res) {
  if (req.method !== "GET") return json(res, 405, { error: "Method not allowed." });
  if (!isAuthenticated(req)) return json(res, 401, { error: "Authentication required." });
  const query = req.query || {};
  const identifier = String(query.projectId || query.novel || "");
  if (!/^[a-z0-9-]{1,100}$/i.test(identifier)) return json(res, 400, { error: "A valid project ID or legacy folder is required." });
  try {
    const token = bearerToken(req);
    const projects = await loadProjectRegistry(token);
    const project = findProject(projects, identifier);
    if (!project) return json(res, 404, { error: "Project was not found in the current project index." });
    const storagePath = project.storagePath;
    const tree = await githubFetch("https://api.github.com/repos/" + OWNER + "/" + REPO + "/git/trees/main?recursive=1", token);
    if (!Array.isArray(tree.tree) || tree.truncated) {
      return json(res, 502, { error: "GitHub returned an incomplete repository file listing. Try again later." });
    }
    const files = tree.tree.filter(file =>
      file.type === "blob" &&
      file.path.startsWith(storagePath + "/") &&
      /\.md$/i.test(file.path)
    ).sort((a, b) => a.path.localeCompare(b.path));
    if (!files.length) return json(res, 404, { error: "No Markdown files were found for this novel." });
    if (files.length > MAX_FILES) return json(res, 413, { error: "This novel contains more than " + MAX_FILES + " Markdown files; ZIP export limit reached." });

    const entries = await mapLimit(files, 8, async file => {
      const blob = await githubFetch("https://api.github.com/repos/" + OWNER + "/" + REPO + "/git/blobs/" + file.sha, token);
      if (blob.encoding !== "base64" || typeof blob.content !== "string") {
        throw new Error("GitHub could not return Markdown file: " + file.path);
      }
      const data = Buffer.from(blob.content.replace(/\s/g, ""), "base64");
      if (data.toString("utf8").startsWith("version https://git-lfs.github.com/spec/v1")) {
        throw new Error("Git LFS Markdown files cannot be included in this export: " + file.path);
      }
      return { name: file.path.slice(storagePath.length + 1), data };
    });
    const totalBytes = entries.reduce((sum, entry) => sum + entry.data.length, 0);
    if (totalBytes > MAX_TOTAL_BYTES) return json(res, 413, { error: "The novel's Markdown files exceed the 40 MB ZIP export limit." });
    const archive = buildZip(entries);
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", 'attachment; filename="' + project.projectId + '.zip"');
    res.setHeader("Content-Length", String(archive.length));
    res.setHeader("Cache-Control", "private, no-store, max-age=0");
    res.end(archive);
  } catch (error) {
    return json(res, error.status || 502, { error: error.message || "Unable to create the novel ZIP archive." });
  }
};

module.exports.buildZip = buildZip;
