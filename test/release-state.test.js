const test = require("node:test");
const assert = require("node:assert/strict");
const { hydrate } = require("../release-state");

test("uses persisted GitHub release state when it exists", () => {
  const githubState = { version: 1, novels: { wolf: { chapters: { 1: { approval: "approved" } } } }, activity: [] };
  const browserState = { version: 1, novels: { old: {} }, activity: [] };
  const result = hydrate({ persisted: true, state: githubState, cachedRaw: JSON.stringify(browserState) });
  assert.equal(result.source, "github");
  assert.equal(result.writeCache, true);
  assert.deepEqual(result.state, githubState);
});

test("retains browser release records when the GitHub state file is absent", () => {
  const browserState = { version: 1, novels: { wolf: { chapters: { 6: { scheduled: true } } } }, activity: [{ action: "schedule" }] };
  const raw = JSON.stringify(browserState);
  const result = hydrate({ persisted: false, state: { version: 1, novels: {}, activity: [] }, cachedRaw: raw });
  assert.equal(result.source, "browser");
  assert.equal(result.writeCache, false);
  assert.deepEqual(result.state, browserState);
  assert.match(result.warning, /retained/);
  assert.equal(raw, JSON.stringify(browserState));
});

test("initializes empty state only when neither GitHub nor browser state exists", () => {
  const result = hydrate({ persisted: false, state: null, cachedRaw: null });
  assert.equal(result.source, "default");
  assert.equal(result.writeCache, true);
  assert.deepEqual(result.state, { version: 1, novels: {}, activity: [] });
});

test("refuses to overwrite a malformed browser cache", () => {
  assert.throws(
    () => hydrate({ persisted: false, state: null, cachedRaw: "{not-json" }),
    /left untouched/
  );
});

test("refuses to overwrite a structurally invalid browser cache", () => {
  assert.throws(
    () => hydrate({ persisted: false, state: null, cachedRaw: JSON.stringify({ novels: [] }) }),
    /left untouched/
  );
});
