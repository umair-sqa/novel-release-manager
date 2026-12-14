"use strict";

(function exposeReleaseState(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.NRMReleaseState = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createReleaseStateApi() {
  function defaultState() {
    return { version: 1, novels: {}, activity: [] };
  }

  function isValidState(value) {
    return Boolean(
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      value.novels &&
      typeof value.novels === "object" &&
      !Array.isArray(value.novels) &&
      Array.isArray(value.activity)
    );
  }

  function hydrate(options) {
    const input = options || {};

    if (input.persisted === true) {
      if (!isValidState(input.state)) {
        throw new Error("GitHub reported persisted release data, but the returned state is invalid. Browser cache was not changed.");
      }
      return {
        state: input.state,
        source: "github",
        writeCache: true,
        warning: ""
      };
    }

    if (input.cachedRaw !== null && input.cachedRaw !== undefined) {
      let cached;
      try {
        cached = JSON.parse(input.cachedRaw);
      } catch (error) {
        throw new Error("A browser release-state cache exists but cannot be parsed. It was left untouched; do not overwrite or clear it.");
      }
      if (!isValidState(cached)) {
        throw new Error("A browser release-state cache exists but has an invalid structure. It was left untouched; do not overwrite or clear it.");
      }
      return {
        state: cached,
        source: "browser",
        writeCache: false,
        warning: "GitHub has no persisted release-state file. Your existing browser copy was retained and has not been overwritten."
      };
    }

    const state = isValidState(input.state) ? input.state : defaultState();
    return {
      state,
      source: "default",
      writeCache: true,
      warning: "No encrypted GitHub release-state file or browser copy was found. A new empty local state was initialized."
    };
  }

  return { defaultState, isValidState, hydrate };
});
