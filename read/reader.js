"use strict";

(function () {
  const view = document.getElementById("view");
  let catalog = null;
  let catalogPromise = null;

  const store = {
    get(key, fallback) { try { const v = localStorage.getItem("lib_" + key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
    set(key, value) { try { localStorage.setItem("lib_" + key, JSON.stringify(value)); } catch { /* storage unavailable */ } }
  };
  const esc = (value) => String(value == null ? "" : value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtDate = (iso) => { if (!iso) return ""; const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }); };
  const ago = (iso) => {
    if (!iso) return ""; const ms = Date.now() - new Date(iso).getTime(); if (isNaN(ms)) return "";
    const days = Math.floor(ms / 86400000);
    if (days < 1) return "today"; if (days === 1) return "yesterday"; if (days < 30) return days + " days ago";
    return fmtDate(iso);
  };

  // ---------- settings ----------
  const root = document.documentElement;
  function applySettings() {
    root.dataset.theme = store.get("theme", "night");
    root.style.setProperty("--read-size", store.get("size", 19) + "px");
    document.querySelectorAll("[data-theme-set]").forEach((b) => b.classList.toggle("on", b.dataset.themeSet === root.dataset.theme));
  }
  applySettings();
  const panel = document.getElementById("settings");
  const toggle = document.getElementById("settings-toggle");
  toggle.addEventListener("click", () => { panel.hidden = !panel.hidden; toggle.setAttribute("aria-expanded", String(!panel.hidden)); });
  panel.addEventListener("click", (e) => {
    const t = e.target.closest("button"); if (!t) return;
    if (t.dataset.size) store.set("size", Math.min(26, Math.max(15, store.get("size", 19) + Number(t.dataset.size))));
    if (t.dataset.themeSet) store.set("theme", t.dataset.themeSet);
    applySettings();
  });
  document.addEventListener("click", (e) => { if (!panel.hidden && !e.target.closest("#settings, #settings-toggle")) { panel.hidden = true; toggle.setAttribute("aria-expanded", "false"); } });

  // ---------- data ----------
  async function getJson(url) {
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Something went wrong.");
    return data;
  }
  function loadCatalog() {
    if (catalog) return Promise.resolve(catalog);
    if (!catalogPromise) catalogPromise = getJson("/api/public").then((d) => (catalog = d.novels || [])).catch((e) => { catalogPromise = null; throw e; });
    return catalogPromise;
  }

  // ---------- markdown (prose subset, escaped first) ----------
  function inline(text) {
    let h = esc(text);
    h = h.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/__(.+?)__/g, "<strong>$1</strong>");
    h = h.replace(/(^|[^*])\*([^*\s][^*]*?)\*/g, "$1<em>$2</em>").replace(/(^|[^_\w])_([^_\s][^_]*?)_(?!\w)/g, "$1<em>$2</em>");
    return h;
  }
  function renderProse(md, chapterTitle) {
    const lines = String(md || "").replace(/\r\n?/g, "\n").split("\n");
    const out = []; let para = []; let quote = [];
    const flush = () => {
      if (para.length) out.push("<p>" + inline(para.join(" ")) + "</p>"); para = [];
      if (quote.length) out.push("<blockquote><p>" + inline(quote.join(" ")) + "</p></blockquote>"); quote = [];
    };
    let skippedTitle = false;
    for (const line of lines) {
      const t = line.trim();
      if (!t) { flush(); continue; }
      const h = t.match(/^(#{1,6})\s+(.+)$/);
      if (h) {
        flush();
        if (!skippedTitle && h[1].length <= 2 && !out.length) { skippedTitle = true; continue; } // title shown in header
        out.push("<h3>" + inline(h[2]) + "</h3>"); continue;
      }
      if (/^(-{3,}|\*{3,}|_{3,}|\*\s\*\s\*)$/.test(t)) { flush(); out.push('<div class="scene-break" aria-hidden="true">✦ ✦ ✦</div>'); continue; }
      if (t.startsWith(">")) { if (para.length) { out.push("<p>" + inline(para.join(" ")) + "</p>"); para = []; } quote.push(t.replace(/^>\s?/, "")); continue; }
      para.push(t);
    }
    flush();
    return out.join("\n");
  }

  // ---------- pieces ----------
  function hue(str) { let h = 0; for (const c of str) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
  function cover(novel, size) {
    if (novel.coverUrl) return '<div class="cover ' + size + '"><img src="' + esc(novel.coverUrl) + '" alt="" loading="lazy"></div>';
    const h = hue(novel.title);
    const words = novel.title.split(/\s+/);
    return '<div class="cover ' + size + ' generated" style="--h:' + h + '"><span class="cover-kicker">' + (novel.type === "fanfiction" ? "Fan fiction" : "Original") + '</span><span class="cover-title">' + esc(words.join(" ")) + '</span><span class="cover-orn">❦</span></div>';
  }
  function progressFor(id) { return store.get("progress_" + id, null); }
  const chapterHref = (id, n) => "#/" + encodeURIComponent(id) + "/" + n;

  function stateMsg(title, body, retry) {
    view.innerHTML = '<section class="state"><h2>' + esc(title) + '</h2><p>' + esc(body) + '</p>' + (retry ? '<button class="btn" id="retry">Try again</button>' : '<a class="btn" href="#/">Back to stories</a>') + '</section>';
    const r = document.getElementById("retry"); if (r) r.onclick = () => { catalogPromise = null; route(); };
  }
  function loading() { view.innerHTML = '<div class="loading"><span></span><span></span><span></span></div>'; }

  // ---------- views ----------
  function renderHome(novels) {
    document.title = "The Library";
    if (!novels.length) return stateMsg("The shelves are being stocked", "No chapters have been released yet. Check back soon.");
    const latest = novels.flatMap((n) => n.chapters.map((c) => ({ ...c, novel: n })))
      .filter((c) => c.releasedAt).sort((a, b) => b.releasedAt.localeCompare(a.releasedAt)).slice(0, 6);
    const continuing = novels.map((n) => ({ n, p: progressFor(n.id) })).filter((x) => x.p && x.n.chapters.some((c) => c.number === x.p.number));
    view.innerHTML =
      '<section class="hero"><p class="eyebrow">Serial fiction</p><h1>Stories, released<br><em>chapter by chapter.</em></h1><p class="lede">' +
      novels.length + (novels.length === 1 ? " story" : " stories") + " · " + novels.reduce((s, n) => s + n.chapters.length, 0) + " chapters to read</p></section>" +
      (continuing.length ? '<section class="section"><h2 class="section-title">Continue reading</h2><div class="continue-row">' + continuing.map(({ n, p }) =>
        '<a class="continue" href="' + chapterHref(n.id, p.number) + '"><span class="continue-novel">' + esc(n.title) + '</span><span class="continue-ch">Chapter ' + p.number + ' →</span></a>').join("") + "</div></section>" : "") +
      '<section class="section"><h2 class="section-title">The shelf</h2><div class="shelf">' + novels.map((n) =>
        '<a class="book" href="#/' + encodeURIComponent(n.id) + '">' + cover(n, "md") + '<div class="book-meta"><h3>' + esc(n.title) + '</h3><p>' + esc(n.genre || (n.type === "fanfiction" ? "Fan fiction" : "Original")) + '</p><p class="small">' + n.chapters.length + " chapter" + (n.chapters.length === 1 ? "" : "s") + (n.latestAt ? " · updated " + ago(n.latestAt) : "") + "</p></div></a>").join("") + "</div></section>" +
      (latest.length ? '<section class="section"><h2 class="section-title">Latest releases</h2><ol class="latest">' + latest.map((c) =>
        '<li><a href="' + chapterHref(c.novel.id, c.number) + '"><span class="l-novel">' + esc(c.novel.title) + '</span><span class="l-ch">Chapter ' + c.number + (c.title && !/^chapter\s*\d+$/i.test(c.title) ? " · " + esc(c.title) : "") + '</span><span class="l-date">' + esc(ago(c.releasedAt)) + "</span></a></li>").join("") + "</ol></section>" : "");
  }

  function renderNovel(novel) {
    document.title = novel.title + " · The Library";
    const p = progressFor(novel.id);
    const first = novel.chapters[0];
    const resume = p && novel.chapters.find((c) => c.number === p.number);
    const order = store.get("order", "asc");
    const list = order === "asc" ? novel.chapters : [...novel.chapters].reverse();
    view.innerHTML =
      '<a class="back" href="#/">← All stories</a>' +
      '<section class="novel-head">' + cover(novel, "lg") + '<div class="novel-info"><p class="eyebrow">' + (novel.type === "fanfiction" ? "Fan fiction" : "Original") + (novel.genre ? " · " + esc(novel.genre) : "") + '</p><h1>' + esc(novel.title) + '</h1>' +
      (novel.synopsis ? '<p class="synopsis">' + esc(novel.synopsis) + "</p>" : "") +
      '<p class="stats">' + novel.chapters.length + " released chapter" + (novel.chapters.length === 1 ? "" : "s") + (novel.latestAt ? " · last update " + esc(fmtDate(novel.latestAt)) : "") + "</p>" +
      '<div class="actions"><a class="btn primary" href="' + chapterHref(novel.id, (resume || first).number) + '">' + (resume ? "Continue · Chapter " + resume.number : "Start reading") + "</a>" +
      (novel.webNovelUrl ? '<a class="btn" href="' + esc(novel.webNovelUrl) + '" target="_blank" rel="noopener noreferrer">On WebNovel ↗</a>' : "") + "</div></div></section>" +
      '<section class="section"><div class="toc-head"><h2 class="section-title">Chapters</h2><button class="link-btn" id="order">' + (order === "asc" ? "Newest first" : "Oldest first") + '</button></div><ol class="toc">' + list.map((c) =>
        '<li class="' + (p && p.number === c.number ? "current" : "") + '"><a href="' + chapterHref(novel.id, c.number) + '"><span class="toc-n">' + String(c.number).padStart(2, "0") + '</span><span class="toc-t">' + esc(c.title && !/^chapter\s*\d+$/i.test(c.title) ? c.title : "Chapter " + c.number) + '</span><span class="toc-d">' + esc(fmtDate(c.releasedAt)) + "</span></a></li>").join("") + "</ol></section>";
    document.getElementById("order").onclick = () => { store.set("order", order === "asc" ? "desc" : "asc"); renderNovel(novel); };
  }

  async function renderChapter(novel, number) {
    const idx = novel.chapters.findIndex((c) => c.number === number);
    if (idx < 0) return stateMsg("Not released yet", "This chapter isn't available. It may not have been released yet.");
    const ch = novel.chapters[idx];
    const prev = novel.chapters[idx - 1], next = novel.chapters[idx + 1];
    loading();
    let data;
    try { data = await getJson("/api/public?novel=" + encodeURIComponent(novel.id) + "&chapter=" + number); }
    catch (e) { return stateMsg("Couldn't open this chapter", e.message, true); }
    const heading = ch.title && !/^chapter\s*\d+$/i.test(ch.title) ? ch.title : "";
    document.title = "Chapter " + number + " · " + novel.title;
    const words = data.content.trim().split(/\s+/).length;
    const nav = (cls) => '<nav class="ch-nav ' + cls + '">' +
      (prev ? '<a class="btn" href="' + chapterHref(novel.id, prev.number) + '">← Chapter ' + prev.number + "</a>" : "<span></span>") +
      '<a class="btn ghost" href="#/' + encodeURIComponent(novel.id) + '">Contents</a>' +
      (next ? '<a class="btn primary" href="' + chapterHref(novel.id, next.number) + '">Chapter ' + next.number + " →</a>" : '<span class="caught-up">You\'re caught up</span>') + "</nav>";
    view.innerHTML =
      '<div class="progress-bar"><span id="pbar"></span></div>' +
      '<article class="chapter"><header class="ch-head"><a class="ch-novel" href="#/' + encodeURIComponent(novel.id) + '">' + esc(novel.title) + '</a><p class="ch-num">Chapter ' + number + "</p>" +
      (heading ? "<h1>" + esc(heading) + "</h1>" : "") + '<p class="ch-meta">' + words.toLocaleString() + " words · " + Math.max(1, Math.round(words / 230)) + " min read</p></header>" +
      '<div class="prose">' + renderProse(data.content, heading) + "</div>" + nav("bottom") + "</article>";
    store.set("progress_" + novel.id, { number, at: new Date().toISOString() });
    window.scrollTo(0, 0);
  }

  window.addEventListener("scroll", () => {
    const bar = document.getElementById("pbar"); if (!bar) return;
    const h = document.documentElement.scrollHeight - innerHeight;
    bar.style.width = (h > 0 ? Math.min(100, (scrollY / h) * 100) : 0) + "%";
  }, { passive: true });

  document.addEventListener("keydown", (e) => {
    if (e.target.closest("input, textarea") || e.metaKey || e.ctrlKey || e.altKey) return;
    const sel = e.key === "ArrowLeft" ? ".ch-nav .btn:first-child" : e.key === "ArrowRight" ? ".ch-nav .btn.primary" : null;
    const link = sel && document.querySelector(sel);
    if (link && link.getAttribute("href")) location.hash = link.getAttribute("href");
  });

  // ---------- router ----------
  async function route() {
    const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
    if (!catalog) loading();
    let novels;
    try { novels = await loadCatalog(); }
    catch (e) { return stateMsg("The library is closed for a moment", e.message, true); }
    if (!parts.length) { renderHome(novels); window.scrollTo(0, 0); return; }
    const novel = novels.find((n) => n.id === parts[0]);
    if (!novel) return stateMsg("Story not found", "This story isn't on the shelf.");
    if (parts.length === 1) { renderNovel(novel); window.scrollTo(0, 0); return; }
    renderChapter(novel, Number(parts[1]));
  }
  window.addEventListener("hashchange", route);
  route();
})();
