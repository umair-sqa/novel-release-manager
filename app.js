const OWNER = "umair-sqa";
const SOURCE_REPO = "my-novels";
const WRITING_REPO = "novel-prompt-book";
const REVIEW_REPO = "novel-review-prompt-book";
const APP_REPO = "novel-release-manager";
const DEFAULT_STATE = { version: 1, novels: {}, activity: [] };
let dashboard = null;
let releaseState = structuredClone(DEFAULT_STATE);
let releaseStateSource = "default";
let currentView = "novels";
let selectedNovelSlug = "";
let selectedNovelTab = "about";
let selectedUniverseId = "";
let selectedUniverseTab = "overview";
let novelSearch = "";
let chapterPage = 1;
let chapterSearch = "";
let chapterNovelFilter = "all";
let modalAction = null;
let activeChapter = null;
let readerChapter = null;
let currentToken = sessionStorage.getItem("nrm_github_token") || "";
let saveInProgress = false;
let saveQueue = Promise.resolve();

const $ = (selector) => document.querySelector(selector);
const esc = (value) => String(value == null ? "" : value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
const titleCase = (value) => String(value || "").replace(/[-_]/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
const allChapters = () => (dashboard?.novels || []).flatMap((novel) => novel.chapters.map((chapter) => ({ ...chapter, novel })));
const novelState = (slug) => releaseState.novels[slug] || (releaseState.novels[slug] = { contract: {}, chapters: {}, reboots: [] });
const getChapterState = (slug, number) => novelState(slug).chapters[number] || {};

function toast(message) {
  const node = $("#toast");
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.remove("show"), 3200);
}
function setSyncLabel(message, tone) {
  $("#sync-label").textContent = message;
  const dot = document.querySelector(".sync-label .status-dot");
  if (dot) dot.className = "status-dot " + (tone || "green");
}
async function request(url, options = {}) {
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  if (currentToken) headers.Authorization = "Bearer " + currentToken;
  const response = await fetch(url, { credentials: "same-origin", ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Request failed (" + response.status + ").");
  return data;
}
function showApp() {
  $("#login-screen").classList.add("hidden");
  $("#app").classList.remove("hidden");
}
function showLogin(message) {
  $("#app").classList.add("hidden");
  $("#login-screen").classList.remove("hidden");
  if (message) $("#login-error").textContent = message;
}
async function init() {
  try {
    const session = await fetch("/api/session", { credentials: "same-origin" }).then((r) => r.json());
    if (!session.configured) {
      showLogin("Workspace access is not configured on the deployment yet.");
      return;
    }
    if (!session.authenticated) return showLogin();
    showApp();
    await loadDashboard();
    await restoreReaderFromLocation();
  } catch {
    showLogin("Unable to connect to the dashboard service. Refresh and try again.");
  }
}
$("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("#login-error").textContent = "";
  const button = event.currentTarget.querySelector("button");
  button.disabled = true;
  button.textContent = "Opening workspace…";
  try {
    await request("/api/session", { method: "POST", body: JSON.stringify({ password: $("#login-password").value }) });
    $("#login-password").value = "";
    showApp();
    await loadDashboard();
  } catch (error) {
    $("#login-error").textContent = error.message;
  } finally {
    button.disabled = false;
    button.innerHTML = 'Open workspace <span>→</span>';
  }
});
$("#logout-button").addEventListener("click", async () => {
  await fetch("/api/session", { method: "DELETE", credentials: "same-origin" });
  sessionStorage.removeItem("nrm_github_token");
  currentToken = "";
  showLogin();
});
$("#top-settings").addEventListener("click", () => navigate("settings"));
$("#sync-button").addEventListener("click", () => loadDashboard(true));
$("#main-nav").addEventListener("click", (event) => {
  const button = event.target.closest("[data-view]");
  if (button) navigate(button.dataset.view);
});

async function loadDashboard(manual) {
  setSyncLabel("Syncing GitHub…", "amber");
  if (!dashboard && $("#view-content")) $("#view-content").innerHTML = '<div class="loading-state"><div class="spinner"></div><span>Reading manuscript and release records…</span></div>';
  try {
    dashboard = await request("/api/dashboard");
    try {
      const result = await request("/api/state");
      const hydration = window.NRMReleaseState.hydrate({
        persisted: result.persisted === true,
        state: result.state,
        cachedRaw: localStorage.getItem("nrm_release_state")
      });
      releaseState = hydration.state;
      releaseStateSource = hydration.source;
      if (hydration.writeCache) localStorage.setItem("nrm_release_state", JSON.stringify(releaseState));
      if (manual && hydration.warning) toast(hydration.warning);
    } catch (error) {
      const hydration = window.NRMReleaseState.hydrate({
        persisted: false,
        cachedRaw: localStorage.getItem("nrm_release_state")
      });
      releaseState = hydration.state;
      releaseStateSource = hydration.source;
      if (manual) toast("GitHub release-state sync was unavailable. " + (hydration.warning || error.message));
    }
    $("#nav-novel-count").textContent = dashboard.novels.length;
    if (releaseStateSource === "github") {
      setSyncLabel("Synced " + new Date(dashboard.syncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), "green");
    } else if (releaseStateSource === "browser") {
      setSyncLabel("Browser copy · not synced", "amber");
    } else {
      setSyncLabel("No saved GitHub state", "amber");
    }
    updateNotice();
    renderView();
    if (manual) toast("GitHub repository synchronized.");
  } catch (error) {
    setSyncLabel("Sync failed", "red");
    $("#view-content").innerHTML = '<div class="panel empty-state"><strong>Could not synchronize repositories</strong>' + esc(error.message) + '<p>Check access to the public novels repository and try again.</p><button class="button secondary" onclick="loadDashboard(true)">Retry sync</button></div>';
  }
}
function updateNotice() {
  const promptReady = dashboard.promptConnections.every((repo) => repo.connected);
  const notice = $("#notice-strip");
  if (!promptReady) {
    notice.classList.remove("hidden");
    notice.innerHTML = 'The novel repository is live. Connect a fine-grained GitHub token in <button class="text-link" data-goto="settings">Settings</button> to read the two private prompt repositories and sync release records across devices.';
    notice.querySelector("[data-goto]").addEventListener("click", () => navigate("settings"));
  } else {
    notice.classList.add("hidden");
  }
}
function navigate(view) {
  currentView = view;
  chapterPage = 1;
  document.querySelectorAll(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.view === view));
  const labels = { overview: "All projects", novels: "All projects", fanfiction: "Fanfiction", originals: "Original novels", universes: "Shared universes", "universe-detail": "Universe workspace", "novel-detail": "Project workspace", chapters: "Chapter manager", pipeline: "Release pipeline", webnovel: "WebNovel tracker", contracts: "Contract management", reboots: "Reboot projects", calendar: "Release calendar", github: "GitHub sources", activity: "Activity log", settings: "Settings" };
  $("#page-title").textContent = labels[view] || "Overview";
  renderView();
}
function renderView() {
  if (!dashboard) return;
  const views = { overview: renderNovels, novels: renderNovels, fanfiction: renderNovels, originals: renderNovels, universes: renderUniverses, "universe-detail": renderUniverseDetail, "novel-detail": renderNovelDetail, chapters: renderChapters, pipeline: renderPipeline, webnovel: renderWebNovel, contracts: renderContracts, reboots: renderReboots, calendar: renderCalendar, github: renderGithub, activity: renderActivity, settings: renderSettings };
  (views[currentView] || renderOverview)();
}
function heading(kicker, title, description, actions) {
  return '<div class="page-heading"><div><div class="heading-kicker">' + esc(kicker) + '</div><h1>' + esc(title) + '</h1><p>' + esc(description) + '</p></div><div class="heading-actions">' + (actions || "") + '</div></div>';
}
function pill(text, tone = "gray") { return '<span class="pill ' + tone + '">' + esc(text) + '</span>'; }
function novelCover(novel, large = false) {
  const palettes = ["cover-indigo","cover-forest","cover-ember","cover-night","cover-royal","cover-slate"];
  const index = Array.from(novel.folder || novel.title).reduce((sum,char)=>sum+char.charCodeAt(0),0)%palettes.length;
  const initials = novel.title.split(/\s+/).filter(Boolean).slice(0,2).map(part=>part[0]).join("").toUpperCase();
  if (novel.coverUrl) return '<div class="novel-cover ' + (large ? "large" : "") + '"><img src="' + esc(novel.coverUrl) + '" alt="' + esc(novel.title) + ' cover" loading="lazy"></div>';
  if (!large) return '<div class="novel-cover ' + palettes[index] + '">' + esc(initials) + '</div>';
  return '<div class="novel-cover large ' + palettes[index] + '"><span class="cover-ornament">✦</span><strong>' + esc(novel.title) + '</strong><small>' + esc(initials) + '</small></div>';
}

function manuscriptLabel(novel) {
  if (novel.folder === "naruto-the-world-madara-could-not-control") return "Serial release · Ch. 78–79 queued";
  if (novel.folder === "the-last-winter-of-wyrm") return "Revision · Not publication-ready";
  if (novel.folder === "the-shadow-that-cultivates") return "Paused · Rebuild planned";
  if (novel.folder === "ember-of-the-fallen-leaf") return "Paused · Rebuild planned";
  if (novel.folder === "wolf-sovereign") return "Drafting · Chapter 6 authority set";
  return novel.status;
}
function statusTone(status) {
  const value = String(status || "").toLowerCase();
  if (value.includes("active") || value.includes("serial") || value.includes("drafting")) return "blue";
  if (value.includes("paused") || value.includes("revision") || value.includes("hold") || value.includes("idea")) return "amber";
  if (value.includes("complete") || value.includes("approved")) return "green";
  return "gray";
}
function statCard(label, value, note, icon) {
  return '<div class="stat-card"><div class="stat-top"><span>' + esc(label) + '</span><span class="stat-icon">' + icon + '</span></div><div class="stat-value">' + esc(value) + '</div><div class="stat-note">' + esc(note) + '</div></div>';
}
function renderOverview() {
  const novels = dashboard.novels;
  const totalChapters = novels.reduce((sum, novel) => sum + novel.chapterCount, 0);
  const trackedPublished = allChapters().filter((chapter) => getChapterState(chapter.novel.folder, chapter.number).publicationStatus === "published").length;
  const approved = allChapters().filter((chapter) => chapter.evidence.approval === "Approved" || getChapterState(chapter.novel.folder, chapter.number).approval === "approved").length;
  const unverified = totalChapters - trackedPublished;
  const actionItems = [];
  const missingPrompt = dashboard.promptConnections.filter((repo) => !repo.connected);
  if (missingPrompt.length) actionItems.push({ icon: "⌘", tone: "blue", title: "Connect private prompt repositories", detail: "Writing and review prompt books are not yet authenticated.", action: "settings", label: "Connect" });
  const readyUnpublished = allChapters().filter((chapter) => getChapterState(chapter.novel.folder, chapter.number).approval === "approved" && getChapterState(chapter.novel.folder, chapter.number).publicationStatus !== "published");
  if (readyUnpublished.length) actionItems.push({ icon: "↗", tone: "", title: readyUnpublished.length + " approved chapter records need publication review", detail: "Publication remains a manual WebNovel action.", action: "chapters", label: "Review" });
  const unrecordedContracts = novels.filter((novel) => !novelState(novel.folder).contract.status || novelState(novel.folder).contract.status === "Not recorded").length;
  if (unrecordedContracts) actionItems.push({ icon: "▣", tone: "", title: unrecordedContracts + " contract records not configured", detail: "No contract status is inferred from manuscript rebuilds.", action: "contracts", label: "Update" });
  const notRecorded = novels.filter((novel) => !novelState(novel.folder).webNovelUrl).length;
  if (notRecorded) actionItems.push({ icon: "◎", tone: "red", title: notRecorded + " WebNovel listings not linked", detail: "Add listing URLs to enable manual chapter reconciliation.", action: "webnovel", label: "Set up" });
  const novelRows = novels.map((novel) => '<tr><td><div class="novel-cell">' + novelCover(novel) + '<div><strong>' + esc(novel.title) + '</strong><small>' + esc(novel.genre) + '</small></div></div></td><td>' + pill(novel.status, statusTone(novel.status)) + '</td><td><strong>' + novel.chapterCount + '</strong> <span class="muted">chapter files</span></td><td><div style="max-width:150px"><div class="progress-track"><div class="progress-fill" style="width:' + Math.min(novel.chapterCount / Math.max(1, totalChapters) * 100 * 3, 100) + '%"></div></div><div class="progress-caption"><span>' + esc(manuscriptLabel(novel)) + '</span></div></div></td><td>' + pill(novelState(novel.folder).webNovelUrl ? "Listing linked" : "Not configured", novelState(novel.folder).webNovelUrl ? "green" : "gray") + '</td><td><button class="text-link" data-open-novel="' + esc(novel.folder) + '">View →</button></td></tr>').join("");
  const pipelineRows = novels.slice(0, 5).map((novel) => {
    const progress = novel.folder === "naruto-the-world-madara-could-not-control" ? 3 : novel.folder === "the-last-winter-of-wyrm" ? 2 : novel.folder === "ember-of-the-fallen-leaf" || novel.folder === "the-shadow-that-cultivates" ? 1 : 1;
    const stages = [0, 1, 2, 3].map((n) => '<span class="stage-dot ' + (n < progress ? "done" : n === progress ? "current" : "") + '"></span>').join("");
    return '<div class="pipeline-row"><div class="pipeline-title"><strong>' + esc(novel.title) + '</strong><small>' + novel.chapterCount + ' chapter files present</small></div><div class="pipeline-stage">' + stages + '</div><div class="pipeline-stage-label">' + esc(manuscriptLabel(novel).split("·")[0].trim()) + '</div></div>';
  }).join("");
  $("#view-content").innerHTML = heading("PORTFOLIO OVERVIEW", "Your stories, at a glance.", "A single place to see manuscript progress, release readiness and what needs your attention.", '<button class="button secondary" data-goto="chapters">Open chapter manager →</button>') +
    '<div class="grid stats-grid">' +
      statCard("Novels in portfolio", novels.length, "Discovered from NOVEL-INDEX.md", "▤") +
      statCard("Manuscript chapters", totalChapters, "Files in each novel’s active chapter folder", "☷") +
      statCard("Author-approved chapters", approved, "Only explicit approvals counted", "✓") +
      statCard("WebNovel published", trackedPublished, trackedPublished ? "Manually recorded in the dashboard" : "No platform publication verified yet", "◎") +
    '</div>' +
    '<div class="section-grid"><section class="panel"><div class="panel-head"><div><h3>Novel portfolio</h3><p>Live manuscript inventory from GitHub main</p></div><button class="text-link" data-goto="novels">All novels →</button></div><div class="table-wrap"><table class="data-table"><thead><tr><th>NOVEL</th><th>PROJECT STATUS</th><th>MANUSCRIPT</th><th>CURRENT POSITION</th><th>WEBNOVEL</th><th></th></tr></thead><tbody>' + novelRows + '</tbody></table></div></section>' +
    '<section class="panel"><div class="panel-head"><div><h3>Needs your attention</h3><p>Items requiring setup or author action</p></div><span class="pill amber">' + actionItems.length + ' items</span></div><div class="panel-body action-list">' + (actionItems.length ? actionItems.map((item) => '<div class="action-item"><div class="action-mark ' + item.tone + '">' + item.icon + '</div><div><strong>' + esc(item.title) + '</strong><small>' + esc(item.detail) + '</small></div><button class="text-link" data-goto="' + item.action + '">' + item.label + ' →</button></div>').join("") : '<div class="empty-state"><strong>All clear</strong>No outstanding setup tasks.</div>') + '</div></section></div>' +
    '<section class="panel"><div class="panel-head"><div><h3>Release pipeline snapshot</h3><p>Manuscript and editorial evidence — not platform publication</p></div><button class="text-link" data-goto="pipeline">View pipeline →</button></div><div class="panel-body pipeline-list">' + pipelineRows + '</div></section>' +
    '<div class="muted" style="font-size:9px;margin-top:12px">Platform status is unverified until you record a WebNovel publication. Repository presence, editorial review and canon promotion are separate from external publication.</div>';
  bindCommon();
}
function renderNovels() {
  const allProjects = dashboard.projects || dashboard.novels;
  const typeFilter = currentView === "fanfiction" ? "fanfiction" : currentView === "originals" ? "original" : "";
  const filtered = allProjects.filter(novel =>
    (!typeFilter || novel.type === typeFilter) &&
    (!novelSearch || (novel.title + " " + novel.genre + " " + (novel.universes || []).map(ref => ref.universeId).join(" ")).toLowerCase().includes(novelSearch.toLowerCase()))
  );
  const universeName = id => {
    const item = (dashboard.universes || []).find(universe => universe.universeId === id);
    return item ? item.name : id;
  };
  const cards = filtered.map(novel => {
    const approved = novel.chapters.filter(ch => isChapterApproved(novel, ch)).length;
    const scheduled = novel.chapters.filter(ch => {
      const record = getChapterState(novel.folder, ch.number);
      return record.scheduled === true || (record.scheduled !== false && record.publicationStatus === "scheduled");
    }).length;
    const released = novel.chapters.filter(ch => getChapterState(novel.folder, ch.number).publicationStatus === "published").length;
    const links = (novel.universes || []).map(ref => pill(universeName(ref.universeId) + " · v" + ref.version, "blue")).join("");
    const kind = novel.type === "fanfiction" ? "Fanfiction" : "Original";
    return '<button class="library-card" type="button" data-open-novel="' + esc(novel.projectId || novel.folder) + '">' +
      '<div class="library-cover-wrap">' + novelCover(novel, true) + '</div>' +
      '<div class="library-card-copy"><div class="library-card-tags">' + pill(kind, "gray") + '</div>' +
      '<h3>' + esc(novel.title) + '</h3><p>' + esc(novel.genre) + '</p>' +
      (links ? '<div class="library-card-universes">' + links + '</div>' : '') +
      '<div class="library-card-meta"><span>' + novel.chapterCount + ' chapter files</span><span>' + approved + ' approved</span><span>' + scheduled + ' scheduled</span><span>' + released + ' released</span></div>' +
      '<div class="library-card-status">' + pill(novel.status, statusTone(novel.status)) + '</div></div></button>';
  }).join("");
  const title = currentView === "fanfiction" ? "Fanfiction" : currentView === "originals" ? "Original Novels" : "All Projects";
  const description = currentView === "fanfiction" ? "Projects based on existing fictional universes, with local adaptation layers." :
    currentView === "originals" ? "Original projects and reserved concepts, separate from shared franchise libraries." :
    "Your novel portfolio. Open a project to read chapters, inspect story documents and manage release records.";
  $("#view-content").innerHTML = heading("PROJECT PORTFOLIO", title, description,
    '<button class="button secondary" data-goto="universes">Shared universes</button>') +
    '<div class="library-toolbar"><label class="search-box"><span>⌕</span><input id="novel-search" placeholder="Search projects…" value="' + esc(novelSearch) + '"></label><span class="muted">' + filtered.length + ' projects</span></div>' +
    (cards ? '<div class="library-grid">' + cards + '</div>' : '<div class="panel empty-state"><strong>No projects found</strong>Try another title or genre.</div>');
  bindCommon();
  $("#novel-search").addEventListener("input", event => {
    novelSearch = event.target.value;
    renderNovels();
    const input = $("#novel-search");
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
}

function renderUniverses() {
  const universes = dashboard.universes || [];
  const cards = universes.map(universe => {
    const linked = (universe.linkedProjects || []).map(project =>
      '<span class="universe-project-link">' + esc(project.title) + '</span>'
    ).join("");
    return '<button class="universe-library-card" type="button" data-open-universe="' + esc(universe.universeId) + '">' +
      '<div class="universe-card-top"><div><div class="heading-kicker">' + esc(universe.type || "UNIVERSE") + '</div><h3>' + esc(universe.name) + '</h3><p>' + pill("Version " + universe.version, "blue") + ' ' + pill(universe.status || "reference library", universe.status === "reference-library" ? "green" : "amber") + '</p></div>' +
      '<div class="universe-mark">✦</div></div><p class="muted">' + esc(universe.canonAuthority || "Shared reference material; project canon remains separately governed.") + '</p>' +
      '<div class="universe-card-footer"><span>' + Number(universe.documentCount || 0) + ' reference documents</span><span>' + (universe.linkedProjects || []).length + ' linked projects</span></div>' +
      '<div class="universe-linked"><strong>Linked projects</strong>' + (linked || '<span class="muted">No registered projects reference this universe.</span>') + '</div>' +
      '<span class="universe-open-label">Open universe workspace →</span></button>';
  }).join("");
  $("#view-content").innerHTML = heading("REFERENCE LIBRARY", "Shared Universes", "Explore franchise knowledge, characters, timelines, settings and source audits. Projects remain pinned to explicitly adopted universe versions.", '<button class="button secondary" data-goto="novels">All projects</button>') +
    (cards ? '<div class="universe-grid">' + cards + '</div>' : '<div class="panel empty-state">No shared universes are registered.</div>');
  bindCommon();
  document.querySelectorAll("[data-open-universe]").forEach(button => button.addEventListener("click", () => openUniverse(button.dataset.openUniverse)));
}

const universeTabs = [
  ["overview", "Overview"], ["characters", "Characters"], ["chronology", "Chronology"],
  ["geography", "Geography"], ["society", "Society & Clans"], ["systems", "Systems & Abilities"],
  ["relationships", "Relationships"], ["media", "Media"], ["terminology", "Terminology"],
  ["sources", "Sources & Audits"], ["reference", "Other References"], ["all", "All Documents"]
];
function openUniverse(identifier, tab = "overview") {
  selectedUniverseId = identifier;
  selectedUniverseTab = tab;
  navigate("universe-detail");
}
function renderUniverseDetail() {
  const universe = (dashboard.universes || []).find(item => item.universeId === selectedUniverseId);
  if (!universe) { navigate("universes"); return; }
  const docs = universe.documents || [];
  const groups = docs.reduce((acc, doc) => { (acc[doc.category] ||= []).push(doc); return acc; }, {});
  const activeDocs = selectedUniverseTab === "all" ? docs :
    selectedUniverseTab === "overview" ? (groups.overview || []) :
    (groups[selectedUniverseTab] || []);
  const docRows = activeDocs.map(doc =>
    '<button class="resource-row-button" type="button" data-universe-document="' + esc(doc.path) + '">' +
    '<span class="resource-file">MD</span><span><strong>' + esc(doc.title) + '</strong><small>' + esc(doc.relativePath || doc.path) + '</small></span><span class="resource-open">Read →</span></button>'
  ).join("");
  const tabbar = universeTabs.map(([key, label]) =>
    '<button class="novel-tab ' + (selectedUniverseTab === key ? "active" : "") + '" data-universe-tab="' + key + '">' + label + '</button>'
  ).join("");
  let body = "";
  if (selectedUniverseTab === "overview") {
    const coverage = universe.coverage && typeof universe.coverage === "object"
      ? Object.entries(universe.coverage).map(([key, value]) => '<div class="universe-info-item"><small>' + esc(titleCase(key)) + '</small><p>' + esc(Array.isArray(value) ? value.join(" · ") : typeof value === "string" ? value : JSON.stringify(value)) + '</p></div>').join("")
      : "";
    const policy = universe.canonPolicy && typeof universe.canonPolicy === "object"
      ? Object.entries(universe.canonPolicy).map(([key, value]) => '<div class="universe-info-item"><small>' + esc(titleCase(key)) + '</small><p>' + esc(Array.isArray(value) ? value.join(" · ") : String(value)) + '</p></div>').join("")
      : "";
    body = '<div class="novel-about-grid"><section class="panel novel-about-main"><div class="universe-overview-mark">✦</div><div><div class="heading-kicker">SHARED UNIVERSE</div><h2>' + esc(universe.name) + '</h2><p class="novel-genre">' + esc(universe.type || "Reference library") + ' · Version ' + esc(universe.version || "Unversioned") + '</p><p class="about-description">' + esc(universe.canonAuthority || "Shared reference layer. Project-specific canon remains project-owned.") + '</p><div class="about-chips">' + pill(universe.status || "Status not recorded", "blue") + ' ' + pill(docs.length + " reference documents", "gray") + '</div></div></section><section class="panel"><div class="panel-head"><div><h3>Library snapshot</h3><p>Repository-backed reference inventory</p></div></div><div class="panel-body"><div class="novel-metrics"><div><strong>' + docs.length + '</strong><small>Documents</small></div><div><strong>' + (universe.linkedProjects || []).length + '</strong><small>Linked projects</small></div><div><strong>' + esc(universe.version || "—") + '</strong><small>Library version</small></div></div><p class="small-copy muted">Last reviewed: ' + esc(universe.lastReviewed || "Not recorded") + '</p><a class="text-link" href="https://github.com/umair-sqa/my-novels/tree/main/' + esc(universe.path || "") + '" target="_blank" rel="noopener noreferrer">Open GitHub library ↗</a></div></section></div>' +
      (coverage ? '<section class="panel"><div class="panel-head"><div><h3>Coverage</h3><p>Declared scope and completeness</p></div></div><div class="panel-body universe-info-grid">' + coverage + '</div></section>' : '') +
      (policy ? '<section class="panel"><div class="panel-head"><div><h3>Canon & governance</h3><p>Authority boundaries and source policy</p></div></div><div class="panel-body universe-info-grid">' + policy + '</div></section>' : '') +
      '<section class="panel resource-panel"><div class="panel-head"><div><h3>Overview documents</h3><p>Readme, canon baseline and introductory material</p></div></div><div class="resource-list">' + (docRows || '<div class="empty-state">No overview documents are registered.</div>') + '</div></section>' +
      '<section class="panel"><div class="panel-head"><div><h3>Projects using this universe</h3><p>Project references are pinned to a specific version.</p></div></div><div class="panel-body">' + ((universe.linkedProjects || []).map(project => '<button class="universe-project-link" type="button" data-open-novel="' + esc(project.projectId) + '">' + esc(project.title) + ' →</button>').join(" · ") || '<span class="muted">No projects currently reference this universe.</span>') + '</div></section>';
  } else {
    body = '<section class="panel resource-panel"><div class="panel-head"><div><h3>' + esc(universeTabs.find(tab => tab[0] === selectedUniverseTab)[1]) + '</h3><p>' + activeDocs.length + ' source documents in this section. Content is read directly from the repository.</p></div></div><div class="resource-list">' + (docRows || '<div class="empty-state"><strong>No documents in this section</strong>This universe does not currently contain registered material for this category.</div>') + '</div></section>';
  }
  $("#view-content").innerHTML = '<div class="novel-detail-top"><button class="back-link" data-back-universes>← Shared universes</button><div class="novel-detail-heading"><div><div class="heading-kicker">UNIVERSE WORKSPACE</div><h1>' + esc(universe.name) + '</h1><p>' + esc(universe.type || "Reference library") + ' · Version ' + esc(universe.version || "Unversioned") + ' · ' + docs.length + ' documents</p></div><div class="novel-workspace-actions"><a class="text-link" href="https://github.com/umair-sqa/my-novels/tree/main/' + esc(universe.path || "") + '" target="_blank" rel="noopener noreferrer">GitHub ↗</a></div></div></div><nav class="novel-tabs">' + tabbar + '</nav><div class="novel-tab-content">' + body + '</div>';
  $("#page-title").textContent = universe.name;
  document.querySelector("[data-back-universes]").addEventListener("click", () => navigate("universes"));
  document.querySelectorAll("[data-universe-tab]").forEach(button => button.addEventListener("click", () => { selectedUniverseTab = button.dataset.universeTab; renderUniverseDetail(); }));
  document.querySelectorAll("[data-universe-document]").forEach(button => button.addEventListener("click", () => openNovelDocument(button.dataset.universeDocument)));
  bindCommon();
}

function renderChapters() {
  const novels = dashboard.novels;
  const filtered = allChapters().filter((chapter) => {
    const matchesNovel = chapterNovelFilter === "all" || chapter.novel.folder === chapterNovelFilter;
    const query = chapterSearch.toLowerCase();
    return matchesNovel && (!query || (chapter.novel.title + " " + chapter.number + " " + chapter.title + " " + chapter.path).toLowerCase().includes(query));
  });
  const pageSize = 50;
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  chapterPage = Math.min(chapterPage, pages);
  const pageItems = filtered.slice((chapterPage - 1) * pageSize, chapterPage * pageSize);
  const rows = pageItems.map((chapter) => {
    const record = getChapterState(chapter.novel.folder, chapter.number);
    const publication = record.publicationStatus || "unverified";
    const approval = record.approval || chapter.evidence.approval;
    const approvalTone = /approved|promoted/i.test(approval) ? "green" : /not approved|unapproved|paused|awaiting/i.test(approval) ? "amber" : "gray";
    const platformTone = publication === "published" ? "green" : publication === "not-published" ? "red" : "gray";
    const platformLabel = publication === "published" ? "Published" : publication === "not-published" ? "Confirmed absent" : publication === "scheduled" ? "Scheduled" : "Unverified";
    return '<tr><td><strong>Ch. ' + String(chapter.number).padStart(3, "0") + '</strong></td><td><div class="novel-cell"><div><strong>' + esc(chapter.novel.title) + '</strong><small>' + esc(chapter.title) + '</small></div></div></td><td><span title="' + esc(chapter.evidence.note) + '">' + pill(chapter.evidence.gate, chapter.evidence.gate.includes("PASS") || chapter.evidence.gate.includes("approved") ? "green" : "gray") + '</span></td><td>' + pill(approval, approvalTone) + '</td><td>' + pill(platformLabel, platformTone) + '</td><td><div class="table-actions"><button class="button primary small" data-read-chapter="' + esc(chapter.novel.folder) + '|' + chapter.number + '">Read</button><button class="button secondary small" data-edit-chapter="' + esc(chapter.novel.folder) + '|' + chapter.number + '">Update</button></div></td></tr>';
  }).join("");
  $("#view-content").innerHTML = heading("MANUSCRIPT INVENTORY", "Chapter manager", "Chapter files are read from GitHub. Platform status is only changed when you record it.", '<button class="button secondary" data-goto="webnovel">WebNovel tracker →</button>') +
    '<div class="toolbar"><label class="search-box"><span>⌕</span><input id="chapter-search" placeholder="Search chapter, title or novel…" value="' + esc(chapterSearch) + '"></label><select class="filter-select" id="chapter-novel-filter"><option value="all">All novels</option>' + novels.map((novel) => '<option value="' + esc(novel.folder) + '" ' + (chapterNovelFilter === novel.folder ? "selected" : "") + '>' + esc(novel.title) + '</option>').join("") + '</select><span class="muted" style="font-size:10px;margin-left:auto">' + filtered.length + ' chapters found</span></div>' +
    '<section class="panel table-panel"><div class="table-meta"><span><strong>' + filtered.length + '</strong> chapter records · showing page ' + chapterPage + ' of ' + pages + '</span><span>Source: my-novels / main</span></div><div class="table-wrap"><table class="data-table"><thead><tr><th>CHAPTER</th><th>NOVEL / TITLE</th><th>EDITORIAL EVIDENCE</th><th>AUTHOR APPROVAL</th><th>WEBNOVEL STATUS</th><th>ACTION</th></tr></thead><tbody>' + (rows || '<tr><td colspan="6" class="empty-state">No chapters match your filters.</td></tr>') + '</tbody></table></div><div class="table-meta"><span>GitHub content is never edited by a publishing-status update.</span><div class="table-actions"><button class="button secondary small" id="chapter-prev" ' + (chapterPage <= 1 ? "disabled" : "") + '>Previous</button><button class="button secondary small" id="chapter-next" ' + (chapterPage >= pages ? "disabled" : "") + '>Next</button></div></div></section>';
  bindCommon();
  $("#chapter-search").addEventListener("input", (event) => { chapterSearch = event.target.value; chapterPage = 1; renderChapters(); const input = $("#chapter-search"); input.focus(); input.setSelectionRange(input.value.length, input.value.length); });
  $("#chapter-novel-filter").addEventListener("change", (event) => { chapterNovelFilter = event.target.value; chapterPage = 1; renderChapters(); });
  $("#chapter-prev").addEventListener("click", () => { chapterPage--; renderChapters(); });
  $("#chapter-next").addEventListener("click", () => { chapterPage++; renderChapters(); });
  document.querySelectorAll("[data-edit-chapter]").forEach((button) => button.addEventListener("click", () => {
    const [slug, number] = button.dataset.editChapter.split("|");
    openChapterEditor(slug, Number(number));
  }));
  document.querySelectorAll("[data-read-chapter]").forEach((button) => button.addEventListener("click", () => {
    const [slug, number] = button.dataset.readChapter.split("|");
    const novel = dashboard.novels.find((item) => item.folder === slug);
    const chapter = novel && novel.chapters.find((item) => item.number === Number(number));
    if (chapter) openChapterReader({ ...chapter, novel });
  }));
}
function renderInlineMarkdown(value) {
  let html = esc(value);
  const codeSpans = [];
  html = html.replace(/\x60([^\x60]+)\x60/g, (_, code) => {
    const marker = "\u0000CODE" + codeSpans.length + "\u0000";
    codeSpans.push("<code>" + code + "</code>");
    return marker;
  });
  html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  html = html.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/~~(.+?)~~/g, "<del>$1</del>");
  html = html.replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");
  html = html.replace(/\u0000CODE(\d+)\u0000/g, (_, index) => codeSpans[Number(index)] || "");
  return html;
}

function renderMarkdown(markdown) {
  const lines = String(markdown || "").replace(/\r\n?/g, "\n").split("\n");
  const output = [];
  let paragraph = [];
  let listType = "";
  let quoteLines = [];
  let codeLines = [];
  let inCode = false;
  const fence = String.fromCharCode(96).repeat(3);
  const flushParagraph = () => {
    if (paragraph.length) output.push("<p>" + paragraph.map(renderInlineMarkdown).join(" ") + "</p>");
    paragraph = [];
  };
  const flushList = () => {
    if (listType) output.push("</" + listType + ">");
    listType = "";
  };
  const flushQuote = () => {
    if (quoteLines.length) output.push("<blockquote>" + quoteLines.map((line) => "<p>" + renderInlineMarkdown(line) + "</p>").join("") + "</blockquote>");
    quoteLines = [];
  };
  const flushBlocks = () => { flushParagraph(); flushList(); flushQuote(); };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (line.trim().startsWith(fence)) {
      flushBlocks();
      if (inCode) {
        output.push("<pre><code>" + codeLines.map(esc).join("\n") + "</code></pre>");
        codeLines = [];
        inCode = false;
      } else inCode = true;
      continue;
    }
    if (inCode) { codeLines.push(line); continue; }
    if (!line.trim()) { flushBlocks(); continue; }
    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      flushBlocks();
      const level = headingMatch[1].length;
      output.push("<h" + level + ">" + renderInlineMarkdown(headingMatch[2]) + "</h" + level + ">");
      continue;
    }
    if (/^\s*(---+|\*\s*\*\s*\*|___+)\s*$/.test(line)) { flushBlocks(); output.push("<hr>"); continue; }
    if (/^\s*>\s?/.test(line)) {
      flushParagraph();
      flushList();
      quoteLines.push(line.replace(/^\s*>\s?/, ""));
      continue;
    }
    flushQuote();
    const unordered = line.match(/^\s*[-*+]\s+(.+)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (unordered || ordered) {
      flushParagraph();
      const nextType = unordered ? "ul" : "ol";
      if (listType !== nextType) { flushList(); listType = nextType; output.push("<" + listType + ">"); }
      output.push("<li>" + renderInlineMarkdown((unordered || ordered)[1]) + "</li>");
      continue;
    }
    flushList();
    paragraph.push(line.trim());
  }
  flushBlocks();
  if (inCode) output.push("<pre><code>" + codeLines.map(esc).join("\n") + "</code></pre>");
  return output.join("\n");
}

function readerLocation(chapter) {
  const params = new URLSearchParams();
  params.set("novel", chapter.projectId || chapter.novel.projectId || chapter.novel.folder);
  params.set("tab", chapter.ref ? "rewrite-drafts" : "chapters");
  params.set("reader", String(chapter.number));
  return location.pathname + "?" + params.toString();
}
function readerBaseLocation(chapter) {
  const params = new URLSearchParams();
  params.set("novel", chapter.projectId || chapter.novel.projectId || chapter.novel.folder);
  params.set("tab", chapter.ref ? "rewrite-drafts" : "chapters");
  return location.pathname + "?" + params.toString();
}
function closeChapterReader() {
  if (!readerChapter) return;
  const chapter = readerChapter;
  history.replaceState({ reader: false }, "", readerBaseLocation(chapter));
  readerChapter = null;
  document.querySelector("#reader-page")?.remove();
  document.body.classList.remove("reader-open");
  selectedNovelSlug = chapter.projectId || chapter.novel.projectId || chapter.novel.folder;
  selectedNovelTab = chapter.ref ? "rewrite-drafts" : "chapters";
  currentView = "novel-detail";
  renderNovelDetail();
}
async function restoreReaderFromLocation() {
  const params = new URLSearchParams(location.search);
  const number = Number(params.get("reader"));
  if (!number) {
    const novelId = params.get("novel"), tab = params.get("tab");
    if (novelId && tab) {
      selectedNovelSlug = novelId;
      selectedNovelTab = tab;
      currentView = "novel-detail";
      renderNovelDetail();
    }
    return;
  }
  const novelId = params.get("novel");
  const novel = dashboard?.novels?.find(item => item.projectId === novelId || item.folder === novelId);
  if (!novel) return;
  selectedNovelSlug = novel.projectId || novel.folder;
  const tab = params.get("tab") || "chapters";
  selectedNovelTab = tab;
  currentView = "novel-detail";
  let chapter;
  if (tab === "rewrite-drafts") {
    const drafts = await request("/api/rewrite-drafts");
    novel.rewriteDrafts = drafts;
    const item = drafts.chapters.find(entry => entry.number === number) ||
      (drafts.latestReviewChapter && drafts.latestReviewChapter.number === number ? drafts.latestReviewChapter : null);
    if (item) {
      const reviewDraft = item.reviewDraft === true;
      chapter = {
        ...item,
        projectId: novel.projectId,
        commit: reviewDraft ? undefined : drafts.commit,
        novel: {
          title: reviewDraft ? "Uchiha Sovereign · Latest Review Draft" : "Uchiha Sovereign · Rewrite Drafts",
          projectId: novel.projectId,
          chapters: reviewDraft ? [item] : drafts.chapters
        }
      };
    }
  } else {
    const item = novel.chapters.find(entry => entry.number === number);
    if (item) chapter = { ...item, novel };
  }
  if (chapter) await openChapterReader(chapter, { push: false });
  else renderNovelDetail();
}
async function openChapterReader(chapter, options = {}) {
  readerChapter = chapter;
  selectedNovelSlug = chapter.projectId || chapter.novel.projectId || chapter.novel.folder;
  selectedNovelTab = chapter.ref ? "rewrite-drafts" : "chapters";
  if (options.push !== false) history.pushState({ reader: true }, "", readerLocation(chapter));
  document.querySelector("#reader-page")?.remove();
  document.body.classList.add("reader-open");
  const page = document.createElement("main");
  page.id = "reader-page";
  page.className = "reader-page";
  page.innerHTML = '<header class="reader-page-head"><div><div class="eyebrow">' + (chapter.reviewDraft ? "UCHIHA SOVEREIGN · REVIEW DRAFT" : chapter.ref ? "UCHIHA SOVEREIGN · REWRITE DRAFT" : esc(chapter.novel.title.toUpperCase() + " · MANUSCRIPT READER")) + '</div><h1>Chapter ' + String(chapter.number).padStart(3, "0") + ' · ' + esc(chapter.title) + '</h1></div><button class="icon-button" id="reader-close" aria-label="Back to chapters">×</button></header><div class="reader-page-content"><div class="reader-loading"><div class="spinner"></div><span>Fetching the read-only chapter from GitHub…</span></div></div>';
  document.body.append(page);
  page.querySelector("#reader-close").addEventListener("click", closeChapterReader);
  try {
    const chapterRef = chapter.ref || "main";
    const projectQuery = chapter.projectId ? "&projectId=" + encodeURIComponent(chapter.projectId) : "";
    const commitQuery = chapter.commit ? "&commit=" + encodeURIComponent(chapter.commit) : "";
    const data = await request("/api/chapter?path=" + encodeURIComponent(chapter.path) + "&ref=" + encodeURIComponent(chapterRef) + projectQuery + commitQuery);
    if (!readerChapter || readerChapter.path !== chapter.path) return;
    const words = data.content.trim() ? data.content.trim().split(/\s+/).length : 0;
    const chapters = chapter.novel.chapters.slice().sort((a, b) => a.number - b.number);
    const index = chapters.findIndex(item => item.path === chapter.path);
    const previous = index > 0 ? chapters[index - 1] : null;
    const next = index >= 0 && index < chapters.length - 1 ? chapters[index + 1] : null;
    const host = page.querySelector(".reader-page-content");
    host.innerHTML =
      '<div class="reader-toolbar"><div class="reader-meta"><span class="pill blue">' + (chapter.reviewDraft ? "REVIEW DRAFT · NOT CANONICAL" : chapter.ref ? "DRAFT · " + esc(chapter.ref) : "GITHUB · MAIN") + '</span><span>' + words.toLocaleString() + ' words</span><span>' + Math.max(1, Math.ceil(words / 220)) + ' min read</span></div><a class="text-link" href="' + esc(data.url) + '" target="_blank" rel="noopener noreferrer">Open source ↗</a></div>' +
      '<article class="reader-body">' + renderMarkdown(data.content) + '</article>' +
      '<nav class="reader-navigation"><button class="button secondary small" id="reader-previous" ' + (previous ? "" : "disabled") + '>← Previous chapter</button><span>' + String(index + 1) + ' of ' + chapters.length + '</span><button class="button secondary small" id="reader-next" ' + (next ? "" : "disabled") + '>Next chapter →</button></nav>';
    host.querySelector("#reader-previous").addEventListener("click", () => { if (previous) openChapterReader({ ...previous, projectId: chapter.projectId, commit: chapter.commit, novel: chapter.novel }); });
    host.querySelector("#reader-next").addEventListener("click", () => { if (next) openChapterReader({ ...next, projectId: chapter.projectId, commit: chapter.commit, novel: chapter.novel }); });
  } catch (error) {
    if (!readerChapter || readerChapter.path !== chapter.path) return;
    page.querySelector(".reader-page-content").innerHTML = '<div class="reader-error"><strong>Could not load this chapter</strong><p>' + esc(error.message) + '</p><a href="' + esc(chapter.url) + '" target="_blank" rel="noopener noreferrer">Open the chapter on GitHub ↗</a></div>';
  }
}
window.addEventListener("popstate", () => {
  const params = new URLSearchParams(location.search);
  if (params.has("reader")) restoreReaderFromLocation();
  else if (readerChapter) {
    const chapter = readerChapter;
    readerChapter = null;
    document.querySelector("#reader-page")?.remove();
    document.body.classList.remove("reader-open");
    selectedNovelSlug = params.get("novel") || chapter.projectId || chapter.novel.folder;
    selectedNovelTab = params.get("tab") || (chapter.ref ? "rewrite-drafts" : "chapters");
    currentView = "novel-detail";
    renderNovelDetail();
  }
});

function renderPipeline() {
  const columns = [
    { key: "preparation", title: "Preparation", description: "Drafting or rebuild work" },
    { key: "review", title: "Editorial review", description: "Review evidence and blockers" },
    { key: "approval", title: "Author approval", description: "Explicit author decision" },
    { key: "publishing", title: "Publishing", description: "Manual platform action" }
  ];
  const byColumn = { preparation: [], review: [], approval: [], publishing: [] };
  dashboard.novels.forEach((novel) => {
    let column = "preparation";
    if (/serial release/i.test(novel.status) || novel.folder === "naruto-the-world-madara-could-not-control") column = "publishing";
    else if (novel.folder === "the-last-winter-of-wyrm") column = "review";
    else if (novel.folder === "wolf-sovereign") column = "review";
    byColumn[column].push(novel);
  });
  const columnHtml = columns.map((column) => '<section class="pipeline-column"><div class="column-head"><span>' + column.title + '</span><span class="column-count">' + byColumn[column.key].length + '</span></div>' + (byColumn[column.key].length ? byColumn[column.key].map((novel) => '<article class="pipeline-card"><h4>' + esc(novel.title) + '</h4><p>' + esc(manuscriptLabel(novel)) + '</p><div class="pipeline-card-foot"><span>' + novel.chapterCount + ' chapter files</span><button class="text-link" data-open-novel="' + esc(novel.folder) + '">Open →</button></div></article>').join("") : '<div class="empty-state">No novels currently recorded.</div>') + '</section>').join("");
  $("#view-content").innerHTML = heading("WORKFLOW", "Release pipeline", "A portfolio-level view of project position. Stages are deliberately conservative and do not imply publication approval.", '<button class="button secondary" data-goto="chapters">Review chapters</button>') + '<div class="pipeline-board">' + columnHtml + '</div><div class="panel" style="margin-top:15px"><div class="panel-head"><div><h3>Release governance</h3><p>Five separate facts are tracked independently</p></div></div><div class="panel-body"><div class="detail-grid"><div><strong style="font-size:10px">1. Manuscript presence</strong><p class="muted" style="font-size:9px">A chapter file exists in GitHub.</p></div><div><strong style="font-size:10px">2. Editorial gate</strong><p class="muted" style="font-size:9px">A specific version passed a review.</p></div><div><strong style="font-size:10px">3. Author approval</strong><p class="muted" style="font-size:9px">You accepted that exact text.</p></div><div><strong style="font-size:10px">4. Canon promotion</strong><p class="muted" style="font-size:9px">The approved text is the authoritative manuscript.</p></div><div><strong style="font-size:10px">5. External publication</strong><p class="muted" style="font-size:9px">A WebNovel release is verified or manually recorded.</p></div></div></div></div>';
  bindCommon();
}
function renderWebNovel() {
  const rows = dashboard.novels.map((novel) => {
    const nstate = novelState(novel.folder);
    const contract = nstate.contract || {};
    const count = Object.values(nstate.chapters || {}).filter((record) => record.publicationStatus === "published").length;
    return '<tr><td><div class="novel-cell">' + novelCover(novel) + '<div><strong>' + esc(novel.title) + '</strong><small>' + esc(novel.folder) + '</small></div></div></td><td>' + (contract.webNovelUrl ? '<a class="text-link" href="' + esc(contract.webNovelUrl) + '" target="_blank" rel="noreferrer">Open listing ↗</a>' : pill("Not linked", "gray")) + '</td><td>' + pill(contract.status || "Not recorded", contract.status === "Contracted" ? "green" : "gray") + '</td><td><strong>' + count + '</strong> <span class="muted">/ ' + novel.chapterCount + '</span></td><td>' + pill(count ? "Partially recorded" : "Unverified", count ? "blue" : "gray") + '</td><td><button class="button secondary small" data-edit-contract="' + esc(novel.folder) + '">Configure</button></td></tr>';
  }).join("");
  $("#view-content").innerHTML = heading("EXTERNAL PLATFORM", "WebNovel tracker", "Track listings and manually confirm actual publication. No platform status is inferred from GitHub.", '<button class="button secondary" data-goto="chapters">Update chapter records</button>') +
    '<div class="stats-grid grid" style="margin-bottom:15px">' + statCard("Novel listings linked", dashboard.novels.filter((n) => novelState(n.folder).contract.webNovelUrl).length, "WebNovel URLs saved", "◎") + statCard("Chapters marked published", allChapters().filter((c) => getChapterState(c.novel.folder, c.number).publicationStatus === "published").length, "Manual confirmations only", "✓") + statCard("Unverified chapter records", allChapters().filter((c) => !getChapterState(c.novel.folder, c.number).publicationStatus || getChapterState(c.novel.folder, c.number).publicationStatus === "unverified").length, "Not evidence of non-publication", "◷") + statCard("Automated publishing", "Off", "WebNovel publishing stays manual", "⏸") + '</div>' +
    '<section class="panel table-panel"><div class="table-meta"><strong>Novel platform records</strong><span>WebNovel only</span></div><div class="table-wrap"><table class="data-table"><thead><tr><th>NOVEL</th><th>WEBNOVEL LISTING</th><th>CONTRACT</th><th>RECORDED PUBLISHED</th><th>RECONCILIATION</th><th>ACTION</th></tr></thead><tbody>' + rows + '</tbody></table></div></section>';
  bindCommon();
  document.querySelectorAll("[data-edit-contract]").forEach((button) => button.addEventListener("click", () => openContractEditor(button.dataset.editContract)));
}
function renderContracts() {
  const rows = dashboard.novels.map((novel) => {
    const contract = novelState(novel.folder).contract || {};
    const status = contract.status || "Not recorded";
    return '<tr><td><div class="novel-cell">' + novelCover(novel) + '<div><strong>' + esc(novel.title) + '</strong><small>' + esc(novel.folder) + '</small></div></div></td><td>' + pill(status, status === "Contracted" ? "green" : status === "Failed" || status === "Terminated" || status === "Rejected" ? "red" : "gray") + '</td><td>' + esc(contract.decisionDate || "—") + '</td><td>' + esc(contract.webNovelUrl || "—") + '</td><td><button class="button secondary small" data-edit-contract="' + esc(novel.folder) + '">Edit record</button></td></tr>';
  }).join("");
  $("#view-content").innerHTML = heading("COMMERCIAL RECORDS", "Contract management", "Contract status is maintained as a separate record. A manuscript rebuild is not automatically a contract failure.", '<button class="button secondary" data-goto="reboots">View reboot records →</button>') +
    '<div class="panel table-panel"><div class="table-meta"><strong>Contract register</strong><span>' + dashboard.novels.filter((n) => novelState(n.folder).contract.status).length + ' of ' + dashboard.novels.length + ' configured</span></div><div class="table-wrap"><table class="data-table"><thead><tr><th>NOVEL</th><th>CONTRACT STATUS</th><th>DECISION DATE</th><th>WEBNOVEL LISTING</th><th>ACTION</th></tr></thead><tbody>' + rows + '</tbody></table></div></div>';
  bindCommon();
  document.querySelectorAll("[data-edit-contract]").forEach((button) => button.addEventListener("click", () => openContractEditor(button.dataset.editContract)));
}
function renderReboots() {
  const records = dashboard.novels.flatMap((novel) => (novelState(novel.folder).reboots || []).map((record) => ({ ...record, novel })));
  $("#view-content").innerHTML = heading("SEPARATE RELAUNCH TRACKS", "Reboot management", "A contract reboot creates a new pipeline while preserving the original listing and publication history.", '<button class="button primary" id="new-reboot">＋ Create reboot</button>') +
    '<div class="stats-grid grid" style="margin-bottom:15px">' + statCard("Reboot projects", records.length, "Separate records created by you", "↻") + statCard("Awaiting decision", records.filter((r) => r.status === "Awaiting author approval").length, "Author decision required", "◷") + statCard("In progress", records.filter((r) => !["Relaunched", "Cancelled"].includes(r.status)).length, "Active reboot workflows", "⇢") + statCard("Relaunched", records.filter((r) => r.status === "Relaunched").length, "Completed new listings", "✓") + '</div>' +
    (records.length ? '<div class="panel table-panel"><div class="table-wrap"><table class="data-table"><thead><tr><th>NOVEL</th><th>REBOOT</th><th>STATUS</th><th>REASON</th><th>CREATED</th></tr></thead><tbody>' + records.map((r) => '<tr><td><strong>' + esc(r.novel.title) + '</strong></td><td>' + esc(r.title || "Reboot") + '</td><td>' + pill(r.status || "Proposed", "amber") + '</td><td>' + esc(r.reason || "—") + '</td><td>' + esc(r.createdAt || "—") + '</td></tr>').join("") + '</tbody></table></div></div>' : '<div class="panel empty-state"><strong>No contract reboot records yet</strong>Rebuilds already present in novel folders are not assumed to be contract reboots. Create a separate record only when a contract-related relaunch is confirmed.</div>') +
    '<p class="muted" style="font-size:9px;margin-top:12px">Existing story rebuilds (for example, Shadow and Ember) are tracked in manuscript/project status, not automatically classified as contract reboots.</p>';
  bindCommon();
  $("#new-reboot").addEventListener("click", openRebootEditor);
}
function renderCalendar() {
  const slots = [];
  dashboard.novels.forEach((novel) => novel.chapters.forEach((chapter) => {
    if (chapter.evidence.targetDate) slots.push({ date: chapter.evidence.targetDate, novel, chapter, kind: "Target slot in release register" });
  }));
  dashboard.novels.forEach((novel) => Object.entries(novelState(novel.folder).chapters || {}).forEach(([number, record]) => {
    if (record.scheduledDate) slots.push({ date: record.scheduledDate, novel, chapter: novel.chapters.find((item) => item.number === Number(number)) || { number: Number(number), title: "Chapter " + number }, kind: "Manually scheduled" });
  }));
  slots.sort((a, b) => a.date.localeCompare(b.date));
  const items = slots.map((slot) => {
    const date = new Date(slot.date + "T12:00:00");
    return '<div class="calendar-item"><div class="calendar-date"><strong>' + date.getDate() + '</strong><small>' + date.toLocaleString("en", { month: "short" }) + '</small></div><div class="calendar-copy"><strong>' + esc(slot.novel.title) + ' · Chapter ' + slot.chapter.number + '</strong><small>' + esc(slot.chapter.title) + ' · ' + esc(slot.kind) + '</small></div>' + pill("Target / planned", "blue") + '</div>';
  }).join("");
  $("#view-content").innerHTML = heading("RELEASE PLANNING", "Publishing calendar", "Only dates explicitly found in the release register or entered by you are displayed.", '<button class="button secondary" data-goto="chapters">Manage chapters</button>') +
    (items ? '<div class="calendar-list">' + items + '</div>' : '<div class="panel empty-state"><strong>No release dates recorded</strong>Add a scheduled date to a chapter record to see it here.</div>') +
    '<div class="muted" style="font-size:9px;margin-top:12px">The January 2–3, 2027 entries for Naruto Chapters 78–79 are target slots from GitHub, not confirmed WebNovel scheduling or publication.</div>';
  bindCommon();
}
function renderGithub() {
  const sources = [
    { name: "my-novels", role: "Canonical manuscripts, Story Books, chapter files and release register", access: "Connected · public read", href: "https://github.com/" + OWNER + "/my-novels", good: true },
    { name: WRITING_REPO, role: "Writing prompts and chapter drafting workflow", access: dashboard.promptConnections[0].connected ? "Connected · private read" : "Token required", href: "https://github.com/" + OWNER + "/" + WRITING_REPO, good: dashboard.promptConnections[0].connected },
    { name: REVIEW_REPO, role: "Editorial review prompts and quality gates", access: dashboard.promptConnections[1].connected ? "Connected · private read" : "Token required", href: "https://github.com/" + OWNER + "/" + REVIEW_REPO, good: dashboard.promptConnections[1].connected },
    { name: APP_REPO, role: "Dashboard application and encrypted release-state storage", access: currentToken ? "Write access tested on save" : "Token required for write", href: "https://github.com/" + OWNER + "/" + APP_REPO, good: Boolean(currentToken) }
  ];
  const sourcesHtml = sources.map((source) => '<div class="source-row"><div class="source-icon">⌘</div><div class="source-copy"><strong>' + esc(source.name) + '</strong><small>' + esc(source.role) + ' · <a href="' + source.href + '" target="_blank" rel="noreferrer">Open repository ↗</a></small></div>' + pill(source.access, source.good ? "green" : "amber") + '</div>').join("");
  const prHtml = dashboard.openPullRequests.length ? dashboard.openPullRequests.map((pr) => '<div class="activity-row"><div class="activity-icon">⑂</div><div class="activity-copy"><strong>#' + pr.number + ' · ' + esc(pr.title) + (pr.draft ? ' ' + pill("Draft", "gray") : "") + '</strong><p>' + esc(pr.head) + ' → ' + esc(pr.base) + ' · <a class="text-link" href="' + pr.url + '" target="_blank" rel="noreferrer">Open PR ↗</a></p></div></div>').join("") : '<div class="empty-state">No open pull requests found in my-novels.</div>';
  $("#view-content").innerHTML = heading("REPOSITORY CONNECTIONS", "GitHub sources", "Three source repositories feed the manager. Manuscript files are read from my-novels; this application stores release metadata separately.", '<button class="button primary" data-goto="settings">Connect token</button>') +
    '<div class="section-grid"><section class="panel"><div class="panel-head"><div><h3>Repository connections</h3><p>Live repository access state</p></div><span class="pill blue">GitHub</span></div><div class="panel-body source-list">' + sourcesHtml + '</div></section><section class="panel"><div class="panel-head"><div><h3>Source snapshot</h3><p>Latest dashboard synchronization</p></div></div><div class="panel-body"><div class="detail-card" style="padding:0;border:0"><strong style="font-size:10px">Default branch</strong><p>main</p><strong style="font-size:10px">Tree SHA</strong><p style="overflow-wrap:anywhere">' + esc(dashboard.source.commit) + '</p><strong style="font-size:10px">Branches discovered</strong><p>' + dashboard.branches.length + '</p><strong style="font-size:10px">Open pull requests</strong><p>' + dashboard.openPullRequests.length + '</p><strong style="font-size:10px">Last sync</strong><p>' + new Date(dashboard.syncedAt).toLocaleString() + '</p></div></div></section></div>' +
    '<section class="panel"><div class="panel-head"><div><h3>Open pull requests in my-novels</h3><p>Current PR activity from GitHub</p></div><a class="text-link" href="https://github.com/' + OWNER + '/my-novels/pulls" target="_blank" rel="noreferrer">GitHub PRs ↗</a></div><div class="panel-body">' + prHtml + '</div></section>';
  bindCommon();
}
function renderActivity() {
  const activities = releaseState.activity || [];
  const content = activities.length ? activities.slice().reverse().map((item) => '<div class="activity-row"><div class="activity-icon">◷</div><div class="activity-copy"><strong>' + esc(item.action) + '</strong><p>' + esc(item.detail || "") + '</p><time>' + new Date(item.at).toLocaleString() + '</time></div></div>').join("") : '<div class="empty-state"><strong>No dashboard activity yet</strong>Your chapter, contract and reboot record changes will appear here.</div>';
  $("#view-content").innerHTML = heading("AUDIT TRAIL", "Activity log", "A record of dashboard-side decisions. GitHub commit history remains available in the source repository.", '<button class="button secondary" data-goto="github">View GitHub activity</button>') + '<section class="panel"><div class="panel-head"><div><h3>Recent activity</h3><p>' + activities.length + ' recorded dashboard events</p></div></div><div class="panel-body activity-list">' + content + '</div></section>';
  bindCommon();
}
function renderSettings() {
  const ready = dashboard.promptConnections.every((repo) => repo.connected);
  $("#view-content").innerHTML = heading("CONFIGURATION", "Settings", "Connect private repositories and configure how release records are saved.", '<button class="button secondary" id="settings-sync">Refresh connections</button>') +
    '<div class="detail-grid"><section class="detail-card"><h3>Private GitHub repositories</h3><p>Use a fine-grained personal access token for your GitHub account. The token stays in this browser session storage and is only sent to the application server when needed.</p><div class="field"><label class="field-label" for="github-token">Fine-grained GitHub token</label><input id="github-token" type="password" autocomplete="off" placeholder="' + (currentToken ? "Token saved in this tab" : "github_pat_…") + '"></div><div style="display:flex;gap:8px"><button class="button primary" id="connect-token">Connect repositories</button><button class="button secondary" id="clear-token">Disconnect</button></div><p id="token-result" style="margin-top:10px">' + (ready ? '<span class="pill green">Both prompt repositories connected</span>' : '<span class="pill amber">Private repositories need a token</span>') + '</p></section>' +
    '<section class="detail-card"><h3>Token permissions</h3><p>Create a fine-grained token at GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens.</p><strong style="font-size:10px">Repository access</strong><p>Select these four repositories: <b>novel-prompt-book</b>, <b>novel-review-prompt-book</b>, <b>my-novels</b> and <b>novel-release-manager</b>.</p><strong style="font-size:10px">Permissions</strong><p><b>Contents: Read-only</b> for the writing, review and novels repositories. <b>Contents: Read and write</b> for novel-release-manager. Metadata read access is required.</p><p>Do not grant administration, workflow or organization permissions.</p></section>' +
    '<section class="detail-card"><h3>Release record storage</h3><p>Release states are encrypted with AES-256-GCM before being committed to this dashboard repository. The encryption key lives in Vercel environment variables.</p><p><span class="pill ' + (currentToken ? "green" : "amber") + '">' + (currentToken ? "GitHub write token present" : "Connect token to enable cloud sync") + '</span></p><p>Without a token, edits are kept in this browser only. Connect the token to sync encrypted state across devices.</p></section>' +
    '<section class="detail-card"><h3>Publishing safeguards</h3><p><span class="pill green">Manual publishing</span></p><p>WebNovel publication is never automated. Manuscript presence, editorial review, author approval, canon promotion and external publication remain separate states.</p><p>Story rebuilds are not automatically classified as contract reboots. Reboot records are created separately by the author.</p></section></div>';
  bindCommon();
  $("#connect-token").addEventListener("click", async () => {
    const value = $("#github-token").value.trim();
    if (!value && !currentToken) return toast("Enter a fine-grained GitHub token first.");
    if (value) { currentToken = value; sessionStorage.setItem("nrm_github_token", value); }
    $("#token-result").textContent = "Testing repository access…";
    try {
      const result = await request("/api/dashboard");
      dashboard = result;
      const missing = result.promptConnections.filter((repo) => !repo.connected);
      $("#token-result").innerHTML = missing.length ? '<span class="pill amber">Some repositories still inaccessible</span><p class="muted" style="font-size:9px">' + missing.map((item) => esc(item.name + ": " + item.reason)).join("<br>") + '</p>' : '<span class="pill green">Both prompt repositories connected</span>';
      renderSettings();
      toast("GitHub source connection updated.");
    } catch (error) {
      $("#token-result").textContent = error.message;
      toast(error.message);
    }
  });
  $("#clear-token").addEventListener("click", () => {
    sessionStorage.removeItem("nrm_github_token");
    currentToken = "";
    loadDashboard(true).then(() => navigate("settings"));
    toast("GitHub token removed from this browser session.");
  });
  $("#settings-sync").addEventListener("click", () => loadDashboard(true));
}
function bindCommon() {
  document.querySelectorAll("[data-goto]").forEach(button=>button.addEventListener("click",()=>navigate(button.dataset.goto)));
  document.querySelectorAll("[data-open-novel]").forEach(button=>button.addEventListener("click",()=>openNovel(button.dataset.openNovel)));
}
function openNovel(identifier,tab="about"){const novel=dashboard.novels.find(item=>item.projectId===identifier||item.folder===identifier);selectedNovelSlug=novel?novel.folder:identifier;selectedNovelTab=tab;navigate("novel-detail");}
function isChapterApproved(novel,chapter){const r=getChapterState(novel.folder,chapter.number);return r.approval?r.approval==="approved":chapter.evidence.approval==="Approved";}
function renderCharacterWorkspace(novel) {
 const linked=(novel.universes||[]).map(ref=>{
  const universe=(dashboard.universes||[]).find(item=>item.universeId===ref.universeId);
  const source=universe&&universe.characterSource;
  const sourcePath=typeof source==="string"?source:(source&&source.path)||"";
  return '<div class="universe-reference-row"><div><strong>'+esc(universe?universe.name:ref.universeId)+'</strong><small>Version '+esc(ref.version)+' · shared franchise source</small></div>'+
   (sourcePath?'<button class="button secondary small" data-read-document="'+esc(sourcePath)+'">Open shared character index</button>':'<span class="pill amber">Source not imported</span>')+'</div>';
 }).join("");
 return '<div class="character-workspace"><section class="panel"><div class="panel-head"><div><h3>Shared franchise character sources</h3><p>One authoritative source per franchise; project adaptations do not duplicate shared canon.</p></div></div><div class="panel-body">'+
  (linked||'<p class="muted">This original project has no shared franchise character source. Its characters remain project-owned.</p>')+
  '</div></section><section class="panel resource-panel"><div class="panel-head"><div><h3>Project-owned characters and adaptations</h3><p>Local adaptations, alternate-universe decisions and original characters remain in this project.</p></div></div>'+renderResourceList(novel,"characters")+'</section></div>';
}

function renderUniverseReferences(novel) {
 const linked=(novel.universes||[]).map(ref=>{
  const universe=(dashboard.universes||[]).find(item=>item.universeId===ref.universeId);
  const current=universe&&universe.version;
  const versionState=current&&current!==ref.version?"A newer library version exists; this project remains pinned.":"Pinned version is current.";
  const readme=universe&&universe.path?universe.path+"/README.md":"";
  const source=universe&&universe.characterSource;
  const sourcePath=typeof source==="string"?source:(source&&source.path)||"";
  return '<div class="universe-reference-row"><div><strong>'+esc(universe?universe.name:ref.universeId)+'</strong><small>Project pin: '+esc(ref.version)+' · '+esc(ref.relationship||"reference")+'</small><small>'+esc(versionState)+'</small></div><div class="table-actions">'+
   (readme?'<button class="button secondary small" data-read-document="'+esc(readme)+'">Read guide</button>':'')+
   (sourcePath?'<button class="button secondary small" data-read-document="'+esc(sourcePath)+'">Character source</button>':'')+
   '</div></div>';
 }).join("");
 return '<section class="panel"><div class="panel-head"><div><h3>Universe pins</h3><p>Project-level version selection. Shared updates require impact review and explicit adoption.</p></div></div><div class="panel-body">'+
  (linked||'<p class="muted">This project is self-contained and does not depend on a shared franchise universe.</p>')+
  '<p class="muted small-copy">Original characters remain project-owned. Project-specific franchise adaptations and deviations belong in the project adaptation layer. Conflicts are recorded for author resolution; they are never reconciled automatically.</p></div></section>';
}

function renderNovelDetail(){
 const novel=dashboard.novels.find(n=>n.projectId===selectedNovelSlug||n.folder===selectedNovelSlug);if(!novel){navigate("novels");return;}
 const tabs=[["about","About"],["chapters","Chapters"],["rewrite-drafts","Rewrite drafts"],["storybook","Story Book"],["characters","Characters"],["worldbuilding","Worldbuilding"],["outlines","Outlines"],["universe-references","Universe References"],["publishing","Publishing"]].filter(([key])=>key!=="rewrite-drafts"||novel.projectId==="naruto-the-world-madara-could-not-control");
 const tabbar=tabs.map(([k,v])=>'<button class="novel-tab '+(selectedNovelTab===k?"active":"")+'" data-novel-tab="'+k+'">'+v+'</button>').join("");
 const approved=novel.chapters.filter(ch=>isChapterApproved(novel,ch)).length,released=novel.chapters.filter(ch=>getChapterState(novel.folder,ch.number).publicationStatus==="published").length;
 let body="";
 if(selectedNovelTab==="about"){
 body='<div class="novel-about-grid"><section class="panel novel-about-main"><div class="novel-about-cover">'+novelCover(novel,true)+'</div><div><div class="heading-kicker">NOVEL OVERVIEW</div><h2>'+esc(novel.title)+'</h2><p class="novel-genre">'+esc(novel.genre)+'</p><p class="about-description">'+esc(novel.description||"No synopsis is recorded in the novel index. Open the novel brief below for the source description.")+'</p><div class="about-chips">'+pill(novel.status,statusTone(novel.status))+' '+pill(novel.chapterCount+" chapter files","blue")+'</div></div></section><section class="panel"><div class="panel-head"><div><h3>Production snapshot</h3><p>Manuscript and release records</p></div></div><div class="panel-body"><div class="novel-metrics"><div><strong>'+novel.chapterCount+'</strong><small>Chapters</small></div><div><strong>'+approved+'</strong><small>Approved</small></div><div><strong>'+released+'</strong><small>Released</small></div></div><p class="muted small-copy">'+esc(manuscriptLabel(novel))+'</p><a class="text-link" href="'+esc(novel.repositoryUrl)+'" target="_blank" rel="noopener noreferrer">Open GitHub ↗</a></div></section></div><section class="panel resource-panel"><div class="panel-head"><div><h3>Novel documents</h3><p>Source files stored in my-novels</p></div></div>'+renderResourceList(novel,"about")+'</section>';
 }else if(selectedNovelTab==="chapters"){body=renderNovelChapters(novel);}
 else if(selectedNovelTab==="rewrite-drafts"){
  body=novel.rewriteDrafts
   ?renderRewriteDrafts(novel)
   :'<div id="rewrite-drafts-content"><section class="panel empty-state"><div class="spinner"></div>Loading the rewrite branch inventory…</section></div>';
 }
 else if(selectedNovelTab==="characters"){body=renderCharacterWorkspace(novel);}
 else if(selectedNovelTab==="universe-references"){body=renderUniverseReferences(novel);}
 else if(selectedNovelTab==="publishing"){const c=novelState(novel.folder).contract||{};body='<section class="panel"><div class="panel-head"><div><h3>Publishing & contract</h3><p>Manual WebNovel tracking</p></div><button class="button secondary small" data-edit-contract="'+esc(novel.folder)+'">Edit contract</button></div><div class="panel-body"><div class="detail-grid"><div><small class="muted">Contract status</small><p>'+pill(c.status||"Not recorded",c.status==="Contracted"?"green":"gray")+'</p></div><div><small class="muted">Published chapters</small><p><strong>'+released+' / '+novel.chapterCount+'</strong></p></div><div><small class="muted">Listing</small><p>'+(c.webNovelUrl?'<a class="text-link" target="_blank" rel="noopener noreferrer" href="'+esc(c.webNovelUrl)+'">Open listing ↗</a>':"Not linked")+'</p></div><div><small class="muted">Decision date</small><p>'+esc(c.decisionDate||"Not recorded")+'</p></div></div></div></section><section class="panel resource-panel"><div class="panel-head"><div><h3>Release documents</h3></div></div>'+renderResourceList(novel,"publishing")+'</section>';}
 else{body='<section class="panel resource-panel"><div class="panel-head"><div><h3>'+esc(tabs.find(t=>t[0]===selectedNovelTab)[1])+'</h3><p>Active source documents; archived and research-only files are excluded.</p></div></div>'+renderResourceList(novel,selectedNovelTab)+'</section>';}
 $("#view-content").innerHTML='<div class="novel-detail-top"><button class="back-link" data-back-library>← All novels</button><div class="novel-detail-heading"><div><div class="heading-kicker">NOVEL WORKSPACE</div><h1>'+esc(novel.title)+'</h1><p>'+esc(novel.genre)+'</p></div><div class="novel-workspace-actions"><a class="button secondary small" href="/api/novel-zip?projectId='+encodeURIComponent(novel.projectId||novel.folder)+'">↓ Download ZIP</a><a class="text-link" href="'+esc(novel.repositoryUrl)+'" target="_blank" rel="noopener noreferrer">GitHub ↗</a></div></div></div><nav class="novel-tabs">'+tabbar+'</nav><div class="novel-tab-content">'+body+'</div>';
 $("#page-title").textContent=novel.title;
 document.querySelectorAll("[data-novel-tab]").forEach(b=>b.addEventListener("click",()=>{selectedNovelTab=b.dataset.novelTab;renderNovelDetail();if(selectedNovelTab==="rewrite-drafts")refreshRewriteInventory();}));
 document.querySelector("[data-back-library]").addEventListener("click",()=>navigate("novels"));
 document.querySelectorAll("[data-read-chapter]").forEach(b=>b.addEventListener("click",()=>{const ch=novel.chapters.find(x=>x.number===Number(b.dataset.readChapter));if(ch)openChapterReader({...ch,novel});}));
 document.querySelectorAll("[data-read-rewrite]").forEach(b=>b.addEventListener("click",()=>{const drafts=novel.rewriteDrafts;if(!drafts)return;const ch=drafts.chapters.find(x=>x.number===Number(b.dataset.readRewrite));if(ch)openChapterReader({...ch,projectId:novel.projectId,commit:drafts.commit,novel:{title:"Uchiha Sovereign · Rewrite Drafts",chapters:drafts.chapters}});}));
 document.querySelectorAll("[data-read-review]").forEach(b=>b.addEventListener("click",()=>{const review=novel.rewriteDrafts?.latestReviewChapter;if(review)openChapterReader({...review,projectId:novel.projectId,novel:{title:"Uchiha Sovereign · Latest Review Draft",projectId:novel.projectId,chapters:[review]}});}));
 const refreshRewrite=$("#refresh-rewrite-drafts");if(refreshRewrite)refreshRewrite.addEventListener("click",refreshRewriteInventory);
 document.querySelectorAll("[data-chapter-approval],[data-chapter-scheduled],[data-chapter-release]").forEach(b=>b.addEventListener("click",()=>toggleChapterFlag(novel,Number(b.dataset.number),b.hasAttribute("data-chapter-approval")?"approval":b.hasAttribute("data-chapter-scheduled")?"scheduled":"release")));
 document.querySelectorAll("[data-read-document]").forEach(b=>b.addEventListener("click",()=>openNovelDocument(b.dataset.readDocument)));
 document.querySelectorAll("[data-edit-contract]").forEach(b=>b.addEventListener("click",()=>openContractEditor(b.dataset.editContract)));
}
async function refreshRewriteInventory() {
 const button=$("#refresh-rewrite-drafts");
 const host=$("#rewrite-drafts-content");
 if(button){button.disabled=true;button.textContent="Refreshing…";}
 if(host)host.innerHTML='<div class="panel empty-state"><div class="spinner"></div>Loading the rewrite branch inventory…</div>';
 try {
  const drafts=await request("/api/rewrite-drafts");
  const novel=dashboard.novels.find(item=>item.projectId==="naruto-the-world-madara-could-not-control");
  if(!novel)throw new Error("Naruto project is not available in the current dashboard.");
  novel.rewriteDrafts=drafts;
  renderNovelDetail();
 } catch(error) {
  if(host)host.innerHTML='<section class="panel"><div class="reader-error"><strong>Rewrite inventory unavailable</strong><p>'+esc(error.message)+'</p><button class="button secondary small" id="retry-rewrite-drafts">Retry</button></div></section>';
  const retry=$("#retry-rewrite-drafts");if(retry)retry.addEventListener("click",refreshRewriteInventory);
 } finally {
  const refreshed=$("#refresh-rewrite-drafts");
  if(refreshed){refreshed.disabled=false;refreshed.textContent="Refresh branch inventory";}
 }
}
function renderRewriteDrafts(novel) {
 const drafts=novel.rewriteDrafts;
 if(!drafts)return '<section class="panel"><div class="empty-state"><strong>Rewrite branch unavailable</strong>The live branch inventory could not be loaded. Refresh GitHub sync and try again.</div></section>';
 const book1=drafts.chapters.filter(ch=>ch.book===1),book2=drafts.chapters.filter(ch=>ch.book===2);
 const latestReview=drafts.latestReviewChapter;
 const latestReviewPanel=latestReview?'<section class="panel rewrite-arc-panel"><div class="panel-head"><div><h3>Latest reviewed chapter</h3><p>'+esc(latestReview.arcTitle)+' · Chapter '+latestReview.number+'</p></div><span class="pill amber">REVIEW DRAFT</span></div><div class="panel-body"><div class="rewrite-chapter-list"><button class="rewrite-chapter-row" type="button" data-read-review="'+latestReview.number+'"><span class="toc-number">CHAPTER '+String(latestReview.number).padStart(3,"0")+'</span><span class="rewrite-chapter-copy"><strong>'+esc(latestReview.title)+'</strong><small>'+latestReview.words.toLocaleString()+' words · '+esc(latestReview.sourceLabel)+' · Not canonical</small></span><span class="resource-open">Read →</span></button></div><p class="muted small-copy">This is a read-only review copy stored in the manager. It does not alter the canonical manuscript, author approval, release schedule or WebNovel publication state.</p></div></section>':'';
 const groups=(items)=>[...new Set(items.map(ch=>ch.arcId))].map(arcId=>{
  const chapters=items.filter(ch=>ch.arcId===arcId);
  return '<section class="panel rewrite-arc-panel"><div class="panel-head"><div><h3>'+esc(chapters[0].arcTitle)+'</h3><p>'+chapters.length+' draft chapters</p></div></div><div class="rewrite-chapter-list">'+chapters.map(ch=>
   '<button class="rewrite-chapter-row" type="button" data-read-rewrite="'+ch.number+'"><span class="toc-number">CHAPTER '+String(ch.number).padStart(3,"0")+'</span><span class="rewrite-chapter-copy"><strong>'+esc(ch.title)+'</strong><small>POV: '+esc(ch.pov)+' · Draft only</small></span><span class="resource-open">Read →</span></button>'
  ).join("")+'</div></section>';
 }).join("");
 return '<div id="rewrite-drafts-content"><section class="panel rewrite-warning"><div class="panel-body"><div class="rewrite-warning-title"><span class="pill amber">READ-ONLY DRAFTS</span><span class="pill blue">Branch: '+esc(drafts.branch)+'</span></div><h3>Uchiha Sovereign · Rewrite review</h3><p>These chapters are read directly from the rewrite branch. They are not part of the canonical 07-CHAPTERS manuscript and have no approval, release or publication status in this manager.</p><div class="rewrite-counts"><div><strong>'+book1.length+'</strong><small>Book 1 · Chapters 1–55</small></div><div><strong>'+book2.length+'</strong><small>Book 2 · Chapter 56 onward</small></div><div><strong>'+drafts.total+'</strong><small>Live draft files</small></div></div><p class="muted small-copy">Branch head: <code>'+esc(drafts.commit.slice(0,7))+'</code> · Last commit: '+esc(drafts.updatedAt||"Not available")+'</p><button class="button secondary small" id="refresh-rewrite-drafts">Refresh branch inventory</button></div></section>' +
 latestReviewPanel + ' <div id="rewrite-draft-books"><h2 class="rewrite-book-heading">Book 1 <span>Chapters 1–55</span></h2>'+(book1.length?groups(book1):'<div class="panel empty-state">No Book 1 draft files found.</div>')+
 '<h2 class="rewrite-book-heading">Book 2 <span>Chapter 56 onward</span></h2>'+(book2.length?groups(book2):'<div class="panel empty-state">No Book 2 draft files found yet.</div>')+'</div></div>';
}
function renderNovelChapters(novel){
 const rows=novel.chapters.slice().sort((a,b)=>a.number-b.number).map(ch=>{
 const record=getChapterState(novel.folder,ch.number),approved=isChapterApproved(novel,ch),scheduled=record.scheduled===true||(record.scheduled!==false&&record.publicationStatus==="scheduled"),released=record.publicationStatus==="published";
 return '<article class="toc-row"><button class="toc-chapter-open" data-read-chapter="'+ch.number+'"><span class="toc-number">CHAPTER '+String(ch.number).padStart(3,"0")+'</span><strong>'+esc(ch.title)+'</strong><small>Read chapter →</small></button><div class="toc-statuses"><button class="status-toggle '+(approved?"is-on approved":"")+'" data-chapter-approval data-number="'+ch.number+'" aria-pressed="'+approved+'"><span class="status-indicator">'+(approved?"✓":"")+'</span>Approved</button><button class="status-toggle '+(scheduled?"is-on scheduled":"")+'" data-chapter-scheduled data-number="'+ch.number+'" aria-pressed="'+scheduled+'"><span class="status-indicator">'+(scheduled?"✓":"")+'</span>Scheduled</button><button class="status-toggle '+(released?"is-on released":"")+'" data-chapter-release data-number="'+ch.number+'" aria-pressed="'+released+'"><span class="status-indicator">'+(released?"✓":"")+'</span>Released</button></div></article>';
 }).join("");
 const approvedCount=novel.chapters.filter(ch=>isChapterApproved(novel,ch)).length,scheduledCount=novel.chapters.filter(ch=>{const r=getChapterState(novel.folder,ch.number);return r.scheduled===true||(r.scheduled!==false&&r.publicationStatus==="scheduled");}).length,releasedCount=novel.chapters.filter(ch=>getChapterState(novel.folder,ch.number).publicationStatus==="published").length;
 return '<section class="panel toc-panel"><div class="toc-summary"><div><h3>Table of Contents</h3><p>'+novel.chapterCount+' chapters · select a title to read</p></div><div class="toc-counts"><span>'+novel.chapterCount+' files present</span><span>'+approvedCount+' approved</span><span>'+scheduledCount+' scheduled</span><span>'+releasedCount+' released</span></div></div><div class="toc-list">'+(rows||'<div class="empty-state">No chapter files found.</div>')+'</div><div class="toc-footnote">Approval, scheduling and release are independent flags. Existing records are retained; unchecked means no flag is recorded.</div></section>';
}
function renderResourceList(novel,category){
 const docs=(novel.documents||[]).filter(d=>d.category===category);
 if(!docs.length)return '<div class="empty-state"><strong>No documents found</strong>No matching active source documents were found in this novel folder.</div>';
 return '<div class="resource-list">'+docs.map(d=>'<button class="resource-row-button" data-read-document="'+esc(d.path)+'"><span class="resource-file">MD</span><span><strong>'+esc(d.title)+'</strong><small>'+esc(d.path)+'</small></span><span class="resource-open">Open ↗</span></button>').join("")+'</div>';
}
async function openNovelDocument(path){
 document.querySelector("#modal-backdrop .modal").classList.remove("reader-modal");$("#modal-foot").style.display="none";
 $("#modal-title").textContent=path.split("/").pop().replace(/\.md$/i,"").replace(/[-_]/g," ");$("#modal-eyebrow").textContent=(path.startsWith("00-SHARED-UNIVERSES/")?"SHARED UNIVERSE":"PROJECT") + " · SOURCE DOCUMENT";
 $("#modal-content").innerHTML='<div class="reader-loading"><div class="spinner"></div><span>Loading source document…</span></div>';$("#modal-backdrop").classList.remove("hidden");
 try{const d=await request("/api/document?path="+encodeURIComponent(path));$("#modal-content").innerHTML='<div class="reader-toolbar"><div class="reader-meta"><span class="pill blue">GITHUB · MAIN</span><span>'+d.content.trim().split(/\s+/).length.toLocaleString()+' words</span></div><a class="text-link" href="'+esc(d.url)+'" target="_blank" rel="noopener noreferrer">Open source ↗</a></div><article class="reader-body">'+renderMarkdown(d.content)+'</article>';}
 catch(e){$("#modal-content").innerHTML='<div class="reader-error"><strong>Could not load document</strong><p>'+esc(e.message)+'</p></div>';}
}
function toggleChapterFlag(novel,number,flag){
 const old=getChapterState(novel.folder,number),updated={...old};
 if(flag==="approval")updated.approval=updated.approval==="approved"?"unreviewed":"approved";
 else if(flag==="scheduled")updated.scheduled=!(updated.scheduled===true||(updated.scheduled!==false&&updated.publicationStatus==="scheduled"));
 else updated.publicationStatus=updated.publicationStatus==="published"?"unverified":"published";
 updated.updatedAt=new Date().toISOString();novelState(novel.folder).chapters[number]=updated;
 const statusValue=flag==="approval"?updated.approval:flag==="scheduled"?(updated.scheduled?"scheduled":"not scheduled"):updated.publicationStatus;
 addActivity("Toggled Chapter "+number+" "+flag,novel.title+" · "+statusValue);
 renderNovelDetail();saveState();
}

function addActivity(action, detail) {
  releaseState.activity = (releaseState.activity || []);
  releaseState.activity.push({ action, detail, at: new Date().toISOString() });
  if (releaseState.activity.length > 300) releaseState.activity = releaseState.activity.slice(-300);
}
async function saveState() {
  releaseState.updatedAt = new Date().toISOString();
  localStorage.setItem("nrm_release_state", JSON.stringify(releaseState));
  if (!currentToken) {
    releaseStateSource = "browser";
    setSyncLabel("Browser copy · not synced", "amber"); toast("Saved in this browser. Connect GitHub in Settings to sync across devices."); return Promise.resolve(); }
  const snapshot = structuredClone(releaseState);
  saveQueue = saveQueue.then(async () => {
    await request("/api/state", { method: "PUT", body: JSON.stringify({ state: snapshot }) });
    toast("Changes saved to GitHub.");
  }).catch(error => { toast("Saved locally; GitHub sync failed: " + error.message); });
  return saveQueue;
}

function openModal(title, eyebrow, content, onSave) {
  document.querySelector("#modal-backdrop .modal").classList.remove("reader-modal");
  $("#modal-foot").style.display = "";
  $("#modal-title").textContent = title;
  $("#modal-eyebrow").textContent = eyebrow;
  $("#modal-content").innerHTML = content;
  modalAction = onSave;
  $("#modal-backdrop").classList.remove("hidden");
}
function closeModal() {
  $("#modal-backdrop").classList.add("hidden");
  document.querySelector("#modal-backdrop .modal").classList.remove("reader-modal");
  $("#modal-foot").style.display = "";
  modalAction = null;
  readerChapter = null;
}
$("#modal-close").addEventListener("click", closeModal);
$("#modal-cancel").addEventListener("click", closeModal);
$("#modal-backdrop").addEventListener("click", (event) => { if (event.target.id === "modal-backdrop") closeModal(); });
$("#modal-save").addEventListener("click", async () => {
  if (!modalAction) return closeModal();
  const success = await modalAction();
  if (success !== false) closeModal();
});

function openChapterEditor(slug, number) {
  const novel = dashboard.novels.find((item) => item.folder === slug);
  const chapter = novel.chapters.find((item) => item.number === number);
  const record = getChapterState(slug, number);
  const approval = record.approval || (chapter.evidence.approval === "Approved" ? "approved" : chapter.evidence.approval === "Awaiting author approval" ? "awaiting" : "unreviewed");
  const status = record.publicationStatus || "unverified";
  activeChapter = { slug, number };
  openModal("Chapter " + number + " · " + novel.title, "CHAPTER RELEASE RECORD", '<div class="field-grid"><div class="field"><label class="field-label">Author approval</label><select id="edit-approval"><option value="unreviewed">Not recorded</option><option value="approved" ' + (approval === "approved" ? "selected" : "") + '>Approved by author</option><option value="revision">Revision required</option><option value="rejected">Not approved</option></select></div><div class="field"><label class="field-label">WebNovel publication status</label><select id="edit-publication"><option value="unverified" ' + (status === "unverified" ? "selected" : "") + '>Unverified / not recorded</option><option value="not-published" ' + (status === "not-published" ? "selected" : "") + '>Manually confirmed not published</option><option value="scheduled" ' + (status === "scheduled" ? "selected" : "") + '>Scheduled</option><option value="published" ' + (status === "published" ? "selected" : "") + '>Published (manually confirmed)</option><option value="failed" ' + (status === "failed" ? "selected" : "") + '>Publication failed</option><option value="removed" ' + (status === "removed" ? "selected" : "") + '>Removed from platform</option></select></div><div class="field"><label class="field-label">Publication date</label><input id="edit-published-at" type="date" value="' + esc(record.publishedAt || record.scheduledDate || chapter.evidence.targetDate || "") + '"></div><div class="field"><label class="field-label">Published chapter URL</label><input id="edit-published-url" type="url" placeholder="https://www.webnovel.com/…" value="' + esc(record.publishedUrl || "") + '"></div><div class="field full-span"><label class="field-label">Notes</label><textarea id="edit-chapter-notes" placeholder="Record the confirmation source, version, or release note…">' + esc(record.notes || chapter.evidence.note || "") + '</textarea><small>Publication status changes are dashboard records only. They do not publish or modify the chapter on WebNovel or GitHub.</small></div></div>', async () => {
    const updated = {
      ...record,
      approval: $("#edit-approval").value,
      publicationStatus: $("#edit-publication").value,
      publishedAt: $("#edit-published-at").value,
      publishedUrl: $("#edit-published-url").value.trim(),
      notes: $("#edit-chapter-notes").value.trim(),
      updatedAt: new Date().toISOString()
    };
    if (updated.publicationStatus === "published" && !updated.publishedUrl && !updated.publishedAt) {
      toast("Add a publication date or WebNovel chapter URL to confirm this release.");
      return false;
    }
    novelState(slug).chapters[number] = updated;
    addActivity("Updated Chapter " + number + " record", novel.title + " · " + updated.publicationStatus + " · approval: " + updated.approval);
    await saveState();
    renderView();
    return true;
  });
}
function openContractEditor(slug) {
  const novel = dashboard.novels.find((item) => item.folder === slug);
  const contract = novelState(slug).contract || {};
  const statuses = ["Not recorded", "Not applied", "Applied", "Under review", "Contract offered", "Contracted", "Rejected", "Failed", "Terminated", "On hold"];
  openModal("Platform & contract · " + novel.title, "NOVEL RECORD", '<div class="field-grid"><div class="field"><label class="field-label">Contract status</label><select id="contract-status">' + statuses.map((status) => '<option ' + ((contract.status || "Not recorded") === status ? "selected" : "") + '>' + status + '</option>').join("") + '</select></div><div class="field"><label class="field-label">Decision date</label><input id="contract-date" type="date" value="' + esc(contract.decisionDate || "") + '"></div><div class="field full-span"><label class="field-label">WebNovel listing URL</label><input id="contract-url" type="url" placeholder="https://www.webnovel.com/…" value="' + esc(contract.webNovelUrl || "") + '"></div><div class="field"><label class="field-label">WebNovel novel ID</label><input id="contract-id" value="' + esc(contract.webNovelId || "") + '" placeholder="Optional"></div><div class="field"><label class="field-label">Contract end date</label><input id="contract-end" type="date" value="' + esc(contract.endDate || "") + '"></div><div class="field full-span"><label class="field-label">Contract notes</label><textarea id="contract-notes" placeholder="Decision reason, correspondence reference, or other notes…">' + esc(contract.notes || "") + '</textarea></div></div>', async () => {
    novelState(slug).contract = {
      status: $("#contract-status").value,
      decisionDate: $("#contract-date").value,
      webNovelUrl: $("#contract-url").value.trim(),
      webNovelId: $("#contract-id").value.trim(),
      endDate: $("#contract-end").value,
      notes: $("#contract-notes").value.trim(),
      updatedAt: new Date().toISOString()
    };
    addActivity("Updated contract and listing record", novel.title + " · " + $("#contract-status").value);
    await saveState();
    renderView();
    return true;
  });
}
function openRebootEditor() {
  const options = dashboard.novels.map((novel) => '<option value="' + esc(novel.folder) + '">' + esc(novel.title) + '</option>').join("");
  const stages = ["Reboot proposed", "Awaiting author approval", "Reboot approved", "Manuscript revision", "Editorial review", "Release preparation", "Relaunch ready", "Relaunched", "Cancelled"];
  openModal("Create separate reboot pipeline", "CONTRACT REBOOT", '<div class="field-grid"><div class="field full-span"><label class="field-label">Original novel</label><select id="reboot-novel">' + options + '</select></div><div class="field"><label class="field-label">Reboot title / label</label><input id="reboot-title" placeholder="e.g. WebNovel relaunch 2027"></div><div class="field"><label class="field-label">Reboot status</label><select id="reboot-status">' + stages.map((stage) => '<option>' + stage + '</option>').join("") + '</select></div><div class="field full-span"><label class="field-label">Reason for reboot</label><textarea id="reboot-reason" placeholder="Record the confirmed contract or platform reason…"></textarea></div><div class="field full-span"><label class="field-label">Previous listing URL</label><input id="reboot-old-url" type="url" placeholder="Original WebNovel listing"></div><div class="field full-span"><label class="field-label">New listing URL (when available)</label><input id="reboot-new-url" type="url" placeholder="New WebNovel listing"></div></div><p class="muted" style="font-size:9px">This creates a new dashboard pipeline. It does not alter the original novel, manuscripts, or platform listing.</p>', async () => {
    const slug = $("#reboot-novel").value;
    const novel = dashboard.novels.find((item) => item.folder === slug);
    const reason = $("#reboot-reason").value.trim();
    if (!reason) { toast("Enter the reboot reason before creating the record."); return false; }
    const record = {
      id: "reboot-" + Date.now(),
      title: $("#reboot-title").value.trim() || "New reboot",
      status: $("#reboot-status").value,
      reason,
      previousListingUrl: $("#reboot-old-url").value.trim(),
      newListingUrl: $("#reboot-new-url").value.trim(),
      createdAt: new Date().toISOString().slice(0, 10),
      createdAtTimestamp: new Date().toISOString()
    };
    novelState(slug).reboots = [...(novelState(slug).reboots || []), record];
    addActivity("Created separate reboot pipeline", novel.title + " · " + record.title);
    await saveState();
    renderView();
    return true;
  });
}

function applyTheme(theme){document.documentElement.dataset.theme=theme;localStorage.setItem("nrm_theme",theme);const b=$("#theme-toggle");if(b)b.textContent=theme==="dark"?"☀ Light":"☾ Dark";}
applyTheme(localStorage.getItem("nrm_theme")||"light");
$("#theme-toggle")?.addEventListener("click",()=>applyTheme(document.documentElement.dataset.theme==="dark"?"light":"dark"));
init();
