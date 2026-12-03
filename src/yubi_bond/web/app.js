/* ==========================================================================
   Yubi Bond Engine — console controller
   Vanilla JS, no build step, no external assets. Charts are hand-drawn SVG so
   the UI renders identically inside the hermetic container.
   ========================================================================== */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const nf = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

const state = {
  meta: null,
  curve: [],
  bond: null,
  result: null,
  source: "curve",
  view: "console",
  loaded: { portfolio: false, scenarios: false },
};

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

const fmt = (n, d = 2) =>
  n === null || n === undefined || Number.isNaN(n) ? "—" : Number(n).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (n, d = 3) => (n === null || n === undefined ? "—" : `${(Number(n) * 100).toFixed(d)}%`);
const money = (n) => (n === null || n === undefined ? "—" : nf0.format(n));

/* -------------------------------------------------------------------------
   Transport
   ------------------------------------------------------------------------- */
async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const text = await res.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = null; }
  if (!res.ok) {
    const message = payload?.error?.message || payload?.detail?.[0]?.msg || `Request failed (${res.status})`;
    throw new Error(message);
  }
  return payload;
}

function toast(message, ok = false) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.toggle("ok", ok);
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("show"), 3800);
}

/* -------------------------------------------------------------------------
   Boot
   ------------------------------------------------------------------------- */
async function boot() {
  setSettlementDefault();
  bindEvents();
  try {
    const meta = await api("/api/meta");
    state.meta = meta;
    state.curve = meta.curve.points.map((p) => ({ tenor: p.tenor, rate: p.rate }));
    hydrateControls(meta);
    renderDocs(meta);
    $("#engine-meta").textContent = `v${meta.version} · ${meta.day_counts.length} conventions`;
    $("#curve-sub").textContent = meta.curve.label;
    fillForm(DEFAULT_BOND);
    drawCurve($("#chart-curve"), state.curve, { height: 200 });
    await priceInstrument();
  } catch (err) {
    toast(err.message);
  }
}

function setSettlementDefault() {
  const today = new Date();
  const iso = today.toISOString().slice(0, 10);
  $("#f-settlement").value = iso;
}

function hydrateControls(meta) {
  const dc = $("#f-daycount");
  dc.innerHTML = meta.day_counts.map((c) => `<option value="${c}">${c}</option>`).join("");
  dc.value = DEFAULT_BOND.day_count;

  const cal = $("#f-calendar");
  cal.innerHTML = meta.calendars.map((c) => `<option value="${c}">${c}</option>`).join("");
  cal.value = "IN";

  const bdc = $("#f-bdc");
  bdc.innerHTML = meta.business_day_conventions
    .map((c) => `<option value="${c}">${c.replaceAll("_", " ")}</option>`)
    .join("");
  bdc.value = "modified_following";
}

function fillForm(bond) {
  $("#f-isin").value = bond.isin;
  $("#f-name").value = bond.name || "";
  $("#f-issuer").value = bond.issuer || "";
  $("#f-rating").value = bond.rating || "";
  $("#f-currency").value = bond.currency;
  $("#f-face").value = bond.face;
  $("#f-issue").value = bond.issue_date;
  $("#f-maturity").value = bond.maturity_date;
  $("#f-coupon").value = (bond.coupon_rate * 100).toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  $("#f-frequency").value = String(bond.frequency);
  $("#f-daycount").value = bond.day_count;
  $("#f-bdc").value = bond.business_day_convention;
  $("#f-calendar").value = bond.calendar;
  $("#f-lag").value = String(bond.settlement_lag);
  $("#f-eom").checked = Boolean(bond.eom);
  $("#bond-tag").textContent = bond.coupon_rate === 0 ? "Zero coupon" : "Vanilla";
}

function readBond() {
  return {
    isin: ($("#f-isin").value || "INE000000000").trim(),
    name: $("#f-name").value.trim(),
    issuer: $("#f-issuer").value.trim(),
    rating: $("#f-rating").value.trim(),
    currency: $("#f-currency").value,
    face: $("#f-face").value || "100",
    issue_date: $("#f-issue").value,
    maturity_date: $("#f-maturity").value,
    coupon_rate: (parseFloat($("#f-coupon").value || "0") / 100).toString(),
    frequency: parseInt($("#f-frequency").value, 10),
    day_count: $("#f-daycount").value,
    business_day_convention: $("#f-bdc").value,
    calendar: $("#f-calendar").value,
    settlement_lag: parseInt($("#f-lag").value, 10),
    eom: $("#f-eom").checked,
  };
}

