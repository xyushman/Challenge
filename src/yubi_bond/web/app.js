/* ==========================================================================
   Yubi Bond Engine — Console Controller
   Token-aware SVG charts, View Transitions, Confirmation Snippets, Escaped DOM.
   ========================================================================== */

(() => {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const VIEWS = ["overview", "console", "portfolio", "scenarios", "curve", "elasticity", "docs"];
  const VIEW_TITLES = {
    overview: "Overview",
    console: "Console",
    portfolio: "Portfolio",
    scenarios: "Scenarios",
    curve: "Curve Lab",
    elasticity: "Elasticity",
    docs: "API Reference",
  };

  const nf0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

  const DEFAULT_BOND = {
    isin: "INE0YUBI001A",
    name: "Yubi 2034 7.18%",
    issuer: "Yubi Capital",
    rating: "AAA",
    currency: "INR",
    face: 100,
    issue_date: "2024-05-15",
    maturity_date: "2034-05-15",
    coupon_rate: 0.0718,
    frequency: 2,
    day_count: "ACT/ACT ICMA",
    business_day_convention: "modified_following",
    calendar: "IN",
    settlement_lag: 1,
    eom: false,
  };

  const state = {
    theme: "dark",
    contrast: "standard",
    meta: null,
    health: null,
    curve: [],
    benchmarkCurve: [],
    resolvedZeroCurve: [],
    curveKind: "zero",
    curveDirty: false,
    sampleBonds: [],
    customBonds: null,
    sampleAsOf: "2026-12-05",
    portfolioBook: null,
    portfolioFilter: "",
    portfolioSort: { key: "market_value", dir: "desc" },
    shocksBp: [-100, -50, -25, 0, 25, 50, 100],
    lastScenarios: null,
    lastDemand: null,
    bond: null,
    result: null,
    source: "curve",
    demandModel: "linear",
    view: "overview",
    loading: { price: false, portfolio: false, scenarios: false, demand: false },
    loaded: { portfolio: false, scenarios: false, elasticity: false },
    abort: { price: null, portfolio: null, scenarios: null, curve: null, demand: null },
    cmdIndex: 0,
    cmdMatches: [],
    activeCurl: "",
    docTab: "response",
    docRequestText: "",
    docResponseText: "",
    confirmResolver: null,
    landingPreviewBond: null,
    landingCli: "docker",
  };

  const CLI_SNIPPETS = {
    docker: "docker compose up --build\n# Open http://localhost:8000",
    cli: "pip install -e .\nyubi-bond serve --port 8000",
    curl: 'curl -s -X POST http://localhost:8000/api/price \\\n  -H "Content-Type: application/json" \\\n  -d \'{"bond":{"isin":"IN9160A01022","face":100,"issue_date":"2024-06-15","maturity_date":"2031-06-15","coupon_rate":0.068,"frequency":2,"day_count":"ACT/ACT"},"settlement":"2026-12-05","spread":0}\'',
  };

  /* --------------------------------------------------------------------- */
  /* Theme & Design Tokens                                                 */
  /* --------------------------------------------------------------------- */
  function readTokens() {
    const cs = getComputedStyle(document.documentElement);
    const get = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
    return {
      accent: get("--accent-primary", "#2dd4bf"),
      pos: get("--signal-pos", "#5eead4"),
      neg: get("--signal-neg", "#fb7185"),
      inkMuted: get("--ink-muted", "#727b89"),
      grid: get("--chart-grid", "rgba(255,255,255,0.07)"),
      zero: get("--chart-zero", "rgba(255,255,255,0.22)"),
      baseline: get("--chart-baseline", "#727b89"),
      markerBg: get("--chart-marker-bg", "#0a0d12"),
      panel: get("--surface-panel", "#141923"),
    };
  }

  function initAppearance() {
    try {
      const savedTheme = localStorage.getItem("yubi_theme");
      const savedContrast = localStorage.getItem("yubi_contrast");
      if (savedTheme === "light" || savedTheme === "dark") {
        state.theme = savedTheme;
      } else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) {
        state.theme = "light";
      }
      if (savedContrast === "high" || savedContrast === "standard") {
        state.contrast = savedContrast;
      }
    } catch {
      // ignore storage errors
    }
    applyAppearance({ redraw: false });
  }

  function applyAppearance({ redraw = true } = {}) {
    const root = document.documentElement;
    root.setAttribute("data-theme", state.theme);
    root.setAttribute("data-contrast", state.contrast);
    setText("#theme-toggle-label", state.theme === "dark" ? "Light" : "Dark");
    setText("#land-theme-label", state.theme === "dark" ? "Light" : "Dark");
    setText("#mobile-theme-toggle", `Switch to ${state.theme === "dark" ? "Light" : "Dark"} mode`);
    const cBtn = $("#btn-contrast-toggle");
    if (cBtn) cBtn.setAttribute("aria-pressed", state.contrast === "high" ? "true" : "false");
    setText("#contrast-toggle-label", state.contrast === "high" ? "High" : "Contrast");

    try {
      localStorage.setItem("yubi_theme", state.theme);
      localStorage.setItem("yubi_contrast", state.contrast);
    } catch {
      // ignore storage errors
    }

    if (redraw) redrawVisibleCharts();
  }

  function toggleTheme() {
    state.theme = state.theme === "dark" ? "light" : "dark";
    applyAppearance();
    announceToast(`Switched to ${state.theme === "light" ? "Archival Broadsheet (Light)" : "Nocturne Ledger (Dark)"} theme.`, "success");
  }

  function toggleContrast() {
    state.contrast = state.contrast === "standard" ? "high" : "standard";
    applyAppearance();
    announceToast(`High-contrast mode ${state.contrast === "high" ? "enabled" : "disabled"}.`, "success");
  }

  function redrawVisibleCharts() {
    if (state.resolvedZeroCurve.length >= 2) {
      drawCurve($("#chart-overview"), state.resolvedZeroCurve, { height: 220, id: "overview" });
      drawCurve($("#chart-curve"), state.resolvedZeroCurve, { height: 260, id: "console-curve" });
      if (state.view === "curve") {
        drawCurve($("#chart-curve-big"), state.resolvedZeroCurve, {
          height: 340,
          width: 720,
          id: "lab",
          baseline: state.benchmarkCurve,
        });
      }
    }
    if (state.result) renderSensitivity(state.result);
    if (state.lastScenarios) drawScenarioBars($("#chart-scenarios"), state.lastScenarios.columns || []);
    if (state.lastDemand) renderDemand(state.lastDemand);
  }

  /* --------------------------------------------------------------------- */
  /* Utilities                                                             */
  /* --------------------------------------------------------------------- */
  function latex(math, display = false) {
    if (window.katex && typeof window.katex.renderToString === "function") {
      return window.katex.renderToString(math, { throwOnError: false, displayMode: display, strict: "ignore" });
    }
    return escapeHtml(math);
  }

  function renderLatex(root = document) {
    if (!window.katex || typeof window.katex.render !== "function") return;
    root.querySelectorAll("[data-latex]").forEach((el) => {
      if (el.dataset.latexRendered === "1") return;
      const math = el.getAttribute("data-latex") || "";
      window.katex.render(math, el, { throwOnError: false, displayMode: el.hasAttribute("data-latex-display"), strict: "ignore" });
      el.dataset.latexRendered = "1";
    });
  }

  function escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function fmt(value, digits = 2) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
    return Number(value).toLocaleString("en-US", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  }

  function pct(value, digits = 3) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
    return `${(Number(value) * 100).toFixed(digits)}%`;
  }

  function money(value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
    return nf0.format(Number(value));
  }

  function todayISO() {
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  function setText(sel, value) {
    const el = typeof sel === "string" ? $(sel) : sel;
    if (el) el.textContent = value;
  }

  function announceToast(message, type = "error") {
    const el = $("#toast");
    if (!el) return;
    el.textContent = message;
    el.className = `toast show ${type}`;
    clearTimeout(announceToast.timer);
    announceToast.timer = setTimeout(() => el.classList.remove("show"), 4000);
  }

  function downloadBlob(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  /* --------------------------------------------------------------------- */
  /* Animated Overlay Lifecycle                                            */
  /* --------------------------------------------------------------------- */
  function openOverlay(el) {
    if (!el) return;
    clearTimeout(el._closeTimer);
    el.classList.remove("hidden");
    el.setAttribute("aria-hidden", "false");
    requestAnimationFrame(() => el.setAttribute("data-open", "true"));
  }

  function closeOverlay(el) {
    if (!el || el.classList.contains("hidden")) return;
    el.setAttribute("data-open", "false");
    el.setAttribute("aria-hidden", "true");
    clearTimeout(el._closeTimer);
    el._closeTimer = setTimeout(() => {
      if (el.getAttribute("data-open") === "false") el.classList.add("hidden");
    }, 180);
  }

  /* --------------------------------------------------------------------- */
  /* Confirmation Snippet Dialog                                           */
  /* --------------------------------------------------------------------- */
  function confirmAction({ title, summary, params, actionLabel }) {
    return new Promise((resolve) => {
      state.confirmResolver = resolve;
      setText("#confirm-title", title);
      setText("#confirm-summary", summary);
      setText("#confirm-action", actionLabel);
      $("#confirm-params").innerHTML = (params || [])
        .map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`)
        .join("");

      openOverlay($("#confirm-modal"));
      $("#confirm-action").focus();
    });
  }

  function closeConfirm(accepted) {
    const modal = $("#confirm-modal");
    if (modal.classList.contains("hidden")) return;
    closeOverlay(modal);
    if (state.confirmResolver) {
      const done = state.confirmResolver;
      state.confirmResolver = null;
      done(Boolean(accepted));
    }
  }

  /* --------------------------------------------------------------------- */
  /* API Transport                                                         */
  /* --------------------------------------------------------------------- */
  async function api(path, options = {}, abortKey = null) {
    if (abortKey && state.abort[abortKey]) {
      state.abort[abortKey].abort();
    }
    const controller = new AbortController();
    if (abortKey) state.abort[abortKey] = controller;

    const opts = { ...options, signal: controller.signal };
    opts.headers = { "Content-Type": "application/json", ...(options.headers || {}) };

    let res;
    try {
      res = await fetch(path, opts);
    } catch (err) {
      if (err.name === "AbortError") throw err;
      throw new Error("Unable to reach the pricing engine. Check that the server is running.");
    } finally {
      if (abortKey && state.abort[abortKey] === controller) state.abort[abortKey] = null;
    }

    const text = await res.text();
    let payload = null;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      payload = null;
    }

    if (!res.ok) {
      const error = payload?.error;
      const detail = Array.isArray(error?.detail) ? error.detail[0]?.msg : null;
      const message = error?.message || detail || `Request failed (${res.status})`;
      const err = new Error(message);
      err.code = error?.code || "HTTP_ERROR";
      err.status = res.status;
      throw err;
    }
    return payload;
  }

  /* --------------------------------------------------------------------- */
  /* Routing with View Transitions                                         */
  /* --------------------------------------------------------------------- */
  function viewFromHash() {
    const raw = (location.hash || "#overview").replace(/^#/, "").trim().toLowerCase();
    return VIEWS.includes(raw) ? raw : "overview";
  }

  function applyViewDOM(view, push) {
    state.view = view;
    $$(".nav-item").forEach((btn) => {
      const active = btn.dataset.view === view;
      btn.classList.toggle("is-active", active);
      if (active) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });
    $$(".view").forEach((section) => section.classList.toggle("hidden", section.id !== `view-${view}`));
    const shell = $("#app-shell");
    if (shell) shell.setAttribute("data-mode", view === "overview" ? "landing" : "workspace");
    setText("#view-title", VIEW_TITLES[view] || view);
    updateRunLabel();

    if (push) {
      const next = `#${view}`;
      if (location.hash !== next) history.pushState({ view }, "", next);
    }
    closeMobileNav();
    refreshView();

    const main = $("#main-content");
    if (main) main.focus({ preventScroll: true });
  }

  function navigate(view, { push = true } = {}) {
    if (!VIEWS.includes(view)) view = "overview";
    const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (document.startViewTransition && !reduced && state.meta && state.view !== view) {
      const vt = document.startViewTransition(() => applyViewDOM(view, push));
      vt.ready.catch(() => {});
      vt.finished.catch(() => {});
    } else {
      applyViewDOM(view, push);
    }
  }

  function refreshView() {
    if (state.view === "portfolio" && !state.loaded.portfolio) loadPortfolio();
    if (state.view === "scenarios" && !state.loaded.scenarios) loadScenarios();
    if (state.view === "curve") renderCurveEditor();
    if (state.view === "elasticity" && !state.loaded.elasticity) evaluateDemand({ silent: true });
  }

  function updateRunLabel() {
    const label =
      state.view === "overview" ? "Open console"
      : state.view === "portfolio" ? "Refresh book"
      : state.view === "scenarios" ? "Re-run shocks"
      : state.view === "curve" ? "Apply curve"
      : state.view === "elasticity" ? "Evaluate demand"
      : state.view === "docs" ? "Open console"
      : "Price instrument";
    setText("#btn-run-label", label);
  }

  /* --------------------------------------------------------------------- */
  /* Mobile Navigation & Modals                                            */
  /* --------------------------------------------------------------------- */
  function buildMobileNav() {
    const container = $("#mobile-nav-links");
    container.innerHTML = "";
    $$(".sidebar .nav-item").forEach((btn) => {
      const clone = btn.cloneNode(true);
      clone.classList.remove("is-active");
      clone.addEventListener("click", () => navigate(clone.dataset.view));
      container.appendChild(clone);
    });
  }

  function openMobileNav() {
    const nav = $("#mobile-nav");
    openOverlay(nav);
    $("#mobile-nav-btn").setAttribute("aria-expanded", "true");
    $("#mobile-nav-close").focus();
  }

  function closeMobileNav() {
    const nav = $("#mobile-nav");
    if (!nav || nav.classList.contains("hidden")) return;
    closeOverlay(nav);
    $("#mobile-nav-btn").setAttribute("aria-expanded", "false");
  }

  function openCsvModal() {
    $("#csv-error").classList.add("hidden");
    openOverlay($("#csv-modal"));
    $("#csv-textarea").focus();
  }

  function closeCsvModal() {
    closeOverlay($("#csv-modal"));
  }

  /* --------------------------------------------------------------------- */
  /* Command Palette (⌘K)                                                  */
  /* --------------------------------------------------------------------- */
  function commandEntries() {
    const items = VIEWS.map((v) => ({
      title: `Go to ${VIEW_TITLES[v]}`,
      kind: "View",
      action: () => navigate(v),
    }));
    items.push(
      { title: "Price current instrument", kind: "Action", action: () => { navigate("console"); priceInstrument(); } },
      { title: `Switch to ${state.theme === "dark" ? "Light (Broadsheet)" : "Dark (Ledger)"} theme`, kind: "Appearance", action: () => toggleTheme() },
      { title: `${state.contrast === "high" ? "Disable" : "Enable"} high-contrast mode`, kind: "Appearance", action: () => toggleContrast() },
      { title: "Reset benchmark curve", kind: "Action", action: () => resetCurve() },
      { title: "Upload custom CSV book", kind: "Action", action: () => { navigate("portfolio"); openCsvModal(); } },
      { title: "Export console valuation JSON", kind: "Action", action: () => exportBondJson() },
    );
    state.sampleBonds.forEach((b) => {
      items.push({
        title: `${b.name || b.isin} (${b.isin})`,
        kind: `${fmt(Number(b.coupon_rate) * 100, 2)}% ${b.day_count}`,
        action: () => loadBondIntoConsole(b),
      });
    });
    return items;
  }

  function openCmdModal() {
    const modal = $("#cmd-modal");
    openOverlay(modal);
    const input = $("#cmd-input");
    input.value = "";
    state.cmdIndex = 0;
    renderCmdResults("");
    input.focus();
  }

  function closeCmdModal() {
    closeOverlay($("#cmd-modal"));
  }

  function renderCmdResults(query) {
    const q = query.trim().toLowerCase();
    const matches = commandEntries()
      .filter((item) => !q || item.title.toLowerCase().includes(q) || item.kind.toLowerCase().includes(q))
      .slice(0, 12);
    state.cmdMatches = matches;
    if (state.cmdIndex >= matches.length) state.cmdIndex = 0;

    const container = $("#cmd-results");
    if (!matches.length) {
      container.innerHTML = `<div class="table-empty" style="padding:20px">No matching commands or instruments.</div>`;
      return;
    }
    container.innerHTML = matches
      .map(
        (item, idx) => `<button type="button" class="cmd-item ${idx === state.cmdIndex ? "is-selected" : ""}" data-cmd-idx="${idx}" role="option" aria-selected="${idx === state.cmdIndex}">
          <span>${escapeHtml(item.title)}</span>
          <span class="cmd-item-kind">${escapeHtml(item.kind)}</span>
        </button>`
      )
      .join("");
    const activeEl = container.querySelector(".cmd-item.is-selected");
    if (activeEl) activeEl.scrollIntoView({ block: "nearest" });
  }

  /* --------------------------------------------------------------------- */
  /* Boot                                                                  */
  /* --------------------------------------------------------------------- */
  async function boot() {
    initAppearance();
    setDefaultDates();
    buildMobileNav();
    bindEvents();
    initScrollChoreography();
    navigate(viewFromHash(), { push: false });
    renderKpiSkeletons();

    try {
      const [meta, health, demoInst, demoBook] = await Promise.all([
        api("/api/meta"),
        api("/api/health"),
        api("/api/demo/instruments").catch(() => null),
        api(`/api/demo?as_of=${encodeURIComponent(state.sampleAsOf)}`).catch(() => null),
      ]);
      state.meta = meta;
      state.health = health;
      state.curve = meta.curve.points.map((p) => ({ tenor: Number(p.tenor), rate: Number(p.rate) }));
      state.benchmarkCurve = state.curve.map((p) => ({ ...p }));
      state.resolvedZeroCurve = state.curve.map((p) => ({ ...p }));

      if (demoInst && Array.isArray(demoInst.bonds)) {
        state.sampleBonds = demoInst.bonds;
        state.sampleAsOf = demoInst.as_of || "2026-12-05";
      }

      hydrateControls(meta);
      hydratePresets();
      renderOverviewPresets();
      renderLandingPreviewTabs();
      renderLandingBook(demoBook);
      renderDocs(meta);
      updateSystemStatus(health, true);

      setText("#proof-conventions", String(meta.day_counts.length));
      setText("#proof-calendars", String(meta.calendars.length));
      animateNumber("#proof-conventions", meta.day_counts.length, (v) => String(Math.round(v)));
      animateNumber("#proof-calendars", meta.calendars.length, (v) => String(Math.round(v)));
      setText("#curve-tag", `${state.curve.length} pillars`);
      setText("#snap-curve-count", `${state.curve.length} pillars`);

      fillForm(DEFAULT_BOND);
      await syncSettlement({ silent: true });
      drawCurve($("#chart-overview"), state.resolvedZeroCurve, { height: 220, id: "overview" });
      drawCurve($("#chart-curve"), state.resolvedZeroCurve, { height: 260, id: "console-curve" });
      await priceInstrument({ silent: true });
    } catch (err) {
      if (err.name === "AbortError") return;
      updateSystemStatus(null, false, err.message);
      announceToast(err.message, "error");
      renderKpiError();
    }
  }

  function setDefaultDates() {
    const today = todayISO();
    $("#f-trade-date").value = today;
    $("#f-settlement").value = today;
  }

  function hydrateControls(meta) {
    $("#f-daycount").innerHTML = meta.day_counts
      .map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`)
      .join("");
    $("#f-calendar").innerHTML = meta.calendars
      .map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`)
      .join("");
    $("#f-bdc").innerHTML = meta.business_day_conventions
      .map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c.replaceAll("_", " "))}</option>`)
      .join("");
  }

  function hydratePresets() {
    const select = $("#preset-select");
    if (!select) return;
    const opts = [`<option value="">Load sample bond…</option>`];
    state.sampleBonds.forEach((b, idx) => {
      const coupon = `${(Number(b.coupon_rate) * 100).toFixed(2)}%`;
      opts.push(`<option value="${idx}">${escapeHtml(b.name || b.isin)} · ${escapeHtml(coupon)} (${escapeHtml(b.day_count)})</option>`);
    });
    select.innerHTML = opts.join("");
  }

  function renderOverviewPresets() {
    const host = $("#overview-presets");
    if (!host) return;
    const picks = [0, 4, 9, 10].map((i) => state.sampleBonds[i]).filter(Boolean);
    if (!picks.length) {
      host.innerHTML = `<div class="table-empty" style="grid-column:1/-1">Sample book unavailable.</div>`;
      return;
    }
    host.innerHTML = picks
      .map((b) => {
        const coupon = Number(b.coupon_rate) === 0 ? "Zero coupon" : `${(Number(b.coupon_rate) * 100).toFixed(2)}%`;
        return `<button type="button" class="preset-card" data-isin="${escapeHtml(b.isin)}">
          <div class="preset-card-top">
            <span class="preset-card-title">${escapeHtml(b.name || b.isin)}</span>
            <span class="badge badge-neutral">${escapeHtml(b.rating || b.currency)}</span>
          </div>
          <span class="preset-card-meta">${escapeHtml(coupon)} · ${escapeHtml(b.day_count)} · Mat ${escapeHtml(b.maturity_date)}</span>
        </button>`;
      })
      .join("");
  }

  function renderLandingPreviewTabs() {
    const host = $("#land-preview-tabs");
    if (!host) return;
    const picks = [0, 10, 4].map((i) => state.sampleBonds[i]).filter(Boolean);
    const list = picks.length ? picks : [DEFAULT_BOND];
    state.landingPreviewBond = list[0];
    host.innerHTML = list
      .map((b, idx) => {
        const active = idx === 0;
        return `<button type="button" class="preview-tab${active ? " is-active" : ""}" role="tab" aria-selected="${active ? "true" : "false"}" data-isin="${escapeHtml(b.isin)}">${escapeHtml(b.name || b.isin)}</button>`;
      })
      .join("");
  }

  async function previewLandingBond(bond) {
    if (!bond || !state.curve.length) return;
    state.landingPreviewBond = bond;
    $$("#land-preview-tabs .preview-tab").forEach((btn) => {
      const active = btn.dataset.isin === bond.isin;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    try {
      const r = await api("/api/price", {
        method: "POST",
        body: JSON.stringify({
          bond,
          settlement: state.sampleAsOf,
          curve: activeCurvePayload(),
          spread: 0,
        }),
      });
      renderSnap(bond, r);
    } catch (err) {
      if (err.name !== "AbortError") announceToast(err.message, "error");
    }
  }

  function renderLandingBook(book) {
    if (!book || !Array.isArray(book.rows)) return;
    setText("#land-book-badge", `${book.rows.length} instruments · ${book.settlement || state.sampleAsOf}`);
    setText("#land-book-mv", money(book.market_value));
    setText("#land-book-ytm", pct(book.weighted_ytm, 2));
    animateNumber("#land-book-mv", Number(book.market_value), (v) => money(v));
    animateNumber("#land-book-ytm", Number(book.weighted_ytm), (v) => pct(v, 2));
    animateNumber("#land-book-dv01", Number(book.total_dv01), (v) => fmt(v, 2));
  }

  function renderSnap(bond, r) {
    const label = bond?.name || r.isin;
    const cleanStr = fmt(r.clean_price, 4);
    const ytmStr = pct(r.yield, 3);
    const dv01Str = fmt(r.dv01, 4);
    setText("#snap-instrument", label);
    setText("#snap-price", cleanStr);
    setText("#snap-yield", ytmStr);
    setText("#snap-duration", fmt(r.mod_duration, 3));
    setText("#snap-dv01", dv01Str);
    setText("#trace-kv-inst", label);
    setText("#trace-kv-clean", cleanStr);
    setText("#trace-kv-ytm", ytmStr);
    setText("#trace-kv-dv01", dv01Str);
  }

  function updateSystemStatus(health, ok, message) {
    const dot = $("#status-dot");
    const title = $("#system-title");
    const sub = $("#system-sub");
    const metaEl = $("#system-meta");
    const landDot = $("#land-status-dot");
    const landText = $("#land-status-text");
    dot.classList.remove("ok", "error");
    if (landDot) landDot.classList.remove("ok", "error");
    if (ok && health) {
      dot.classList.add("ok");
      title.textContent = "Engine online";
      sub.textContent = "Deterministic core ready";
      metaEl.textContent = `v${health.version} · ${nf0.format(health.priced || 0)} priced`;
      if (landDot) landDot.classList.add("ok");
      if (landText) landText.textContent = `Engine online · v${health.version}`;
      setText("#land-footer-version", `v${health.version}`);
    } else {
      dot.classList.add("error");
      title.textContent = "Engine unavailable";
      sub.textContent = message || "Unable to connect";
      metaEl.textContent = "Check API server";
      if (landDot) landDot.classList.add("error");
      if (landText) landText.textContent = "Engine unavailable";
    }
  }

  /* --------------------------------------------------------------------- */
  /* Events                                                                */
  /* --------------------------------------------------------------------- */
  function bindEvents() {
    $("#nav").addEventListener("click", (e) => {
      const btn = e.target.closest(".nav-item");
      if (btn) navigate(btn.dataset.view);
    });

    $("#btn-theme-toggle").addEventListener("click", toggleTheme);
    $("#mobile-theme-toggle").addEventListener("click", toggleTheme);
    $("#btn-contrast-toggle").addEventListener("click", toggleContrast);
    $("#land-theme-toggle")?.addEventListener("click", toggleTheme);
    $("#land-cmd-btn")?.addEventListener("click", openCmdModal);

    $$("[data-scroll]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.preventDefault();
        document.getElementById(el.dataset.scroll)?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });

    $("#land-preview-tabs")?.addEventListener("click", (e) => {
      const btn = e.target.closest(".preview-tab[data-isin]");
      if (!btn) return;
      const found = state.sampleBonds.find((b) => b.isin === btn.dataset.isin) || DEFAULT_BOND;
      previewLandingBond(found);
    });

    $("#btn-open-snap-console")?.addEventListener("click", () => {
      loadBondIntoConsole(state.landingPreviewBond || state.sampleBonds[0] || DEFAULT_BOND);
    });

    $("#land-cli-seg")?.addEventListener("click", (e) => {
      const btn = e.target.closest(".seg[data-cli]");
      if (!btn) return;
      const mode = btn.dataset.cli;
      if (!CLI_SNIPPETS[mode]) return;
      state.landingCli = mode;
      $$("#land-cli-seg .seg").forEach((s) => {
        const active = s === btn;
        s.classList.toggle("is-active", active);
        s.setAttribute("aria-pressed", active ? "true" : "false");
      });
      setText("#land-cli-code", CLI_SNIPPETS[mode]);
    });

    $("#btn-copy-cli")?.addEventListener("click", () => {
      copyWithFeedback("#btn-copy-cli", $("#land-cli-code")?.textContent || CLI_SNIPPETS[state.landingCli], "Copy command");
    });

    $("#confirm-cancel").addEventListener("click", () => closeConfirm(false));
    $("#confirm-close").addEventListener("click", () => closeConfirm(false));
    $("#confirm-action").addEventListener("click", () => closeConfirm(true));
    $("#confirm-modal").addEventListener("click", (e) => {
      if (e.target === $("#confirm-modal")) closeConfirm(false);
    });

    document.addEventListener("click", (e) => {
      const navItem = e.target.closest("[data-view]");
      if (navItem && navItem.closest(".sidebar, .brand")) {
        e.preventDefault();
        navigate(navItem.dataset.view);
        return;
      }
      const goto = e.target.closest("[data-goto]");
      if (goto) {
        navigate(goto.dataset.goto);
        return;
      }
      const presetCard = e.target.closest(".preset-card[data-isin]");
      if (presetCard) {
        const found = state.sampleBonds.find((b) => b.isin === presetCard.dataset.isin);
        if (found) loadBondIntoConsole(found);
      }
    });

    $("#mobile-nav-btn").addEventListener("click", openMobileNav);
    $("#mobile-nav-close").addEventListener("click", closeMobileNav);
    $("#mobile-nav-backdrop").addEventListener("click", closeMobileNav);

    $("#cmd-trigger").addEventListener("click", openCmdModal);
    $("#cmd-modal").addEventListener("click", (e) => {
      if (e.target === $("#cmd-modal")) closeCmdModal();
    });
    $("#cmd-input").addEventListener("input", (e) => renderCmdResults(e.target.value));
    $("#cmd-input").addEventListener("keydown", (e) => {
      const matches = state.cmdMatches || [];
      if (e.key === "ArrowDown" && matches.length) {
        e.preventDefault();
        state.cmdIndex = (state.cmdIndex + 1) % matches.length;
        renderCmdResults(e.target.value);
      } else if (e.key === "ArrowUp" && matches.length) {
        e.preventDefault();
        state.cmdIndex = (state.cmdIndex - 1 + matches.length) % matches.length;
        renderCmdResults(e.target.value);
      } else if (e.key === "Enter" && matches[state.cmdIndex]) {
        e.preventDefault();
        closeCmdModal();
        matches[state.cmdIndex].action();
      }
    });
    $("#cmd-results").addEventListener("click", (e) => {
      const item = e.target.closest(".cmd-item[data-cmd-idx]");
      if (!item) return;
      const idx = Number(item.dataset.cmdIdx);
      const entry = (state.cmdMatches || [])[idx];
      if (entry) {
        closeCmdModal();
        entry.action();
      }
    });

    document.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if ($("#cmd-modal").classList.contains("hidden")) openCmdModal();
        else closeCmdModal();
      } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && state.view === "console") {
        e.preventDefault();
        priceInstrument();
      } else if (e.key === "Escape") {
        closeMobileNav();
        closeCmdModal();
        closeCsvModal();
        closeConfirm(false);
      }
    });

    window.addEventListener("hashchange", () => navigate(viewFromHash(), { push: false }));
    window.addEventListener("popstate", () => navigate(viewFromHash(), { push: false }));

    $("#source-seg").addEventListener("click", (e) => {
      const btn = e.target.closest(".seg");
      if (!btn) return;
      state.source = btn.dataset.source;
      $$("#source-seg .seg").forEach((s) => {
        const active = s === btn;
        s.classList.toggle("is-active", active);
        s.setAttribute("aria-pressed", active ? "true" : "false");
      });
      $("#wrap-spread").classList.toggle("hidden", state.source !== "curve");
      $("#wrap-yield").classList.toggle("hidden", state.source !== "yield");
      $("#wrap-price").classList.toggle("hidden", state.source !== "price");
      if (state.meta) priceInstrument({ silent: true });
    });

    $("#bond-form").addEventListener("submit", (e) => {
      e.preventDefault();
      priceInstrument();
    });

    $("#preset-select").addEventListener("change", (e) => {
      if (e.target.value === "") return;
      const bond = state.sampleBonds[Number(e.target.value)];
      if (bond) loadBondIntoConsole(bond);
    });

    $("#btn-run").addEventListener("click", () => {
      if (state.view === "overview" || state.view === "docs") navigate("console");
      else if (state.view === "console") priceInstrument();
      else if (state.view === "portfolio") loadPortfolio(true);
      else if (state.view === "scenarios") loadScenarios(true);
      else if (state.view === "curve") applyCurve();
      else if (state.view === "elasticity") evaluateDemand();
    });

    $("#btn-copy-isin").addEventListener("click", () => copyWithFeedback("#btn-copy-isin", readBond().isin, "Copy ISIN"));
    $("#btn-export-bond-json").addEventListener("click", exportBondJson);
    $("#btn-export-cf").addEventListener("click", exportCashflowsCsv);
    $("#btn-send-elasticity").addEventListener("click", () => {
      if (state.result) {
        $("#el-ref-price").value = Number(state.result.clean_price).toFixed(2);
        $("#el-quote-price").value = Number(state.result.clean_price).toFixed(2);
      }
      navigate("elasticity");
      evaluateDemand({ silent: true });
    });

    // Portfolio events
    $("#btn-refresh-portfolio").addEventListener("click", () => loadPortfolio(true));
    $("#btn-export-portfolio").addEventListener("click", exportPortfolioCsv);
    $("#btn-open-csv-modal").addEventListener("click", openCsvModal);
    $("#csv-modal-close").addEventListener("click", closeCsvModal);
    $("#csv-modal").addEventListener("click", (e) => {
      if (e.target === $("#csv-modal")) closeCsvModal();
    });
    $("#csv-file-input").addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      $("#csv-textarea").value = await file.text();
    });
    $("#csv-load-template").addEventListener("click", () => {
      $("#csv-textarea").value = [
        "isin,name,issuer,rating,currency,face,issue_date,maturity_date,coupon_rate,frequency,day_count,business_day_convention,calendar,settlement_lag,eom",
        "INE0DEMO0001,Demo Sovereign 2034,Treasury,AAA,INR,100,2024-05-15,2034-05-15,0.0718,2,ACT/ACT ICMA,modified_following,IN,1,false",
        "INE0DEMO0002,Demo Zero 2029,Treasury,AAA,INR,100,2024-09-01,2029-09-01,0.0000,2,ACT/365F,following,IN,1,false",
      ].join("\n");
    });
    $("#csv-submit").addEventListener("click", importCustomCsv);
    $("#btn-reset-book").addEventListener("click", async () => {
      const ok = await confirmAction({
        title: "Restore shipped sample book",
        summary: "Discard the uploaded custom CSV book and revert Portfolio and Scenarios to the 12 shipped instruments.",
        params: [
          ["Current book", `${state.customBonds?.length || 0} custom instruments`],
          ["Target book", `${state.sampleBonds.length} shipped instruments`],
        ],
        actionLabel: "Restore sample book",
      });
      if (!ok) return;
      state.customBonds = null;
      $("#btn-reset-book").classList.add("hidden");
      state.loaded.portfolio = false;
      state.loaded.scenarios = false;
      loadPortfolio(true);
      announceToast("Restored shipped sample book.", "success");
    });

    $("#pf-search").addEventListener("input", (e) => {
      state.portfolioFilter = e.target.value.trim().toLowerCase();
      if (state.portfolioBook) renderPortfolioTable();
    });

    $$("th.sortable").forEach((th) => {
      const toggleSort = () => {
        const key = th.dataset.sort;
        if (state.portfolioSort.key === key) {
          state.portfolioSort.dir = state.portfolioSort.dir === "desc" ? "asc" : "desc";
        } else {
          state.portfolioSort = { key, dir: "desc" };
        }
        $$("th.sortable").forEach((el) => {
          const active = el === th;
          el.classList.toggle("is-sorted", active);
          if (active) el.dataset.dir = state.portfolioSort.dir;
          else el.removeAttribute("data-dir");
        });
        if (state.portfolioBook) renderPortfolioTable();
      };
      th.addEventListener("click", toggleSort);
      th.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          toggleSort();
        }
      });
    });

    $("#pf-body").addEventListener("click", (e) => {
      const row = e.target.closest("tr[data-isin]");
      if (!row) return;
      const found = activeBondsPool().find((b) => b.isin === row.dataset.isin);
      if (found) loadBondIntoConsole(found);
    });
    $("#pf-body").addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const row = e.target.closest("tr[data-isin]");
      if (!row) return;
      e.preventDefault();
      const found = activeBondsPool().find((b) => b.isin === row.dataset.isin);
      if (found) loadBondIntoConsole(found);
    });

    // Scenarios events
    $("#btn-refresh-scenarios").addEventListener("click", () => loadScenarios(true));
    $("#shock-presets").addEventListener("click", (e) => {
      const btn = e.target.closest(".seg[data-shocks]");
      if (!btn) return;
      $$("#shock-presets .seg").forEach((s) => s.classList.toggle("is-active", s === btn));
      const shocks = btn.dataset.shocks.split(",").map(Number);
      state.shocksBp = shocks;
      $("#sc-custom-input").value = shocks.join(", ");
      loadScenarios(true);
    });
    $("#btn-run-custom-shocks").addEventListener("click", () => {
      const parsed = $("#sc-custom-input").value
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n));
      if (!parsed.length || parsed.length > 21) {
        announceToast("Provide between 1 and 21 finite basis-point shocks.", "error");
        return;
      }
      state.shocksBp = parsed;
      $$("#shock-presets .seg").forEach((s) => s.classList.remove("is-active"));
      loadScenarios(true);
    });

    // Curve Lab events
    $("#curve-kind-seg").addEventListener("click", async (e) => {
      const btn = e.target.closest(".seg[data-kind]");
      if (!btn) return;
      state.curveKind = btn.dataset.kind;
      $$("#curve-kind-seg .seg").forEach((s) => {
        const active = s === btn;
        s.classList.toggle("is-active", active);
        s.setAttribute("aria-pressed", active ? "true" : "false");
      });
      setText("#cv-kind-label", state.curveKind === "par" ? "Par" : "Zero");
      await previewLabCurve();
    });
    $$(".shift-btns button[data-shift]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const delta = Number(btn.dataset.shift) / 10000;
        state.curve = state.curve.map((p) => ({
          ...p,
          rate: Math.max(0, Math.min(0.25, p.rate + delta)),
        }));
        state.curveDirty = true;
        renderCurveEditor();
        await previewLabCurve();
      });
    });
    $("#btn-apply-curve").addEventListener("click", applyCurve);
    $("#btn-reset-curve").addEventListener("click", () => resetCurve({ confirm: true }));

    // Elasticity events
    $("#demand-seg").addEventListener("click", (e) => {
      const btn = e.target.closest(".seg[data-model]");
      if (!btn) return;
      state.demandModel = btn.dataset.model;
      $$("#demand-seg .seg").forEach((s) => {
        const active = s === btn;
        s.classList.toggle("is-active", active);
        s.setAttribute("aria-pressed", active ? "true" : "false");
      });
      setText("#el-model-badge", state.demandModel.toUpperCase());
      evaluateDemand({ silent: true });
    });
    $("#demand-form").addEventListener("submit", (e) => {
      e.preventDefault();
      evaluateDemand();
    });
    $("#btn-prefill-demand").addEventListener("click", () => {
      if (!state.result) {
        announceToast("Price an instrument in the Console first.", "error");
        return;
      }
      $("#el-ref-price").value = Number(state.result.clean_price).toFixed(2);
      $("#el-quote-price").value = Number(state.result.clean_price).toFixed(2);
      evaluateDemand();
    });

    // API Docs events
    $("#api-list").addEventListener("click", (e) => {
      const tryBtn = e.target.closest("button[data-try-idx]");
      if (tryBtn) runDocSample(Number(tryBtn.dataset.tryIdx));
    });
    $("#doc-tab-seg").addEventListener("click", (e) => {
      const btn = e.target.closest(".seg[data-doc-tab]");
      if (!btn) return;
      state.docTab = btn.dataset.docTab;
      $$("#doc-tab-seg .seg").forEach((s) => {
        const active = s === btn;
        s.classList.toggle("is-active", active);
        s.setAttribute("aria-selected", active ? "true" : "false");
      });
      renderDocInspector();
    });
    $("#btn-copy-curl").addEventListener("click", () => {
      if (!state.activeCurl) {
        announceToast("Select and run an endpoint first.", "error");
        return;
      }
      copyWithFeedback("#btn-copy-curl", state.activeCurl, "Copy curl");
    });

    // Settlement sync
    ["#f-trade-date", "#f-calendar", "#f-lag", "#f-bdc"].forEach((sel) =>
      $(sel).addEventListener("change", () => syncSettlement())
    );
    $("#f-settlement").addEventListener("change", () => {
      setText("#settlement-badge", "Manual");
      state.loaded.portfolio = false;
      state.loaded.scenarios = false;
    });
  }

  /* --------------------------------------------------------------------- */
  /* Settlement                                                            */
  /* --------------------------------------------------------------------- */
  async function syncSettlement({ silent = false } = {}) {
    const tradeDate = $("#f-trade-date").value;
    const calendar = $("#f-calendar").value || "IN";
    const settlementLag = parseInt($("#f-lag").value || "1", 10);
    const bdc = $("#f-bdc").value || "modified_following";
    if (!tradeDate) return;

    try {
      const payload = await api("/api/settlement", {
        method: "POST",
        body: JSON.stringify({
          trade_date: tradeDate,
          calendar,
          settlement_lag: settlementLag,
          business_day_convention: bdc,
        }),
      });
      $("#f-settlement").value = payload.settlement_date;
      setText("#settlement-badge", `T+${settlementLag}`);
      state.loaded.portfolio = false;
      state.loaded.scenarios = false;
    } catch (err) {
      if (err.name === "AbortError") return;
      if (!silent) announceToast(err.message, "error");
    }
  }

  /* --------------------------------------------------------------------- */
  /* Form & Console Pricing                                                */
  /* --------------------------------------------------------------------- */
  function loadBondIntoConsole(bond) {
    fillForm(bond);
    navigate("console");
    priceInstrument();
  }

  function fillForm(bond) {
    $("#f-isin").value = bond.isin || "";
    $("#f-name").value = bond.name || "";
    $("#f-issuer").value = bond.issuer || "";
    $("#f-rating").value = bond.rating || "";
    $("#f-currency").value = bond.currency || "INR";
    $("#f-face").value = String(bond.face ?? 100);
    $("#f-issue").value = bond.issue_date;
    $("#f-maturity").value = bond.maturity_date;
    $("#f-coupon").value = (Number(bond.coupon_rate) * 100).toFixed(4).replace(/\.?0+$/, "");
    $("#f-frequency").value = String(bond.frequency);
    if ($("#f-daycount").options.length) $("#f-daycount").value = bond.day_count;
    if ($("#f-calendar").options.length) $("#f-calendar").value = bond.calendar;
    if ($("#f-bdc").options.length) $("#f-bdc").value = bond.business_day_convention;
    $("#f-lag").value = String(bond.settlement_lag ?? 1);
    $("#f-eom").checked = Boolean(bond.eom);
    setText("#bond-tag", Number(bond.coupon_rate) === 0 ? "Zero coupon" : "Vanilla");
  }

  function readBond() {
    const couponPct = parseFloat($("#f-coupon").value || "0");
    return {
      isin: ($("#f-isin").value || "INE000000000").trim(),
      name: $("#f-name").value.trim(),
      issuer: $("#f-issuer").value.trim(),
      rating: $("#f-rating").value.trim(),
      currency: $("#f-currency").value,
      face: $("#f-face").value || "100",
      issue_date: $("#f-issue").value,
      maturity_date: $("#f-maturity").value,
      coupon_rate: (Number.isFinite(couponPct) ? couponPct / 100 : 0).toString(),
      frequency: parseInt($("#f-frequency").value, 10),
      day_count: $("#f-daycount").value,
      business_day_convention: $("#f-bdc").value,
      calendar: $("#f-calendar").value,
      settlement_lag: parseInt($("#f-lag").value, 10),
      eom: $("#f-eom").checked,
    };
  }

  function validateFormDates(bond) {
    const errBox = $("#form-error");
    $("#f-issue").classList.remove("is-invalid");
    $("#f-maturity").classList.remove("is-invalid");
    errBox.classList.add("hidden");

    if (bond.issue_date && bond.maturity_date && bond.issue_date >= bond.maturity_date) {
      $("#f-issue").classList.add("is-invalid");
      $("#f-maturity").classList.add("is-invalid");
      errBox.textContent = "Issue date must strictly precede maturity date.";
      errBox.classList.remove("hidden");
      return false;
    }
    return true;
  }

  function setLoading(key, loading) {
    state.loading[key] = loading;
    if (key === "price") {
      const btn = $("#btn-price");
      btn.disabled = loading;
      btn.classList.toggle("is-loading", loading);
      const runBtn = $("#btn-run");
      if (state.view === "console") {
        runBtn.disabled = loading;
        runBtn.classList.toggle("is-loading", loading);
      }
    }
  }

  function activeCurvePayload() {
    return {
      points: state.curve.map((p) => ({ tenor: p.tenor, rate: p.rate })),
      kind: state.curveKind,
      label: state.curveDirty || state.curveKind === "par" ? `Custom (${state.curveKind})` : "INR Benchmark",
    };
  }

  async function priceInstrument({ silent = false } = {}) {
    if (!state.meta) return;
    const bond = readBond();
    if (!validateFormDates(bond)) return;

    const errBox = $("#form-error");
    const spreadBps = parseFloat($("#f-spread").value || "0");
    if (state.source === "curve" && !Number.isFinite(spreadBps)) {
      errBox.textContent = "Enter a finite Z-spread in basis points.";
      errBox.classList.remove("hidden");
      return;
    }

    const body = {
      bond,
      settlement: $("#f-settlement").value || undefined,
      trade_date: $("#f-trade-date").value || undefined,
      curve: activeCurvePayload(),
      spread: Number.isFinite(spreadBps) ? spreadBps / 10000 : 0,
      include_sensitivity: true,
    };

    if (state.source === "yield") {
      const yPct = parseFloat($("#f-yield").value);
      if (!Number.isFinite(yPct)) {
        errBox.textContent = "Enter a valid numeric yield %.";
        errBox.classList.remove("hidden");
        return;
      }
      body.yield_rate = yPct / 100;
    }
    if (state.source === "price") {
      const cp = parseFloat($("#f-price").value);
      if (!Number.isFinite(cp) || cp <= 0) {
        errBox.textContent = "Enter a positive clean price quote.";
        errBox.classList.remove("hidden");
        return;
      }
      body.clean_price = cp;
    }

    setLoading("price", true);
    try {
      const result = await api("/api/price", { method: "POST", body: JSON.stringify(body) }, "price");
      state.result = result;
      state.bond = bond;
      errBox.classList.add("hidden");
      renderPricing(result);
      state.health = {
        ...state.health,
        priced: (state.health?.priced || 0) + 1,
        version: state.meta.version,
      };
      updateSystemStatus(state.health, true);
      if (!silent) announceToast("Instrument priced.", "success");
    } catch (err) {
      if (err.name === "AbortError") return;
      errBox.textContent = err.message;
      errBox.classList.remove("hidden");
      announceToast(err.message, "error");
    } finally {
      setLoading("price", false);
    }
  }

  function renderKpiSkeletons() {
    const sk = Array.from(
      { length: 5 },
      () =>
        `<div class="kpi"><div class="kpi-label skeleton" style="width:70px">&nbsp;</div><div class="kpi-value skeleton" style="width:110px">&nbsp;</div><div class="kpi-foot skeleton" style="width:86px">&nbsp;</div></div>`
    ).join("");
    $("#kpis").innerHTML = sk;
  }

  function renderKpiError() {
    $("#kpis").innerHTML = `<div class="kpi" style="grid-column:1/-1"><div class="kpi-label">Engine status</div><div class="kpi-value" style="font-size:18px;color:var(--signal-neg)">Unavailable</div><div class="kpi-foot">Start the API server to price instruments.</div></div>`;
  }

  function renderPricing(r) {
    const vsPar = Number(r.clean_price) - Number(readBond().face || 100);
    const dir = vsPar >= 0 ? "up" : "down";
    const arrow = vsPar >= 0 ? "▲ +" : "▼ ";
    const kpis = [
      {
        label: "Clean price",
        value: fmt(r.clean_price, 4),
        unit: r.currency,
        foot: `<span class="kpi-delta ${dir}">${arrow}${fmt(vsPar, 3)}</span> vs face`,
      },
      { label: "Yield to maturity", value: pct(r.yield, 3), unit: "", foot: "Street annualized" },
      { label: "Modified duration", value: latex(`${fmt(r.mod_duration, 3)}\\,\\mathrm{y}`), valueHtml: true, foot: "First-order risk" },
      { label: "DV01", value: fmt(r.dv01, 4), unit: "", foot: "Per 100 face / 1bp" },
      { label: "Convexity", value: fmt(r.convexity, 2), unit: "", foot: "Curvature" },
    ];
    $("#kpis").innerHTML = kpis
      .map(
        (k) => `<div class="kpi">
          <div class="kpi-label">${escapeHtml(k.label)}</div>
          <div class="kpi-value">${k.valueHtml ? k.value : escapeHtml(k.value)}${k.unit ? `<span class="unit">${escapeHtml(k.unit)}</span>` : ""}</div>
          <div class="kpi-foot">${k.foot}</div>
        </div>`
      )
      .join("");

    const heroPrice = $("#hero-price");
    if (heroPrice) {
      heroPrice.classList.add("is-updating");
      requestAnimationFrame(() => {
        setText(heroPrice, fmt(r.clean_price, 4));
        setTimeout(() => heroPrice.classList.remove("is-updating"), 140);
      });
    }
    setText("#hero-dirty", `Dirty ${fmt(r.dirty_price, 4)}`);
    setText("#hero-accrued", `Accrued ${fmt(r.accrued, 4)}`);
    setText("#val-mode", state.source.toUpperCase());
    setText("#val-sub", `${r.isin} · settled ${r.settlement}${r.curve ? ` · ${r.curve}` : ""}`);
    const currentBond = readBond();
    setText("#bond-tag", Number(currentBond.coupon_rate) === 0 ? "Zero coupon" : "Vanilla");

    setText("#audit-settlement", r.settlement || "—");
    setText("#audit-daycount", currentBond.day_count || "—");
    setText("#audit-basis", state.source === "curve" ? `Zero exp(-z·t)${Number($("#f-spread").value) ? ` +${$("#f-spread").value}bp` : ""}` : "Street (1+y/f)^(w+k)");
    setText("#audit-flows", `${(r.cashflows || []).length} future`);

    const metrics = [
      ["Macaulay dur.", latex(`${fmt(r.mac_duration, 4)}\\,\\mathrm{y}`), true],
      ["Modified dur.", latex(`${fmt(r.mod_duration, 4)}\\,\\mathrm{yrs}`), true],
      ["Convexity", fmt(r.convexity, 4), false],
      ["DV01", fmt(r.dv01, 6), false],
    ];
    $("#metrics").innerHTML = metrics
      .map(
        ([label, value, html]) => `<div class="metric-card">
          <span class="metric-label">${escapeHtml(label)}</span>
          <span class="metric-value">${html ? value : escapeHtml(value)}</span>
        </div>`
      )
      .join("");

    const warning = $("#pricing-warning");
    if (r.warnings && r.warnings.length) {
      warning.textContent = r.warnings.join(" ");
      warning.classList.remove("hidden");
    } else {
      warning.textContent = "";
      warning.classList.add("hidden");
    }

    renderCashflows(r);
    renderSensitivity(r);
    setText("#console-curve-title", state.curveKind === "par" ? "Bootstrapped zero curve" : "Zero curve");
    drawCurve($("#chart-curve"), state.resolvedZeroCurve, { height: 260, id: "console-curve" });
    setText("#curve-tag", `${state.resolvedZeroCurve.length} pillars`);

    renderSnap(currentBond, r);
    renderLatex($("#kpis")); renderLatex($("#metrics"));
  }

  function renderCashflows(r) {
    const flows = Array.isArray(r.cashflows) ? r.cashflows : [];
    setText("#cf-count", `${flows.length} flows`);
    if (!flows.length) {
      $("#cf-body").innerHTML = `<tr><td colspan="7" class="table-empty">No remaining cash flows for this settlement date.</td></tr>`;
      return;
    }
    const maxPv = Math.max(...flows.map((f) => Number(f.present_value) || 0), 1e-9);
    $("#cf-body").innerHTML = flows
      .map((f) => {
        const pv = Number(f.present_value) || 0;
        const weight = Math.max(0, Math.min(100, (pv / maxPv) * 100));
        return `<tr>
          <td><span class="cell-primary">${escapeHtml(f.date)}</span></td>
          <td><span class="cell-secondary" style="margin-top:0">${escapeHtml(f.payment_date || f.date)}</span></td>
          <td class="num">${fmt(f.coupon, 4)}</td>
          <td class="num">${fmt(f.principal, 2)}</td>
          <td class="num">${fmt(f.discount_factor, 6)}</td>
          <td class="num">${fmt(f.present_value, 4)}</td>
          <td><div class="weight-bar" aria-hidden="true"><span style="width:${weight.toFixed(2)}%"></span></div></td>
        </tr>`;
      })
      .join("");
  }

  async function copyWithFeedback(btnSel, value, defaultLabel) {
    try {
      await navigator.clipboard.writeText(value);
      setText(btnSel, "Copied ✓");
      announceToast(`Copied "${value.slice(0, 32)}${value.length > 32 ? "…" : ""}"`, "success");
      setTimeout(() => setText(btnSel, defaultLabel), 1500);
    } catch {
      announceToast("Clipboard unavailable in this browser context.", "error");
    }
  }

  function exportBondJson() {
    if (!state.result) {
      announceToast("No pricing result to export yet.", "error");
      return;
    }
    const name = `${state.result.isin || "bond"}-${state.result.settlement}.json`;
    downloadBlob(name, JSON.stringify(state.result, null, 2), "application/json");
    announceToast(`Exported ${name}`, "success");
  }

  function exportCashflowsCsv() {
    const flows = state.result?.cashflows;
    if (!flows || !flows.length) {
      announceToast("No cash flows to export.", "error");
      return;
    }
    const lines = ["accrual_date,payment_date,coupon,principal,total,discount_factor,present_value"];
    flows.forEach((f) => {
      lines.push([f.date, f.payment_date, f.coupon, f.principal, f.total, f.discount_factor, f.present_value].join(","));
    });
    downloadBlob(`${state.result.isin}-cashflows.csv`, lines.join("\n"), "text/csv");
    announceToast("Cash flows exported as CSV.", "success");
  }

  /* --------------------------------------------------------------------- */
  /* Interactive Token-Driven SVG Charts                                   */
  /* --------------------------------------------------------------------- */
  function emptyChart(message) {
    const T = readTokens();
    return `<text x="50%" y="50%" text-anchor="middle" fill="${T.inkMuted}" font-size="13" font-family="ui-sans-serif,system-ui">${escapeHtml(message)}</text>`;
  }

  function attachChartHover(svg, tipId, pts, toScreen, formatLabel) {
    const tip = $(`#${tipId}`);
    if (!tip || !pts.length) return;
    const T = readTokens();

    svg.onmousemove = (event) => {
      const rect = svg.getBoundingClientRect();
      if (!rect.width) return;
      const vb = svg.viewBox.baseVal;
      const svgX = ((event.clientX - rect.left) / rect.width) * vb.width;

      let best = pts[0];
      let bestDist = Infinity;
      pts.forEach((p) => {
        const sx = toScreen(p).x;
        const d = Math.abs(sx - svgX);
        if (d < bestDist) {
          bestDist = d;
          best = p;
        }
      });

      const pos = toScreen(best);
      let guide = svg.querySelector(".hover-guide");
      if (!guide) {
        guide = document.createElementNS("http://www.w3.org/2000/svg", "g");
        guide.setAttribute("class", "hover-guide");
        svg.appendChild(guide);
      }
      guide.innerHTML = `
        <line x1="${pos.x.toFixed(2)}" y1="16" x2="${pos.x.toFixed(2)}" y2="${(vb.height - 30).toFixed(2)}" stroke="${T.zero}" stroke-dasharray="3 3" />
        <circle cx="${pos.x.toFixed(2)}" cy="${pos.y.toFixed(2)}" r="4.5" fill="${T.accent}" stroke="${T.markerBg}" stroke-width="2" />
      `;
      tip.textContent = formatLabel(best);
      tip.classList.remove("hidden");
      const host = svg.closest(".chart-host");
      if (host) {
        const hostW = host.clientWidth || rect.width;
        const tipW = tip.offsetWidth || 120;
        const screenX = (pos.x / vb.width) * rect.width;
        const clampedX = Math.max(8, Math.min(hostW - tipW - 8, screenX - tipW / 2));
        tip.style.transform = `translate3d(${clampedX.toFixed(1)}px, 0, 0)`;
      }
    };
    svg.onmouseleave = () => {
      tip.classList.add("hidden");
      const guide = svg.querySelector(".hover-guide");
      if (guide) guide.innerHTML = "";
    };
  }

  function renderSensitivity(r) {
    const T = readTokens();
    const series = Array.isArray(r.sensitivity) ? r.sensitivity : [];
    const svg = $("#chart-sensitivity");
    if (!series.length) {
      svg.innerHTML = emptyChart("Sensitivity data unavailable");
      return;
    }
    drawSeries(svg, series, {
      id: "sens",
      tipId: "tip-sens",
      x: (p) => Number(p.yield) * 100,
      y: (p) => Number(p.clean),
      height: 220,
      color: T.accent,
      markerX: Number(r.yield) * 100,
      markerY: Number(r.clean_price),
      formatTip: (p) => `YTM ${p.x.toFixed(2)}% · Clean ${p.y.toFixed(3)}`,
      xFmt: (v) => `${v.toFixed(1)}%`,
    });
  }

  function drawSeries(svg, points, opts) {
    const T = readTokens();
    const W = 560;
    const H = opts.height || 220;
    const pad = { t: 16, r: 16, b: 30, l: 54 };
    const clean = points
      .map((p) => ({ x: opts.x(p), y: opts.y(p), raw: p }))
      .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
    if (clean.length < 2) {
      svg.innerHTML = emptyChart("Not enough data");
      return;
    }

    let xmin = Math.min(...clean.map((p) => p.x));
    let xmax = Math.max(...clean.map((p) => p.x));
    let ymin = Math.min(...clean.map((p) => p.y));
    let ymax = Math.max(...clean.map((p) => p.y));
    if (xmin === xmax) { xmin -= 1; xmax += 1; }
    if (ymin === ymax) { ymin -= 1; ymax += 1; }
    const yPad = (ymax - ymin) * 0.12;
    ymin -= yPad;
    ymax += yPad;

    const px = (v) => pad.l + ((v - xmin) / (xmax - xmin)) * (W - pad.l - pad.r);
    const py = (v) => H - pad.b - ((v - ymin) / (ymax - ymin)) * (H - pad.t - pad.b);

    const path = clean.map((p, i) => `${i === 0 ? "M" : "L"}${px(p.x).toFixed(2)} ${py(p.y).toFixed(2)}`).join(" ");
    const area = `${path} L ${px(clean[clean.length - 1].x).toFixed(2)} ${py(ymin).toFixed(2)} L ${px(clean[0].x).toFixed(2)} ${py(ymin).toFixed(2)} Z`;

    const gridLines = [];
    for (let i = 0; i <= 4; i += 1) {
      const v = ymin + (i / 4) * (ymax - ymin);
      const y = py(v);
      const yLabel = Math.abs(v) >= 10000
        ? new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v)
        : fmt(v, 2);
      gridLines.push(`<line x1="${pad.l}" y1="${y.toFixed(2)}" x2="${W - pad.r}" y2="${y.toFixed(2)}" stroke="${T.grid}" />`);
      gridLines.push(`<text x="${pad.l - 8}" y="${(y + 4).toFixed(2)}" text-anchor="end" fill="${T.inkMuted}" font-size="11" font-family="ui-monospace,SFMono-Regular,Menlo,monospace">${escapeHtml(yLabel)}</text>`);
    }

    const xTicks = [];
    for (let i = 0; i <= 4; i += 1) {
      const v = xmin + (i / 4) * (xmax - xmin);
      const label = opts.xFmt ? opts.xFmt(v) : fmt(v, 2);
      xTicks.push(`<text x="${px(v).toFixed(2)}" y="${H - 8}" text-anchor="middle" fill="${T.inkMuted}" font-size="11" font-family="ui-monospace,SFMono-Regular,Menlo,monospace">${escapeHtml(label)}</text>`);
    }

    let marker = "";
    if (Number.isFinite(opts.markerX) && Number.isFinite(opts.markerY)) {
      const mx = px(opts.markerX);
      const my = py(opts.markerY);
      marker = `
        <line x1="${mx.toFixed(2)}" y1="${pad.t}" x2="${mx.toFixed(2)}" y2="${H - pad.b}" stroke="${T.zero}" stroke-dasharray="4 4" />
        <circle cx="${mx.toFixed(2)}" cy="${my.toFixed(2)}" r="4.5" fill="${opts.color}" stroke="${T.markerBg}" stroke-width="2" />
      `;
    }

    const gradId = `grad-${opts.id || "chart"}`;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.innerHTML = `
      <defs>
        <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${opts.color}" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="${opts.color}" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <g>${gridLines.join("")}</g>
      <g>${xTicks.join("")}</g>
      <path d="${area}" fill="url(#${gradId})" stroke="none"></path>
      <path d="${path}" fill="none" stroke="${opts.color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"></path>
      ${marker}
    `;

    const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (opts.id === "overview" && !reduced) {
      const line = svg.querySelector('path[fill="none"]');
      if (line && typeof line.getTotalLength === "function") {
        const len = Math.ceil(line.getTotalLength());
        line.style.setProperty("--curve-len", String(len));
        line.classList.add("is-drawing");
      }
    }

    if (opts.tipId && opts.formatTip) {
      attachChartHover(svg, opts.tipId, clean, (p) => ({ x: px(p.x), y: py(p.y) }), opts.formatTip);
    }
  }

  function drawCurve(svg, points, { height = 260, id = "curve", baseline = null, width = 560 } = {}) {
    const T = readTokens();
    const sorted = [...points]
      .filter((p) => Number.isFinite(Number(p.tenor)) && Number.isFinite(Number(p.rate)))
      .sort((a, b) => a.tenor - b.tenor)
      .map((p) => ({ x: Number(p.tenor), y: Number(p.rate) * 100 }));
    if (sorted.length < 2) {
      svg.innerHTML = emptyChart("Curve data unavailable");
      return;
    }

    const baseSorted = Array.isArray(baseline)
      ? [...baseline]
          .filter((p) => Number.isFinite(Number(p.tenor)) && Number.isFinite(Number(p.rate)))
          .sort((a, b) => a.tenor - b.tenor)
          .map((p) => ({ x: Number(p.tenor), y: Number(p.rate) * 100 }))
      : [];

    const allPts = [...sorted, ...baseSorted];
    const W = width;
    const H = height;
    const pad = { t: 16, r: 16, b: 30, l: 54 };

    let xmin = Math.min(...allPts.map((p) => p.x));
    let xmax = Math.max(...allPts.map((p) => p.x));
    let ymin = Math.min(...allPts.map((p) => p.y));
    let ymax = Math.max(...allPts.map((p) => p.y));
    if (xmin === xmax) { xmin -= 1; xmax += 1; }
    if (ymin === ymax) { ymin -= 0.5; ymax += 0.5; }
    const yPad = (ymax - ymin) * 0.16;
    ymin -= yPad;
    ymax += yPad;

    const px = (v) => pad.l + ((v - xmin) / (xmax - xmin)) * (W - pad.l - pad.r);
    const py = (v) => H - pad.b - ((v - ymin) / (ymax - ymin)) * (H - pad.t - pad.b);

    const gridLines = [];
    for (let i = 0; i <= 4; i += 1) {
      const v = ymin + (i / 4) * (ymax - ymin);
      const y = py(v);
      gridLines.push(`<line x1="${pad.l}" y1="${y.toFixed(2)}" x2="${W - pad.r}" y2="${y.toFixed(2)}" stroke="${T.grid}" />`);
      gridLines.push(`<text x="${pad.l - 8}" y="${(y + 4).toFixed(2)}" text-anchor="end" fill="${T.inkMuted}" font-size="11" font-family="ui-monospace,SFMono-Regular,Menlo,monospace">${escapeHtml(v.toFixed(2))}%</text>`);
    }
    const xTicks = [];
    for (let i = 0; i <= 4; i += 1) {
      const v = xmin + (i / 4) * (xmax - xmin);
      xTicks.push(`<text x="${px(v).toFixed(2)}" y="${H - 8}" text-anchor="middle" fill="${T.inkMuted}" font-size="11" font-family="ui-monospace,SFMono-Regular,Menlo,monospace">${escapeHtml(fmt(v, v < 1 ? 2 : 0))}y</text>`);
    }

    const path = sorted.map((p, i) => `${i === 0 ? "M" : "L"}${px(p.x).toFixed(2)} ${py(p.y).toFixed(2)}`).join(" ");
    const area = `${path} L ${px(sorted[sorted.length - 1].x).toFixed(2)} ${py(ymin).toFixed(2)} L ${px(sorted[0].x).toFixed(2)} ${py(ymin).toFixed(2)} Z`;
    const basePath = baseSorted.length >= 2
      ? `<path d="${baseSorted.map((p, i) => `${i === 0 ? "M" : "L"}${px(p.x).toFixed(2)} ${py(p.y).toFixed(2)}`).join(" ")}" fill="none" stroke="${T.baseline}" stroke-width="1.5" stroke-dasharray="4 4" />`
      : "";
    const dots = sorted.map((p) => `<circle cx="${px(p.x).toFixed(2)}" cy="${py(p.y).toFixed(2)}" r="3.4" fill="${T.panel}" stroke="${T.accent}" stroke-width="1.8" />`).join("");

    const gradId = `grad-curve-${id}`;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.innerHTML = `
      <defs>
        <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${T.accent}" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="${T.accent}" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <g>${gridLines.join("")}</g>
      <g>${xTicks.join("")}</g>
      <path d="${area}" fill="url(#${gradId})" stroke="none"></path>
      ${basePath}
      <path d="${path}" fill="none" stroke="${T.accent}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"></path>
      <g>${dots}</g>
    `;

    attachChartHover(
      svg,
      `tip-${id}`,
      sorted,
      (p) => ({ x: px(p.x), y: py(p.y) }),
      (p) => `${fmt(p.x, p.x < 1 ? 2 : 1)}y pillar · ${p.y.toFixed(3)}%`
    );
  }

  function drawScenarioBars(svg, cols) {
    const T = readTokens();
    const W = 560;
    const H = 200;
    const pad = { t: 18, r: 16, b: 30, l: 56 };
    if (!cols.length) {
      svg.innerHTML = emptyChart("No scenarios");
      return;
    }

    const deltas = cols.map((c) => Number(c.delta) || 0);
    const maxAbs = Math.max(...deltas.map((d) => Math.abs(d)), 1);
    const ymin = -maxAbs * 1.15;
    const ymax = maxAbs * 1.15;
    const py = (v) => H - pad.b - ((v - ymin) / (ymax - ymin)) * (H - pad.t - pad.b);
    const zeroY = py(0);

    const slotW = (W - pad.l - pad.r) / cols.length;
    const barW = Math.min(44, slotW * 0.56);

    const grid = [ymin, 0, ymax].map((v) => {
      const y = py(v);
      const stroke = v === 0 ? T.zero : T.grid;
      return `<line x1="${pad.l}" y1="${y.toFixed(2)}" x2="${W - pad.r}" y2="${y.toFixed(2)}" stroke="${stroke}" />
        <text x="${pad.l - 8}" y="${(y + 4).toFixed(2)}" text-anchor="end" fill="${T.inkMuted}" font-size="11" font-family="ui-monospace,SFMono-Regular,Menlo,monospace">${escapeHtml(fmt(v, 0))}</text>`;
    });

    const bars = cols.map((c, idx) => {
      const d = Number(c.delta) || 0;
      const cx = pad.l + slotW * (idx + 0.5);
      const yTop = d >= 0 ? py(d) : zeroY;
      const h = Math.max(2, Math.abs(py(d) - zeroY));
      const fill = d > 0 ? T.pos : d < 0 ? T.neg : T.baseline;
      const shock = `${Number(c.shock_bp) > 0 ? "+" : ""}${fmt(c.shock_bp, 0)}`;
      return `<rect x="${(cx - barW / 2).toFixed(2)}" y="${yTop.toFixed(2)}" width="${barW.toFixed(2)}" height="${h.toFixed(2)}" rx="4" fill="${fill}" fill-opacity="0.88" />
        <text x="${cx.toFixed(2)}" y="${H - 8}" text-anchor="middle" fill="${T.inkMuted}" font-size="10.5" font-family="ui-monospace,SFMono-Regular,Menlo,monospace">${escapeHtml(shock)}</text>`;
    });

    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.innerHTML = `<g>${grid.join("")}</g><g>${bars.join("")}</g>`;

    attachChartHover(
      svg,
      "tip-scenarios",
      cols.map((c, idx) => ({ ...c, _cx: pad.l + slotW * (idx + 0.5), _cy: py(Number(c.delta) || 0) })),
      (c) => ({ x: c._cx, y: c._cy }),
      (c) => `${Number(c.shock_bp) > 0 ? "+" : ""}${fmt(c.shock_bp, 0)} bp · Δ ${Number(c.delta) >= 0 ? "+" : ""}${money(c.delta)} (${fmt(c.delta_pct, 2)}%)`
    );
  }

  /* --------------------------------------------------------------------- */
  /* Portfolio                                                             */
  /* --------------------------------------------------------------------- */
  function activeBondsPool() {
    return state.customBonds && state.customBonds.length ? state.customBonds : state.sampleBonds;
  }

  async function loadPortfolio(force = false) {
    if (state.loading.portfolio) return;
    if (state.loaded.portfolio && !force) return;
    state.loading.portfolio = true;
    const count = activeBondsPool().length || 12;
    $("#pf-body").innerHTML = `<tr><td colspan="8" class="table-empty">Pricing ${count} instruments via ${state.customBonds || state.curveDirty ? "/api/batch" : "/api/demo"}…</td></tr>`;

    try {
      const settlement = $("#f-settlement").value || state.sampleAsOf;
      let book;
      if (state.customBonds || state.curveDirty || state.curveKind === "par") {
        book = await api(
          "/api/batch",
          {
            method: "POST",
            body: JSON.stringify({
              bonds: activeBondsPool(),
              settlement,
              curve: activeCurvePayload(),
            }),
          },
          "portfolio"
        );
      } else {
        book = await api(`/api/demo?as_of=${encodeURIComponent(settlement)}`, {}, "portfolio");
      }

      state.portfolioBook = book;
      renderPortfolio(book);
      state.loaded.portfolio = true;
    } catch (err) {
      if (err.name === "AbortError") return;
      $("#pf-body").innerHTML = `<tr><td colspan="8" class="table-empty">Unable to load portfolio: ${escapeHtml(err.message)}</td></tr>`;
      announceToast(err.message, "error");
    } finally {
      state.loading.portfolio = false;
    }
  }

  function renderPortfolio(book) {
    setText(
      "#pf-source-eyebrow",
      state.customBonds ? "Custom CSV book" : state.curveDirty || state.curveKind === "par" ? "Sample book · custom curve" : "Sample book"
    );
    const kpis = [
      { label: "Market value", value: money(book.market_value), unit: book.rows[0]?.currency || "", foot: `${money(book.total_face)} face` },
      { label: "Weighted YTM", value: pct(book.weighted_ytm, 3), unit: "", foot: "MV-weighted" },
      { label: "Mod. duration", value: latex(`${fmt(book.weighted_mod_duration, 3)}\\,\\mathrm{y}`), valueHtml: true, foot: "Book sensitivity" },
      { label: "Portfolio DV01", value: fmt(book.total_dv01, 2), unit: "", foot: "Per 1bp shift" },
      { label: "Avg clean price", value: fmt(book.weighted_clean, 3), unit: "", foot: book.curve || "Benchmark" },
    ];
    $("#pf-kpis").innerHTML = kpis
      .map(
        (k) => `<div class="kpi">
          <div class="kpi-label">${escapeHtml(k.label)}</div>
          <div class="kpi-value">${k.valueHtml ? k.value : escapeHtml(k.value)}${k.unit ? `<span class="unit">${escapeHtml(k.unit)}</span>` : ""}</div>
          <div class="kpi-foot">${escapeHtml(k.foot)}</div>
        </div>`
      )
      .join("");
    renderPortfolioComposition(book);
    renderPortfolioTable();
  }

  function renderPortfolioComposition(book) {
    const rows = book.rows || [];
    const total = Number(book.market_value) || 0;
    const bar = $("#pf-comp-bar");
    const legend = $("#pf-comp-legend");
    if (!bar || !legend) return;
    if (!rows.length || total <= 0) {
      bar.innerHTML = "";
      legend.innerHTML = "";
      return;
    }
    const buckets = new Map();
    rows.forEach((r) => {
      const key = r.rating || "NR";
      buckets.set(key, (buckets.get(key) || 0) + (Number(r.market_value) || 0));
    });
    const sorted = Array.from(buckets.entries()).sort((a, b) => b[1] - a[1]);
    bar.innerHTML = sorted
      .map(([rating, mv], idx) => {
        const pctShare = (mv / total) * 100;
        return `<div class="comp-seg comp-seg-${idx % 4}" style="width:${pctShare.toFixed(2)}%" title="${escapeHtml(rating)}: ${pctShare.toFixed(1)}%"></div>`;
      })
      .join("");
    legend.innerHTML = sorted
      .map(([rating, mv]) => `<span>${escapeHtml(rating)} ${((mv / total) * 100).toFixed(1)}%</span>`)
      .join("");
  }

  function renderPortfolioTable() {
    const book = state.portfolioBook;
    if (!book) return;
    const { key, dir } = state.portfolioSort;
    const q = state.portfolioFilter;

    const filtered = (book.rows || []).filter((r) => {
      if (!q) return true;
      return (
        String(r.name || "").toLowerCase().includes(q) ||
        String(r.isin || "").toLowerCase().includes(q) ||
        String(r.issuer || "").toLowerCase().includes(q) ||
        String(r.rating || "").toLowerCase().includes(q)
      );
    });

    filtered.sort((a, b) => {
      const av = Number(a[key]) || 0;
      const bv = Number(b[key]) || 0;
      return dir === "asc" ? av - bv : bv - av;
    });

    setText("#pf-count", `${filtered.length} / ${book.count} instruments`);
    if (!filtered.length) {
      $("#pf-body").innerHTML = `<tr><td colspan="8" class="table-empty">No holdings match "${escapeHtml(q)}".</td></tr>`;
      return;
    }

    const total = Number(book.market_value) || 1;
    $("#pf-body").innerHTML = filtered
      .map((r) => {
        const weight = Math.max(0, Math.min(100, (Number(r.market_value) / total) * 100));
        return `<tr data-isin="${escapeHtml(r.isin)}" tabindex="0" title="Inspect ${escapeHtml(r.isin)} in Console">
          <td>
            <span class="cell-primary">${escapeHtml(r.name || r.isin)}</span>
            <span class="cell-secondary">${escapeHtml(r.isin)}${r.issuer ? ` · ${escapeHtml(r.issuer)}` : ""}</span>
          </td>
          <td>${r.rating ? `<span class="badge badge-neutral">${escapeHtml(r.rating)}</span>` : "—"}</td>
          <td class="num">${fmt(r.clean_price, 3)}</td>
          <td class="num">${pct(r.yield, 3)}</td>
          <td class="num">${fmt(r.mod_duration, 3)}</td>
          <td class="num">${fmt(r.dv01, 4)}</td>
          <td class="num">${money(r.market_value)}</td>
          <td><div class="weight-bar" aria-label="Weight ${fmt(weight, 1)}%"><span style="width:${weight.toFixed(2)}%"></span></div></td>
        </tr>`;
      })
      .join("");
  }

  function exportPortfolioCsv() {
    const book = state.portfolioBook;
    if (!book || !book.rows?.length) {
      announceToast("Load the portfolio first.", "error");
      return;
    }
    const lines = ["isin,name,issuer,rating,clean_price,dirty_price,yield,mod_duration,dv01,market_value"];
    book.rows.forEach((r) => {
      lines.push(
        [
          `"${String(r.isin).replaceAll('"', '""')}"`,
          `"${String(r.name || "").replaceAll('"', '""')}"`,
          `"${String(r.issuer || "").replaceAll('"', '""')}"`,
          `"${String(r.rating || "").replaceAll('"', '""')}"`,
          r.clean_price,
          r.dirty_price,
          r.yield,
          r.mod_duration,
          r.dv01,
          r.market_value,
        ].join(",")
      );
    });
    downloadBlob(`portfolio-${book.as_of}.csv`, lines.join("\n"), "text/csv");
    announceToast("Portfolio exported as CSV.", "success");
  }

  function parseCsvLine(line) {
    const out = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  }

  async function importCustomCsv() {
    const raw = $("#csv-textarea").value.trim();
    const errEl = $("#csv-error");
    errEl.classList.add("hidden");
    if (!raw) {
      errEl.textContent = "Paste or select a CSV file first.";
      errEl.classList.remove("hidden");
      return;
    }

    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) {
      errEl.textContent = "CSV must contain a header row and at least one bond row.";
      errEl.classList.remove("hidden");
      return;
    }

    const headers = parseCsvLine(lines[0]);
    const bonds = [];
    for (let i = 1; i < lines.length; i += 1) {
      const cells = parseCsvLine(lines[i]);
      const obj = {};
      headers.forEach((h, idx) => {
        if (cells[idx] !== undefined && cells[idx] !== "") {
          obj[h] = h === "eom" ? ["1", "true", "yes", "y"].includes(cells[idx].toLowerCase()) : cells[idx];
        }
      });
      if (Object.keys(obj).length) bonds.push(obj);
    }

    const settlement = $("#f-settlement").value || state.sampleAsOf;
    try {
      const book = await api("/api/batch", {
        method: "POST",
        body: JSON.stringify({ bonds, settlement, curve: activeCurvePayload() }),
      });
      closeCsvModal();

      if (state.customBonds) {
        const ok = await confirmAction({
          title: "Replace custom book",
          summary: "Replace the active custom book in Portfolio and Scenarios with the newly priced CSV instruments.",
          params: [
            ["New instruments", `${book.count}`],
            ["Market value", money(book.market_value)],
            ["Settlement", settlement],
          ],
          actionLabel: "Replace book",
        });
        if (!ok) return;
      }

      state.customBonds = bonds;
      state.portfolioBook = book;
      state.loaded.portfolio = true;
      state.loaded.scenarios = false;
      $("#btn-reset-book").classList.remove("hidden");
      renderPortfolio(book);
      announceToast(`Priced ${book.count} custom instruments.`, "success");
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove("hidden");
    }
  }

  /* --------------------------------------------------------------------- */
  /* Scenarios                                                             */
  /* --------------------------------------------------------------------- */
  async function loadScenarios(force = false) {
    if (state.loading.scenarios) return;
    if (state.loaded.scenarios && !force) return;
    state.loading.scenarios = true;
    const nShocks = state.shocksBp.length;
    $("#sc-grid").innerHTML = `<div class="scenario-card"><div class="shock">Repricing</div><div class="value">—</div><div class="delta delta-flat">Running ${nShocks} curve shocks…</div></div>`;
    $("#sc-body").innerHTML = `<tr><td colspan="5" class="table-empty">Repricing book across ${nShocks} parallel shocks…</td></tr>`;

    try {
      const settlement = $("#f-settlement").value || state.sampleAsOf;
      const usePost =
        state.customBonds ||
        state.curveDirty ||
        state.curveKind === "par" ||
        state.shocksBp.join(",") !== "-100,-50,-25,0,25,50,100";

      let data;
      if (usePost) {
        data = await api(
          "/api/scenarios",
          {
            method: "POST",
            body: JSON.stringify({
              bonds: activeBondsPool(),
              settlement,
              curve: activeCurvePayload(),
              shocks_bp: state.shocksBp,
            }),
          },
          "scenarios"
        );
      } else {
        data = await api(`/api/demo/scenarios?as_of=${encodeURIComponent(settlement)}`, {}, "scenarios");
      }

      state.lastScenarios = data;
      renderScenarios(data);
      state.loaded.scenarios = true;
    } catch (err) {
      if (err.name === "AbortError") return;
      $("#sc-body").innerHTML = `<tr><td colspan="5" class="table-empty">Unable to load scenarios: ${escapeHtml(err.message)}</td></tr>`;
      announceToast(err.message, "error");
    } finally {
      state.loading.scenarios = false;
    }
  }

  function renderScenarios(data) {
    setText("#sc-base", money(data.base_market_value));
    const cols = Array.isArray(data.columns) ? data.columns : [];
    drawScenarioBars($("#chart-scenarios"), cols);

    $("#sc-grid").innerHTML = cols
      .map((c) => {
        const delta = Number(c.delta) || 0;
        const cls = delta > 0 ? "delta-pos" : delta < 0 ? "delta-neg" : "delta-flat";
        const prefix = delta > 0 ? "▲ +" : delta < 0 ? "▼ " : "";
        const shock = Number(c.shock_bp);
        const shockLabel = `${shock > 0 ? "+" : ""}${fmt(shock, 0)} bps`;
        return `<div class="scenario-card">
          <div class="shock">${escapeHtml(shockLabel)}</div>
          <div class="value">${escapeHtml(money(c.market_value))}</div>
          <div class="delta ${cls}">${prefix}${escapeHtml(money(delta))} (${delta > 0 ? "+" : ""}${fmt(c.delta_pct, 2)}%)</div>
        </div>`;
      })
      .join("");

    $("#sc-body").innerHTML = cols
      .map((c) => {
        const delta = Number(c.delta) || 0;
        const cls = delta > 0 ? "delta-pos" : delta < 0 ? "delta-neg" : "delta-flat";
        const prefix = delta > 0 ? "▲ +" : delta < 0 ? "▼ " : "";
        const shock = Number(c.shock_bp);
        return `<tr>
          <td><span class="cell-primary">${shock > 0 ? "+" : ""}${fmt(shock, 0)} bps</span></td>
          <td class="num">${money(c.market_value)}</td>
          <td class="num"><span class="${cls}">${prefix}${money(delta)}</span></td>
          <td class="num"><span class="${cls}">${delta > 0 ? "+" : ""}${fmt(c.delta_pct, 3)}%</span></td>
          <td class="num">${pct(c.weighted_ytm, 3)}</td>
        </tr>`;
      })
      .join("");
  }

  /* --------------------------------------------------------------------- */
  /* Curve Lab                                                             */
  /* --------------------------------------------------------------------- */
  function renderCurveEditor() {
    const editor = $("#curve-editor");
    if (!state.curve.length) {
      editor.innerHTML = `<div class="table-empty">No curve loaded.</div>`;
      return;
    }
    editor.innerHTML = state.curve
      .map((p, i) => {
        const pctVal = (p.rate * 100).toFixed(3);
        return `<div class="curve-row">
          <label for="curve-${i}">${escapeHtml(fmt(p.tenor, p.tenor < 1 ? 2 : 1))}y</label>
          <input id="curve-${i}" type="range" min="0" max="15" step="0.005" value="${pctVal}" data-index="${i}" aria-label="Rate slider for ${escapeHtml(fmt(p.tenor, 2))} year pillar">
          <input class="curve-num-input" id="curve-num-${i}" type="number" min="0" max="25" step="0.005" value="${pctVal}" data-index="${i}" aria-label="Exact rate % for ${escapeHtml(fmt(p.tenor, 2))} year pillar">
        </div>`;
      })
      .join("");

    $$("#curve-editor input[type=range]").forEach((slider) => {
      slider.addEventListener("input", (e) => {
        const idx = Number(e.target.dataset.index);
        const val = Number(e.target.value);
        state.curve[idx] = { ...state.curve[idx], rate: val / 100 };
        state.curveDirty = true;
        const numInput = $(`#curve-num-${idx}`);
        if (numInput) numInput.value = val.toFixed(3);
        refreshLabPreviewDebounced();
      });
    });

    $$("#curve-editor input.curve-num-input").forEach((numInput) => {
      numInput.addEventListener("change", (e) => {
        const idx = Number(e.target.dataset.index);
        const clamped = Math.max(0, Math.min(25, Number(e.target.value) || 0));
        state.curve[idx] = { ...state.curve[idx], rate: clamped / 100 };
        state.curveDirty = true;
        const slider = $(`#curve-${idx}`);
        if (slider) slider.value = clamped.toFixed(3);
        numInput.value = clamped.toFixed(3);
        previewLabCurve();
      });
    });

    updateCurveStats();
    drawCurve($("#chart-curve-big"), state.resolvedZeroCurve, {
      height: 340,
      width: 720,
      id: "lab",
      baseline: state.benchmarkCurve,
    });
  }

  let labTimer = null;
  function refreshLabPreviewDebounced() {
    clearTimeout(labTimer);
    labTimer = setTimeout(() => previewLabCurve(), state.curveKind === "par" ? 120 : 20);
  }

  async function previewLabCurve() {
    try {
      const payload = await api(
        "/api/curve",
        { method: "POST", body: JSON.stringify(activeCurvePayload()) },
        "curve"
      );
      state.resolvedZeroCurve = payload.points.map((p) => ({ tenor: Number(p.tenor), rate: Number(p.rate) }));
    } catch (err) {
      if (err.name === "AbortError") return;
      announceToast(err.message, "error");
      return;
    }
    updateCurveStats();
    drawCurve($("#chart-curve-big"), state.resolvedZeroCurve, {
      height: 340,
      width: 720,
      id: "lab",
      baseline: state.benchmarkCurve,
    });
  }

  function updateCurveStats() {
    const pts = state.resolvedZeroCurve.length ? state.resolvedZeroCurve : state.curve;
    const rates = pts.map((p) => p.rate * 100);
    setText("#cv-tag", `${pts.length} pillars`);
    setText("#cv-range", `${Math.min(...rates).toFixed(2)}% – ${Math.max(...rates).toFixed(2)}%`);
    const p2 = pts.find((p) => p.tenor === 2);
    const p10 = pts.find((p) => p.tenor === 10);
    setText("#cv-slope", p2 && p10 ? `${((p10.rate - p2.rate) * 10000).toFixed(0)} bp` : "—");
    setText("#cv-status-badge", state.curveDirty || state.curveKind === "par" ? "Modified" : "Benchmark");
    updateTopbarCurvePill();
  }

  function updateTopbarCurvePill() {
    const active = state.curveDirty || state.curveKind === "par";
    const pill = $("#topbar-curve-pill");
    pill.classList.toggle("hidden", !active);
    if (active) setText("#topbar-curve-label", `Custom ${state.curveKind} curve`);
  }

  async function resetCurve({ confirm = false } = {}) {
    if (confirm && (state.curveDirty || state.curveKind === "par")) {
      const ok = await confirmAction({
        title: "Restore benchmark zero curve",
        summary: "Discard local pillar edits and reset Console, Portfolio, and Scenarios to the shipped INR Benchmark curve.",
        params: [
          ["Active mode", state.curveKind.toUpperCase()],
          ["Target curve", `INR Benchmark (${state.benchmarkCurve.length} zero pillars)`],
        ],
        actionLabel: "Restore benchmark",
      });
      if (!ok) return;
    }

    state.curve = state.benchmarkCurve.map((p) => ({ ...p }));
    state.resolvedZeroCurve = state.benchmarkCurve.map((p) => ({ ...p }));
    state.curveKind = "zero";
    state.curveDirty = false;
    state.loaded.portfolio = false;
    state.loaded.scenarios = false;
    $$("#curve-kind-seg .seg").forEach((s) => {
      const active = s.dataset.kind === "zero";
      s.classList.toggle("is-active", active);
      s.setAttribute("aria-pressed", active ? "true" : "false");
    });
    setText("#cv-kind-label", "Zero");
    setText("#hero-curve-badge", "INR Benchmark");
    updateTopbarCurvePill();
    if (state.view === "curve") renderCurveEditor();
    drawCurve($("#chart-curve"), state.resolvedZeroCurve, { height: 260, id: "console-curve" });
    drawCurve($("#chart-overview"), state.resolvedZeroCurve, { height: 220, id: "overview" });
    await priceInstrument({ silent: true });
    announceToast("Benchmark curve restored.", "success");
  }

  async function applyCurve() {
    await previewLabCurve();
    state.loaded.portfolio = false;
    state.loaded.scenarios = false;
    updateTopbarCurvePill();
    drawCurve($("#chart-curve"), state.resolvedZeroCurve, { height: 260, id: "console-curve" });
    drawCurve($("#chart-overview"), state.resolvedZeroCurve, { height: 220, id: "overview" });
    setText("#curve-tag", `${state.resolvedZeroCurve.length} pillars`);
    setText("#hero-curve-badge", `Custom ${state.curveKind}`);
    navigate("console");
    await priceInstrument();
  }

  /* --------------------------------------------------------------------- */
  /* Elasticity Overlay                                                    */
  /* --------------------------------------------------------------------- */
  async function evaluateDemand({ silent = false } = {}) {
    if (state.loading.demand) return;
    state.loading.demand = true;

    const refPrice = parseFloat($("#el-ref-price").value);
    const refQty = parseFloat($("#el-ref-qty").value);
    const elasticity = parseFloat($("#el-elasticity").value);
    const quotePrice = parseFloat($("#el-quote-price").value);
    if (!Number.isFinite(refPrice) || refPrice <= 0 || !Number.isFinite(refQty) || refQty <= 0 || !Number.isFinite(elasticity) || elasticity <= 0) {
      announceToast("Reference price, quantity, and elasticity must be positive numbers.", "error");
      state.loading.demand = false;
      return;
    }

    try {
      const data = await api(
        "/api/demand",
        {
          method: "POST",
          body: JSON.stringify({
            reference_price: refPrice,
            reference_quantity: refQty,
            elasticity,
            model: state.demandModel,
            price: Number.isFinite(quotePrice) && quotePrice > 0 ? quotePrice : refPrice,
          }),
        },
        "demand"
      );
      state.lastDemand = data;
      state.loaded.elasticity = true;
      renderDemand(data);
      if (!silent) announceToast("Demand impact updated.", "success");
    } catch (err) {
      if (err.name === "AbortError") return;
      announceToast(err.message, "error");
    } finally {
      state.loading.demand = false;
    }
  }

  function renderDemand(data) {
    const T = readTokens();
    setText("#el-optimal-badge", `Optimal ${fmt(data.optimal_price, 2)}`);
    const cur = data.current || {};
    const imp = data.impact || {};
    const metrics = [
      ["Projected qty", fmt(cur.quantity, 1)],
      ["Revenue", money(cur.revenue)],
      ["Marginal rev.", fmt(imp.marginal_revenue, 2)],
      ["Arc elasticity", fmt(imp.arc_elasticity, 3)],
    ];
    $("#el-metrics").innerHTML = metrics
      .map(
        ([label, value]) => `<div class="metric-card">
          <span class="metric-label">${escapeHtml(label)}</span>
          <span class="metric-value">${escapeHtml(value)}</span>
        </div>`
      )
      .join("");

    const curve = Array.isArray(data.curve) ? data.curve : [];
    drawSeries($("#chart-demand"), curve, {
      id: "demand",
      tipId: "tip-demand",
      x: (p) => Number(p.price),
      y: (p) => Number(p.revenue),
      height: 250,
      color: T.accent,
      markerX: Number(data.optimal_price),
      markerY: curve.reduce(
        (best, p) => (Math.abs(p.price - data.optimal_price) < Math.abs(best.price - data.optimal_price) ? p : best),
        curve[0] || { price: data.optimal_price, revenue: 0 }
      ).revenue,
      formatTip: (p) => `Price ${p.x.toFixed(2)} · Qty ${fmt(p.raw.quantity, 0)} · Rev ${money(p.y)}`,
    });
  }

  /* --------------------------------------------------------------------- */
  /* API Docs Explorer                                                     */
  /* --------------------------------------------------------------------- */
  const ENDPOINTS = [
    { method: "GET", path: "/api/health", desc: "Liveness, engine version, uptime, and priced count." },
    { method: "GET", path: "/api/meta", desc: "Supported day counts, calendars, BDCs, and benchmark curve." },
    {
      method: "POST",
      path: "/api/settlement",
      desc: "Resolve settlement date from trade date, calendar, and lag.",
      body: () => ({
        trade_date: $("#f-trade-date").value || todayISO(),
        calendar: "IN",
        settlement_lag: 1,
        business_day_convention: "modified_following",
      }),
    },
    {
      method: "POST",
      path: "/api/price",
      desc: "Price one instrument from curve, yield, or clean quote.",
      body: () => ({ bond: DEFAULT_BOND, settlement: state.sampleAsOf, spread: 0.0 }),
    },
    {
      method: "POST",
      path: "/api/curve",
      desc: "Build or bootstrap a zero curve from zero or par rates.",
      body: () => activeCurvePayload(),
    },
    {
      method: "POST",
      path: "/api/batch",
      desc: "Price a book and return aggregate market value and risk.",
      body: () => ({ bonds: activeBondsPool().slice(0, 3), settlement: state.sampleAsOf }),
    },
    {
      method: "POST",
      path: "/api/scenarios",
      desc: "Reprice a book across a parallel shock ladder.",
      body: () => ({ bonds: activeBondsPool().slice(0, 3), settlement: state.sampleAsOf, shocks_bp: [-50, 0, 50] }),
    },
    {
      method: "POST",
      path: "/api/demand",
      desc: "Elasticity overlay: quantity, marginal revenue, and optimal price.",
      body: () => ({ reference_price: 100, reference_quantity: 1000, elasticity: 1.5, model: "linear" }),
    },
    { method: "GET", path: "/api/demo", desc: "The shipped 12-bond sample book, priced end to end." },
  ];

  function renderDocs(meta) {
    $("#api-list").innerHTML = ENDPOINTS.map(
      (ep, idx) => `<div class="api-item">
        <span class="api-method">${escapeHtml(ep.method)}</span>
        <span class="api-path">${escapeHtml(ep.path)}</span>
        <button class="btn btn-secondary btn-xs" type="button" data-try-idx="${idx}" aria-label="Try ${escapeHtml(ep.method)} ${escapeHtml(ep.path)}">Try</button>
        <span class="api-desc">${escapeHtml(ep.desc)}</span>
      </div>`
    ).join("");

    $("#convention-chips").innerHTML = (meta.day_counts || [])
      .map((c) => `<span class="chip">${escapeHtml(c)}</span>`)
      .join("");
    $("#calendar-chips").innerHTML = (meta.calendars || [])
      .map((c) => `<span class="chip">${escapeHtml(c)}</span>`)
      .join("");
  }

  async function runDocSample(idx) {
    const ep = ENDPOINTS[idx];
    if (!ep) return;
    setText("#doc-inspector-title", `${ep.method} ${ep.path}`);
    $("#doc-response-box").textContent = `Sending ${ep.method} ${ep.path}…`;
    const origin = location.origin;

    try {
      let result;
      if (ep.method === "GET") {
        state.activeCurl = `curl -s ${origin}${ep.path}`;
        state.docRequestText = "// GET request — no JSON body required";
        result = await api(ep.path);
      } else {
        const body = ep.body();
        const jsonBody = JSON.stringify(body);
        state.docRequestText = JSON.stringify(body, null, 2);
        state.activeCurl = `curl -s -X POST ${origin}${ep.path} -H "Content-Type: application/json" -d '${jsonBody}'`;
        result = await api(ep.path, { method: "POST", body: jsonBody });
      }
      state.docResponseText = JSON.stringify(result, null, 2);
      renderDocInspector();
    } catch (err) {
      state.docResponseText = `Error: ${err.message}`;
      renderDocInspector();
    }
  }

  function renderDocInspector() {
    const box = $("#doc-response-box");
    if (!box) return;
    if (state.docTab === "request") {
      box.textContent = state.docRequestText || "Select an endpoint to view its request payload.";
    } else {
      box.textContent = state.docResponseText || 'Click "Try" on any endpoint to execute a live request.';
    }
  }

  /* --------------------------------------------------------------------- */
  /* Scroll Choreography & Trace Scrollytelling                            */
  /* --------------------------------------------------------------------- */
  const TRACE_STAGES = [
    {
      tag: "Stage 01 / 04",
      title: "Schedule & settlement calendar roll",
      badge: "ACT/ACT ICMA",
      formula: "T+1 · Modified Following (IN) → Settle 2026-12-04",
      copy: "Coupon anniversary dates are stepped backward from maturity on unadjusted calendar boundaries, then rolled onto valid Mumbai business days only for payment.",
    },
    {
      tag: "Stage 02 / 04",
      title: "Exact rational day-count fractions",
      badge: "fractions.Fraction",
      formula: "accrued_frac = Fraction(days_accrued, quasi_days × freq)",
      copy: "Stub ratios, EOM alignment, and 9 market conventions remain exact rational Fractions up to the discount boundary — eliminating floating-point rounding drift.",
    },
    {
      tag: "Stage 03 / 04",
      title: "Decimal cash flows & curve discounting",
      badge: "decimal.Decimal",
      formula: "Dirty = Σ CF_k · DF(t_k) · Clean = Dirty − Accrued",
      copy: "Each cash flow is rounded via ROUND_HALF_EVEN and discounted on the log-linear zero curve or ICMA street exponents (1 + y/f)^-(w+k).",
    },
    {
      tag: "Stage 04 / 04",
      title: "Safeguarded yield solver & risk sensitivities",
      badge: "1e-10 tolerance",
      formula: "|PV(y) − target| < 1e-10 · DV01 = |dP/dy| × 1e-4",
      copy: "Bracketed Newton-bisection solves clean quotes reliably across extreme yields, while analytic duration and convexity match ±1 bp numerical repricing.",
    },
  ];

  let activeTraceStep = 0;

  function setTraceStage(idx, { scrollIntoView = false } = {}) {
    const stage = TRACE_STAGES[idx];
    if (!stage) return;
    activeTraceStep = idx;
    setText("#trace-stage-tag", stage.tag);
    setText("#trace-stage-title", stage.title);
    setText("#trace-stage-badge", stage.badge);
    setText("#trace-stage-formula", stage.formula);
    setText("#trace-stage-copy", stage.copy);
    const meter = $("#trace-meter-fill");
    if (meter) meter.style.transform = `scaleX(${((idx + 1) / TRACE_STAGES.length).toFixed(3)})`;

    $$("#trace-dots .trace-dot").forEach((btn, i) => {
      const active = i === idx;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    $$("#trace-steps .trace-step").forEach((card, i) => {
      card.classList.toggle("is-active", i === idx);
    });
    if (scrollIntoView) {
      const target = $(`#trace-steps .trace-step[data-trace-step="${idx}"]`);
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  function animateNumber(sel, target, formatter, duration = 520) {
    const el = $(sel);
    if (!el || !Number.isFinite(target)) return;
    const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || target === 0) {
      el.textContent = formatter(target);
      return;
    }
    const start = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = formatter(target * eased);
      if (p < 1) requestAnimationFrame(step);
      else el.textContent = formatter(target);
    };
    requestAnimationFrame(step);
  }

  function initScrollChoreography() {
    const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!reduced) document.documentElement.classList.add("has-scroll-anim");

    const reveals = $$("[data-reveal]");
    if (reduced || !("IntersectionObserver" in window)) {
      reveals.forEach((el) => el.setAttribute("data-revealed", "true"));
    } else {
      const io = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.setAttribute("data-revealed", "true");
              io.unobserve(entry.target);
            }
          });
        },
        { threshold: 0.08, rootMargin: "0px 0px -24px 0px" }
      );
      reveals.forEach((el) => io.observe(el));
    }

    // Trace step & dot clicks
    $("#trace-dots")?.addEventListener("click", (e) => {
      const btn = e.target.closest(".trace-dot[data-trace-step]");
      if (!btn) return;
      setTraceStage(Number(btn.dataset.traceStep), { scrollIntoView: true });
    });
    $("#trace-steps")?.addEventListener("click", (e) => {
      const card = e.target.closest(".trace-step[data-trace-step]");
      if (!card) return;
      setTraceStage(Number(card.dataset.traceStep));
    });
    $("#trace-steps")?.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const card = e.target.closest(".trace-step[data-trace-step]");
      if (!card) return;
      e.preventDefault();
      setTraceStage(Number(card.dataset.traceStep));
    });

    // Cursor spotlight on interactive cards
    const landing = $("#view-overview");
    if (landing && !reduced) {
      let spotPending = false;
      landing.addEventListener("pointermove", (e) => {
        if (spotPending) return;
        spotPending = true;
        requestAnimationFrame(() => {
          spotPending = false;
          const card = e.target.closest(".spotlight-card");
          if (!card) return;
          const rect = card.getBoundingClientRect();
          card.style.setProperty("--mx", `${(e.clientX - rect.left).toFixed(1)}px`);
          card.style.setProperty("--my", `${(e.clientY - rect.top).toFixed(1)}px`);
        });
      });
    }

    // Continuous 60fps scroll progress, hero parallax, spy & trace scrubbing
    const navEl = $("#landing-nav");
    const heroEl = $("#land-hero");
    const spyIds = ["land-architecture", "land-trace", "land-modules", "land-guarantees"];
    let scrollPending = false;

    const updateScroll = () => {
      scrollPending = false;
      if (state.view !== "overview") return;

      const sy = window.scrollY || window.pageYOffset || 0;
      const docH = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const progress = Math.max(0, Math.min(1, sy / docH));
      if (navEl) {
        navEl.style.setProperty("--scroll-p", progress.toFixed(4));
        navEl.classList.toggle("is-scrolled", sy > 18);
      }
      if (heroEl && !reduced) {
        heroEl.style.setProperty("--hero-p", Math.min(1, sy / 520).toFixed(4));
      }

      // Reveal fallback for fast jumps / anchor scrolls
      const fold = window.innerHeight - 12;
      reveals.forEach((el) => {
        if (el.getAttribute("data-revealed") === "true") return;
        const top = el.getBoundingClientRect().top;
        if (top <= fold) el.setAttribute("data-revealed", "true");
      });

      // Active landing nav link spy
      let activeId = spyIds[0];
      const probe = 150;
      spyIds.forEach((id) => {
        const sec = document.getElementById(id);
        if (sec && sec.getBoundingClientRect().top <= probe) activeId = id;
      });
      $$(".landing-link[data-scroll]").forEach((link) => {
        link.classList.toggle("is-active", sy > 80 && link.dataset.scroll === activeId);
      });

      // Scrollytelling trace active step based on proximity to upper-mid viewport
      const steps = $$("#trace-steps .trace-step[data-trace-step]");
      if (steps.length) {
        const targetY = window.innerHeight * 0.42;
        let bestIdx = activeTraceStep;
        let bestDist = Infinity;
        steps.forEach((step, idx) => {
          const r = step.getBoundingClientRect();
          const mid = r.top + r.height * 0.5;
          const dist = Math.abs(mid - targetY);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = idx;
          }
        });
        if (bestIdx !== activeTraceStep) setTraceStage(bestIdx);
      }
    };

    const scheduleScroll = () => {
      if (scrollPending) return;
      scrollPending = true;
      requestAnimationFrame(updateScroll);
    };

    window.addEventListener("scroll", scheduleScroll, { passive: true });
    window.addEventListener("resize", scheduleScroll, { passive: true });
    setTraceStage(0);
    updateScroll();
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
