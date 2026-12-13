const test = require("node:test");
const assert = require("node:assert/strict");
const { inflateRawSync } = require("node:zlib");
const { buildZip } = require("../api/novel-zip");

function readSingleEntry(zip) {
  assert.equal(zip.readUInt32LE(0), 0x04034b50, "local file header signature");
  const nameLength = zip.readUInt16LE(26);
  const extraLength = zip.readUInt16LE(28);
  const compressedSize = zip.readUInt32LE(18);
  const nameStart = 30;
  const dataStart = nameStart + nameLength + extraLength;
  const name = zip.subarray(nameStart, nameStart + nameLength).toString("utf8");
  const compressed = zip.subarray(dataStart, dataStart + compressedSize);
  const data = inflateRawSync(compressed);
  const endOffset = zip.length - 22;
  const centralOffset = zip.readUInt32LE(endOffset + 16);
  assert.equal(zip.readUInt32LE(centralOffset), 0x02014b50, "central directory signature");
  assert.equal(zip.readUInt32LE(endOffset), 0x06054b50, "end-of-central-directory signature");
  return { name, data };
}

test("buildZip creates a readable UTF-8 Markdown archive", () => {
  const source = Buffer.from("# Chapter 1\n\nHello from the manuscript.\n", "utf8");
  const archive = buildZip([{ name: "07-CHAPTERS/CHAPTER-0001.md", data: source }]);
  const entry = readSingleEntry(archive);
  assert.equal(entry.name, "07-CHAPTERS/CHAPTER-0001.md");
  assert.deepEqual(entry.data, source);
});

test("buildZip writes the correct entry count for multiple Markdown files", () => {
  const one = Buffer.from("# Story Book\n", "utf8");
  const two = Buffer.from("# Chapter 2\n", "utf8");
  const archive = buildZip([
    { name: "01-STORY-BOOK.md", data: one },
    { name: "07-CHAPTERS/CHAPTER-0002.md", data: two }
  ]);
  const endOffset = archive.length - 22;
  assert.equal(archive.readUInt32LE(endOffset), 0x06054b50);
  assert.equal(archive.readUInt16LE(endOffset + 8), 2, "two entries in archive");
  assert.equal(archive.readUInt16LE(endOffset + 10), 2, "two entries in central directory");
});