/* -------------------------------------------------------------------------
   Events
   ------------------------------------------------------------------------- */
function bindEvents() {
  $("#nav").addEventListener("click", (event) => {
    const button = event.target.closest(".nav-item");
    if (button) switchView(button.dataset.view);
  });

  $("#source-seg").addEventListener("click", (event) => {
    const button = event.target.closest(".seg");
    if (!button) return;
    state.source = button.dataset.source;
    $$("#source-seg .seg").forEach((s) => s.classList.toggle("is-active", s === button));
    $("#wrap-yield").classList.toggle("hidden", state.source !== "yield");
    $("#wrap-price").classList.toggle("hidden", state.source !== "price");
    priceInstrument();
  });

  $("#bond-form").addEventListener("submit", (event) => {
    event.preventDefault();
    priceInstrument();
  });
  $("#btn-run").addEventListener("click", () => (state.view === "console" ? priceInstrument() : refreshView()));
  $("#btn-demo").addEventListener("click", () => switchView("portfolio"));
  $("#btn-apply-curve").addEventListener("click", applyCurve);
}

/* -------------------------------------------------------------------------
   Views
   ------------------------------------------------------------------------- */
const TITLES = {
  console: "Console",
  portfolio: "Portfolio",
  scenarios: "Scenarios",
  curve: "Curve Lab",
  docs: "API Docs",
};

function switchView(name) {
  state.view = name;
  $$(".nav-item").forEach((b) => b.classList.toggle("is-active", b.dataset.view === name));
  $$(".view").forEach((section) => section.classList.add("hidden"));
  $(`#view-${name}`).classList.remove("hidden");
  $("#view-title").textContent = TITLES[name] || name;
  refreshView();
}

function refreshView() {
  if (state.view === "portfolio") loadPortfolio();
  if (state.view === "scenarios") loadScenarios();
  if (state.view === "curve") renderCurveEditor();
}

/* -------------------------------------------------------------------------
   Pricing
   ------------------------------------------------------------------------- */
async function priceInstrument() {
  const bond = readBond();
  state.bond = bond;
  const body = {
    bond,
    settlement: $("#f-settlement").value || undefined,
    curve: { points: state.curve, kind: "zero", label: "Benchmark" },
    include_sensitivity: true,
  };
  if (state.source === "yield") body.yield_rate = parseFloat($("#f-yield").value || "7") / 100;
  if (state.source === "price") body.clean_price = parseFloat($("#f-price").value || "100");

  const buttons = ["#btn-price", "#btn-run"];
  buttons.forEach((sel) => { const b = $(sel); b.disabled = true; b.style.opacity = 0.6; });
  try {
    const result = await api("/api/price", { method: "POST", body: JSON.stringify(body) });
    state.result = result;
    renderPricing(result);
  } catch (err) {
    toast(err.message);
  } finally {
    buttons.forEach((sel) => { const b = $(sel); b.disabled = false; b.style.opacity = 1; });
  }
}

function renderPricing(r) {
  $("#hero-price").textContent = fmt(r.clean_price, 4);
  $("#hero-dirty").textContent = `dirty ${fmt(r.dirty_price, 4)}`;
  $("#hero-accrued").textContent = `accrued ${fmt(r.accrued, 4)}`;
  $("#val-mode").textContent = state.source.toUpperCase();
  $("#val-sub").textContent = `${r.isin} · settled ${r.settlement}`;

  const vsPar = r.clean_price - 100;
  const kpiData = [
    { label: "Clean price", value: fmt(r.clean_price, 3), unit: "", foot: chip(vsPar) + " vs par" },
    { label: "Yield to maturity", value: pct(r.yield, 3), unit: "", foot: "semi-annual street" },
    { label: "Modified duration", value: fmt(r.mod_duration, 3), unit: "y", foot: "per 1% yield" },
    { label: "DV01", value: fmt(r.dv01, 5), unit: "", foot: "per 100 face" },
    { label: "Accrued", value: fmt(r.accrued, 4), unit: r.currency, foot: `${r.cashflows.length} flows` },
  ];
  $("#kpis").innerHTML = kpiData
    .map(
      (k) => `<div class="kpi">
        <div class="kpi-label">${k.label}</div>
        <div class="kpi-value">${k.value}${k.unit ? `<span class="unit">${k.unit}</span>` : ""}</div>
        <div class="kpi-foot">${k.foot}</div>
      </div>`
    )
    .join("");

  $("#metrics").innerHTML = [
    ["Macaulay", `${fmt(r.mac_duration, 3)} y`],
    ["Convexity", fmt(r.convexity, 2)],
    ["Dirty price", fmt(r.dirty_price, 4)],
    ["Accrued", fmt(r.accrued, 4)],
  ]
    .map(
      ([label, value]) => `<div class="metric"><div class="metric-label">${label}</div><div class="metric-value">${value}</div></div>`
    )
    .join("");

  renderSensitivity(r);
  renderCashflows(r);
  if (state.curve.length) drawCurve($("#chart-curve"), state.curve, { height: 200, tag: r.curve });
  $("#curve-tag").textContent = `${state.curve.length} pillars`;
}

function chip(delta) {
  const dir = delta >= 0 ? "up" : "down";
  const sign = delta >= 0 ? "+" : "";
  return `<span class="chip ${dir}">${sign}${fmt(delta, 2)}</span>`;
}

function renderSensitivity(r) {
  const series = r.sensitivity && r.sensitivity.length ? r.sensitivity : [];
  const svg = $("#chart-sensitivity");
  if (!series.length) { svg.innerHTML = ""; return; }
  drawSeries(svg, series, {
    x: (p) => p.yield * 100,
    y: (p) => p.clean,
    height: 180,
    color: "#c8fa5e",
    markerX: r.yield * 100,
    markerY: r.clean_price,
    fill: true,
  });
}

function renderCashflows(r) {
  const flows = r.cashflows || [];
  $("#cf-count").textContent = `${flows.length} flows`;
  if (!flows.length) {
    $("#cf-body").innerHTML = `<tr><td colspan="6" class="empty">No remaining cash flows.</td></tr>`;
    return;
  }
  const maxPv = Math.max(...flows.map((f) => f.present_value), 1e-9);
  $("#cf-body").innerHTML = flows
    .map((f) => {
      const width = Math.max(2, (f.present_value / maxPv) * 100);
      return `<tr>
        <td>${f.date}</td>
        <td class="num">${f.coupon ? fmt(f.coupon, 4) : "—"}</td>
        <td class="num">${f.principal ? fmt(f.principal, 2) : "—"}</td>
        <td class="num">${fmt(f.discount_factor, 6)}</td>
        <td class="num">${fmt(f.present_value, 4)}</td>
        <td class="bar-cell"><div class="bar-track"><div class="bar-fill" style="width:${width}%"></div></div></td>
      </tr>`;
    })
    .join("");
}

/* -------------------------------------------------------------------------
   Charts
   ------------------------------------------------------------------------- */
function drawSeries(svg, points, opts) {
  const W = 520;
  const H = opts.height || 180;
  const pad = { t: 16, r: 14, b: 26, l: 46 };
  const xs = points.map(opts.x);
  const ys = points.map(opts.y);
  let xmin = Math.min(...xs), xmax = Math.max(...xs);
  let ymin = Math.min(...ys), ymax = Math.max(...ys);
  if (xmin === xmax) { xmin -= 1; xmax += 1; }
  if (ymin === ymax) { ymin -= 1; ymax += 1; }
  const spanY = (ymax - ymin) || 1;
  ymin -= spanY * 0.12;
  ymax += spanY * 0.12;

  const px = (v) => pad.l + ((v - xmin) / (xmax - xmin)) * (W - pad.l - pad.r);
  const py = (v) => H - pad.b - ((v - ymin) / (ymax - ymin)) * (H - pad.t - pad.b);

  const path = points.map((p, i) => `${i ? "L" : "M"}${px(opts.x(p)).toFixed(2)},${py(opts.y(p)).toFixed(2)}`).join(" ");
  const area = `${path} L${px(xmax).toFixed(2)},${H - pad.b} L${px(xmin).toFixed(2)},${H - pad.b} Z`;

  const gridCount = 4;
  let grid = "";
  for (let i = 0; i <= gridCount; i += 1) {
    const value = ymin + ((ymax - ymin) / gridCount) * i;
    const y = py(value);
    grid += `<line x1="${pad.l}" y1="${y.toFixed(1)}" x2="${W - pad.r}" y2="${y.toFixed(1)}" stroke="rgba(255,255,255,0.055)" stroke-width="1"/>`;
    grid += `<text x="${pad.l - 8}" y="${(y + 3).toFixed(1)}" fill="#5b6172" font-size="9" text-anchor="end" font-family="var(--mono)">${value.toFixed(1)}</text>`;
  }
  const ticks = 4;
  let xlabels = "";
  for (let i = 0; i <= ticks; i += 1) {
    const value = xmin + ((xmax - xmin) / ticks) * i;
    xlabels += `<text x="${px(value).toFixed(1)}" y="${H - 8}" fill="#5b6172" font-size="9" text-anchor="middle" font-family="var(--mono)">${value.toFixed(2)}</text>`;
  }

  let marker = "";
  if (
    Number.isFinite(opts.markerX) &&
    Number.isFinite(opts.markerY) &&
    opts.markerX !== undefined
  ) {
    const mx = px(opts.markerX).toFixed(2);
    const my = py(opts.markerY).toFixed(2);
    marker = `<circle cx="${mx}" cy="${my}" r="4.5" fill="#07080a" stroke="${opts.color}" stroke-width="2"/>
      <line x1="${mx}" y1="${pad.t}" x2="${mx}" y2="${H - pad.b}" stroke="${opts.color}" stroke-width="1" stroke-dasharray="3 4" opacity="0.35"/>`;
  }

  svg.innerHTML = `
    <defs>
      <linearGradient id="area-grad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${opts.color}" stop-opacity="0.28"/>
        <stop offset="1" stop-color="${opts.color}" stop-opacity="0"/>
      </linearGradient>
    </defs>
    ${grid}
    ${opts.fill ? `<path d="${area}" fill="url(#area-grad)"/>` : ""}
    <path d="${path}" fill="none" stroke="${opts.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    ${marker}
    ${xlabels}`;
}

function drawCurve(svg, points, opts = {}) {
  const sorted = [...points].sort((a, b) => a.tenor - b.tenor);
  const series = sorted.map((p) => ({ x: p.tenor, y: p.rate * 100 }));
  drawSeries(svg, series, {
    x: (p) => p.x,
    y: (p) => p.y,
    height: opts.height || 200,
    color: "#5eead4",
    fill: true,
  });
  // pillar dots
  const H = opts.height || 200;
  const W = 520;
  const pad = { t: 16, r: 14, b: 26, l: 46 };
  const xs = series.map((p) => p.x), ys = series.map((p) => p.y);
  let xmin = Math.min(...xs), xmax = Math.max(...xs);
  let ymin = Math.min(...ys), ymax = Math.max(...ys);
  const spanY = (ymax - ymin) || 1;
  ymin -= spanY * 0.12; ymax += spanY * 0.12;
  if (xmin === xmax) { xmin -= 1; xmax += 1; }
  const px = (v) => pad.l + ((v - xmin) / (xmax - xmin)) * (W - pad.l - pad.r);
  const py = (v) => H - pad.b - ((v - ymin) / (ymax - ymin)) * (H - pad.t - pad.b);
  const dots = series
    .map((p) => `<circle cx="${px(p.x).toFixed(1)}" cy="${py(p.y).toFixed(1)}" r="3" fill="#8b7cff"/>`)
    .join("");
  svg.insertAdjacentHTML("beforeend", dots);
}

/* -------------------------------------------------------------------------
   Portfolio
   ------------------------------------------------------------------------- */
async function loadPortfolio() {
  try {
    const book = await api("/api/demo");
    $("#pf-count").textContent = `${book.count} instruments`;
    $("#pf-kpis").innerHTML = [
      ["Market value", money(book.market_value), `${money(book.total_face)} face`],
      ["Weighted YTM", pct(book.weighted_ytm, 3), "book level"],
      ["Mod. duration", fmt(book.weighted_mod_duration, 3), "years"],
      ["Portfolio DV01", money(book.total_dv01), "per 1bp"],
      ["Weighted clean", fmt(book.weighted_clean, 3), book.curve],
    ]
      .map(
        ([label, value, foot]) => `<div class="kpi">
          <div class="kpi-label">${label}</div>
          <div class="kpi-value">${value}</div>
          <div class="kpi-foot">${foot}</div>
        </div>`
      )
      .join("");

    const rows = [...book.rows].sort((a, b) => b.market_value - a.market_value);
    const total = book.market_value || 1;
    $("#pf-body").innerHTML = rows
      .map((r) => {
        const weight = (r.market_value / total) * 100;
        return `<tr>
          <td><strong>${r.name}</strong><div style="color:var(--faint);font-size:11px">${r.isin}</div></td>
          <td><span class="tag">${r.rating || "—"}</span></td>
          <td class="num">${fmt(r.clean_price, 3)}</td>
          <td class="num">${pct(r.yield, 3)}</td>
          <td class="num">${fmt(r.mod_duration, 3)}</td>
          <td class="num">${fmt(r.dv01, 5)}</td>
          <td class="num">${money(r.market_value)}</td>
          <td class="bar-cell"><div class="bar-track"><div class="bar-fill" style="width:${Math.max(2, weight)}%"></div></div></td>
        </tr>`;
      })
      .join("");
  } catch (err) {
    toast(err.message);
  }
}

/* -------------------------------------------------------------------------
   Scenarios
   ------------------------------------------------------------------------- */
async function loadScenarios() {
  try {
    const data = await api("/api/demo/scenarios");
    $("#sc-base").textContent = `base ${money(data.base_market_value)}`;
    $("#sc-grid").innerHTML = data.columns
      .map((c) => {
        const dir = c.delta >= 0 ? "up" : "down";
        const sign = c.delta >= 0 ? "+" : "";
        return `<div class="sc-card">
          <div class="sc-shock">${c.shock_bp > 0 ? "+" : ""}${c.shock_bp.toFixed(0)} bp</div>
          <div class="sc-value">${money(c.market_value)}</div>
          <div class="sc-delta ${dir}">${sign}${money(c.delta)} · ${sign}${c.delta_pct.toFixed(3)}%</div>
        </div>`;
      })
      .join("");
    $("#sc-body").innerHTML = data.columns
      .map(
        (c) => `<tr>
          <td>${c.shock_bp > 0 ? "+" : ""}${c.shock_bp.toFixed(0)} bp</td>
          <td class="num">${money(c.market_value)}</td>
          <td class="num">${c.delta >= 0 ? "+" : ""}${money(c.delta)}</td>
          <td class="num">${c.delta_pct.toFixed(4)}%</td>
          <td class="num">${pct(c.weighted_ytm, 3)}</td>
        </tr>`
      )
      .join("");
  } catch (err) {
    toast(err.message);
  }
}

/* -------------------------------------------------------------------------
   Curve lab
   ------------------------------------------------------------------------- */
function renderCurveEditor() {
  $("#curve-editor").innerHTML = state.curve
    .map(
      (p, i) => `<div class="curve-row">
        <span class="tenor">${p.tenor.toFixed(2)}y</span>
        <input type="range" min="100" max="1200" step="5" value="${Math.round(p.rate * 10000)}" data-index="${i}" class="curve-range" />
        <span class="rate" id="rate-${i}">${(p.rate * 100).toFixed(3)}%</span>
      </div>`
    )
    .join("");

  $$(".curve-range").forEach((input) => {
    input.addEventListener("input", (event) => {
      const index = Number(event.target.dataset.index);
      const rate = Number(event.target.value) / 10000;
      state.curve[index].rate = rate;
      $(`#rate-${index}`).textContent = `${(rate * 100).toFixed(3)}%`;
      drawCurve($("#chart-curve-big"), state.curve, { height: 320 });
    });
  });
  drawCurve($("#chart-curve-big"), state.curve, { height: 320 });
  $("#cv-tag").textContent = `${state.curve.length} pillars`;
}

async function applyCurve() {
  toast("Curve applied to the console", true);
  switchView("console");
  await priceInstrument();
}

/* -------------------------------------------------------------------------
   Docs
   ------------------------------------------------------------------------- */
const ENDPOINTS = [
  ["GET", "/api/health", "Liveness, version and priced-instrument counter"],
  ["GET", "/api/meta", "Supported conventions, calendars and the benchmark curve"],
  ["POST", "/api/price", "Price one instrument from curve, yield or market price"],
  ["POST", "/api/batch", "Price a book and return aggregate risk"],
  ["POST", "/api/scenarios", "Reprice a book across a parallel shock ladder"],
  ["POST", "/api/demand", "Elasticity overlay: demand, revenue and optimal price"],
  ["GET", "/api/demo", "The shipped sample book, priced end to end"],
  ["GET", "/api/docs", "Interactive OpenAPI reference"],
];

function renderDocs(meta) {
  $("#api-list").innerHTML = ENDPOINTS.map(
    ([m, p, d]) => `<div class="api-item"><span class="api-method">${m}</span><span class="api-path">${p}</span><span class="api-desc">${d}</span></div>`
  ).join("");
  $("#convention-chips").innerHTML = meta.day_counts.map((c) => `<span class="chip">${c}</span>`).join("");
}

/* ------------------------------------------------------------------------- */
document.addEventListener("DOMContentLoaded", boot);
