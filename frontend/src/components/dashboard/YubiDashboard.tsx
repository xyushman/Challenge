import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import {
  Activity,
  ArrowLeft,
  BarChart3,
  Briefcase,
  Calculator,
  Check,
  ExternalLink,
  Moon,
  Search,
  Sun,
} from "lucide-react";
import { CurveSparkline } from "@/components/landing/LandingPage";
import { SelectMenu } from "@/components/ui/select-menu";
import emblemDark from "@/assets/logo-emblem-dark.png";
import emblemLight from "@/assets/logo-emblem-light.png";
import wordmarkDark from "@/assets/logo-wordmark-dark.png";
import wordmarkLight from "@/assets/logo-wordmark-light.png";
import { apiFetch } from "@/lib/api";
import {
  DEFAULT_BOND,
  type BondPayload,
  type CurvePreviewResponse,
  type IssuanceResponse,
  type MetaResponse,
  type PortfolioBookResponse,
  type PriceResponse,
  type ScenariosResponse,
} from "@/types/yubi";

export type DashboardTab = "console" | "portfolio" | "scenarios";

interface YubiDashboardProps {
  tab: DashboardTab;
  theme: "light" | "dark";
  onChangeTab: (tab: DashboardTab) => void;
  onToggleTheme: () => void;
  onBackLanding: () => void;
}

const TABS: { id: DashboardTab; label: string; icon: typeof Calculator }[] = [
  { id: "console", label: "Console", icon: Calculator },
  { id: "portfolio", label: "Portfolio", icon: Briefcase },
  { id: "scenarios", label: "Scenarios", icon: Activity },
];

export default function YubiDashboard({
  tab,
  theme,
  onChangeTab,
  onToggleTheme,
  onBackLanding,
}: YubiDashboardProps) {
  const dark = theme === "dark";
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [samples, setSamples] = useState<BondPayload[]>([DEFAULT_BOND]);
  const [bond, setBond] = useState<BondPayload>(DEFAULT_BOND);
  const [settlement, setSettlement] = useState(() => new Date().toISOString().slice(0, 10));
  const [source, setSource] = useState<"curve" | "yield" | "price">("curve");
  const [spreadBp, setSpreadBp] = useState(0);
  const [yieldInput, setYieldInput] = useState(7.15);
  const [cleanInput, setCleanInput] = useState(99.5);
  const [pricing, setPricing] = useState<PriceResponse | null>(null);
  const [pricingBusy, setPricingBusy] = useState(false);
  const [priceErr, setPriceErr] = useState<string | null>(null);

  const [book, setBook] = useState<PortfolioBookResponse | null>(null);
  const [pfQuery, setPfQuery] = useState("");
  const [scenarios, setScenarios] = useState<ScenariosResponse | null>(null);
  const [curveInterp, setCurveInterp] = useState<"linear_zero" | "log_df">("linear_zero");
  const [curveKind, setCurveKind] = useState<"zero" | "par">("zero");
  const [curvePreview, setCurvePreview] = useState<CurvePreviewResponse | null>(null);

  const [targetSize, setTargetSize] = useState(1000);
  const [refSpreadBp, setRefSpreadBp] = useState(75);
  const [spreadElasticity, setSpreadElasticity] = useState(1.4);
  const [issuance, setIssuance] = useState<IssuanceResponse | null>(null);
  const [issuanceBusy, setIssuanceBusy] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([
      apiFetch<MetaResponse>("/api/meta").catch(() => null),
      apiFetch<{ bonds: BondPayload[] }>("/api/demo/instruments").catch(() => null),
      apiFetch<PortfolioBookResponse>("/api/demo").catch(() => null),
      apiFetch<ScenariosResponse>("/api/demo/scenarios").catch(() => null),
    ]).then(([m, inst, demoBook, demoScen]) => {
      if (!active) return;
      if (m) setMeta(m);
      if (inst?.bonds?.length) setSamples(inst.bonds);
      if (demoBook) {
        setBook(demoBook);
        if (demoBook.as_of) setSettlement(demoBook.as_of);
      }
      if (demoScen) setScenarios(demoScen);
    });
    return () => {
      active = false;
    };
  }, []);

  const runPrice = async (targetBond = bond, interp = curveInterp, kind = curveKind) => {
    setPricingBusy(true);
    setPriceErr(null);
    try {
      const payload: Record<string, unknown> = {
        bond: targetBond,
        settlement,
        include_sensitivity: true,
      };
      if (source === "curve") {
        payload.spread = spreadBp / 10000;
        if (meta?.curve.points?.length) {
          payload.curve = {
            points: meta.curve.points,
            kind,
            label: meta.curve.label,
            interp,
            par_frequency: kind === "par" ? 2 : 1,
          };
        }
      }
      if (source === "yield") payload.yield_rate = yieldInput / 100;
      if (source === "price") payload.clean_price = cleanInput;
      const res = await apiFetch<PriceResponse>("/api/price", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setPricing(res);
    } catch (e) {
      setPriceErr(e instanceof Error ? e.message : "Failed to price bond");
    } finally {
      setPricingBusy(false);
    }
  };

  useEffect(() => {
    if (!meta?.curve.points?.length) return;
    apiFetch<CurvePreviewResponse>("/api/curve", {
      method: "POST",
      body: JSON.stringify({
        points: meta.curve.points,
        kind: curveKind,
        label: meta.curve.label,
        interp: curveInterp,
        par_frequency: curveKind === "par" ? 2 : 1,
      }),
    })
      .then((res) => setCurvePreview(res))
      .catch(() => null);
  }, [meta, curveInterp, curveKind]);

  const runIssuance = async (
    targetBond = bond,
    tSize = targetSize,
    rSpread = refSpreadBp,
    elast = spreadElasticity
  ) => {
    setIssuanceBusy(true);
    try {
      const res = await apiFetch<IssuanceResponse>("/api/issuance", {
        method: "POST",
        body: JSON.stringify({
          bond: targetBond,
          settlement,
          target_size: tSize,
          reference_spread_bp: rSpread,
          reference_demand: tSize * 1.25,
          elasticity: elast,
          model: "constant",
        }),
      });
      setIssuance(res);
    } catch {
      setIssuance(null);
    } finally {
      setIssuanceBusy(false);
    }
  };

  useEffect(() => {
    runPrice(bond);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, curveInterp, curveKind]);

  useEffect(() => {
    if (tab === "scenarios") {
      runIssuance(bond);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const filteredRows = useMemo(() => {
    const rows = book?.rows ?? [];
    const q = pfQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      `${r.isin} ${r.name ?? ""} ${r.issuer ?? ""} ${r.rating ?? ""}`.toLowerCase().includes(q)
    );
  }, [book, pfQuery]);

  const sampleOptions = useMemo(() => {
    const list = samples.map((s) => ({ value: s.isin, label: s.name || s.isin }));
    if (!list.some((option) => option.value === bond.isin)) {
      list.unshift({ value: bond.isin, label: bond.name || bond.isin });
    }
    return list;
  }, [samples, bond.isin, bond.name]);

  const glassPane = dark
    ? "bg-white/[0.055] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.085),0_24px_48px_-30px_rgba(0,0,0,0.72)] backdrop-blur-md"
    : "bg-white/60 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.86),0_24px_48px_-30px_rgba(28,60,82,0.28)] backdrop-blur-md";

  const glassInput = dark
    ? "w-full h-10 rounded-[14px] bg-white/[0.08] px-3.5 text-sm text-[#e8eef1] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.16)] focus:outline-none focus:ring-2 focus:ring-sky-400/50"
    : "w-full h-10 rounded-[14px] bg-white/75 px-3.5 text-sm text-[#14202a] shadow-[inset_0_0_0_1px_rgba(20,32,42,0.15)] focus:outline-none focus:ring-2 focus:ring-[#2a6f9a]/40";

  const bookCurrency = book?.rows[0]?.currency ?? "INR";
  const currencyPrefix = bookCurrency === "INR" ? "₹" : `${bookCurrency} `;

  const kpiCards =
    tab === "portfolio" && book
      ? [
        {
          label: "Market value",
          val: `${currencyPrefix}${Math.round(book.market_value).toLocaleString("en-US")}`,
          sub: `${bookCurrency} ${Math.round(book.total_face).toLocaleString("en-US")} face`,
          cls: "bg-[#a9d2f1] text-[#14202a]",
        },
        {
          label: "Weighted YTM",
          val: `${(book.weighted_ytm * 100).toFixed(3)}%`,
          sub: "MV-weighted",
          cls: "bg-[#a7e1ca] text-[#14202a]",
        },
        {
          label: "Mod. duration",
          val: `${book.weighted_mod_duration.toFixed(3)}y`,
          sub: "Book sensitivity",
          cls: "bg-[#f1e08f] text-[#14202a]",
        },
        {
          label: "Portfolio DV01",
          val: book.total_dv01.toFixed(2),
          sub: "Per 1bp shift",
          cls: "bg-[#f6b4a3] text-[#14202a]",
        },
        {
          label: "Avg clean price",
          val: book.weighted_clean.toFixed(3),
          sub: book.curve || "INR Benchmark",
          cls: "bg-[#1f4d6a] text-[#f3f7f8]",
        },
      ]
      : [
        {
          label: "Clean price",
          val: pricing ? pricing.clean_price.toFixed(4) : "—",
          sub: pricing ? `${pricing.currency} · ${pricing.settlement}` : "Valuation",
          cls: "bg-[#a9d2f1] text-[#14202a]",
        },
        {
          label: "Yield to maturity",
          val: pricing ? `${(pricing.yield * 100).toFixed(3)}%` : "—",
          sub: "Street annualized",
          cls: "bg-[#a7e1ca] text-[#14202a]",
        },
        {
          label: "Mod. duration",
          val: pricing ? `${pricing.mod_duration.toFixed(3)}y` : "—",
          sub: "First-order risk",
          cls: "bg-[#f1e08f] text-[#14202a]",
        },
        {
          label: "DV01 / 100",
          val: pricing ? pricing.dv01.toFixed(4) : "—",
          sub: "Parallel 1bp",
          cls: "bg-[#f6b4a3] text-[#14202a]",
        },
        {
          label: "Convexity",
          val: pricing ? pricing.convexity.toFixed(2) : "—",
          sub: pricing ? `${pricing.cashflows.length} future flows` : "Curvature",
          cls: "bg-[#1f4d6a] text-[#f3f7f8]",
        },
      ];

  return (
    <div
      className={`relative isolate min-h-screen overflow-x-clip transition-colors ${dark ? "bg-[#0c1216] text-[#e8eef1]" : "bg-[#e6ecef] text-[#14202a]"
        }`}
    >
      {/* Corbel ambient mesh backdrop */}
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden" aria-hidden="true">
        <div
          className="absolute -left-44 -top-56 h-[55vmax] w-[55vmax] rounded-full blur-[64px]"
          style={{
            background: dark
              ? "radial-gradient(closest-side, rgba(70,140,200,0.28), transparent)"
              : "radial-gradient(closest-side, #bcd9f2, transparent)",
          }}
        />
        <div
          className="absolute -bottom-64 -right-48 h-[62vmax] w-[62vmax] rounded-full blur-[64px]"
          style={{
            background: dark
              ? "radial-gradient(closest-side, rgba(46,160,128,0.22), transparent)"
              : "radial-gradient(closest-side, #bfe6d6, transparent)",
          }}
        />
        <div
          className="absolute -top-36 right-24 h-[40vmax] w-[40vmax] rounded-full blur-[64px]"
          style={{
            background: dark
              ? "radial-gradient(closest-side, rgba(230,120,95,0.14), transparent)"
              : "radial-gradient(closest-side, #f6cfc7, transparent)",
          }}
        />
      </div>

      {/* Corbel floating dark pill left dock */}
      <nav
        aria-label="Workspace dock"
        className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-full bg-[#14202a] p-1.5 text-[#f3f7f8] shadow-[0_20px_40px_-18px_rgba(10,20,30,0.5)] lg:bottom-auto lg:left-5 lg:top-1/2 lg:-translate-x-0 lg:-translate-y-1/2 lg:flex-col lg:p-2"
      >
        <button
          type="button"
          onClick={onBackLanding}
          title="Back to Landing (/)"
          aria-label="Back to Landing"
          className="group relative grid h-11 w-11 place-items-center rounded-full opacity-75 transition hover:bg-white/15 hover:opacity-100"
        >
          <ArrowLeft className="h-[18px] w-[18px]" />
          <span className="pointer-events-none absolute left-[calc(100%+14px)] hidden whitespace-nowrap rounded-xl bg-white px-2.5 py-1.5 text-xs font-semibold text-[#14202a] opacity-0 shadow-lg transition group-hover:opacity-100 lg:block">
            Landing (/)
          </span>
        </button>

        {TABS.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onChangeTab(item.id)}
              aria-current={active ? "page" : undefined}
              aria-label={item.label}
              className={`group relative grid h-11 w-11 place-items-center rounded-full transition ${active ? "bg-white/15 opacity-100" : "opacity-75 hover:bg-white/15 hover:opacity-100"
                }`}
            >
              <Icon className="h-[18px] w-[18px]" />
              {active && (
                <span className="absolute bottom-1 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-[#a7e1ca] lg:bottom-auto lg:left-auto lg:right-1 lg:top-1/2 lg:-translate-y-1/2 lg:translate-x-0" />
              )}
              <span className="pointer-events-none absolute left-[calc(100%+14px)] hidden whitespace-nowrap rounded-xl bg-white px-2.5 py-1.5 text-xs font-semibold text-[#14202a] opacity-0 shadow-lg transition group-hover:opacity-100 lg:block">
                {item.label}
              </span>
            </button>
          );
        })}

        <span className="mx-1 h-5 w-px bg-white/15 lg:my-1 lg:h-px lg:w-6" aria-hidden="true" />

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label="Toggle theme"
          className="group relative grid h-11 w-11 place-items-center rounded-full opacity-75 transition hover:bg-white/15 hover:opacity-100"
        >
          {dark ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
          <span className="pointer-events-none absolute left-[calc(100%+14px)] hidden whitespace-nowrap rounded-xl bg-white px-2.5 py-1.5 text-xs font-semibold text-[#14202a] opacity-0 shadow-lg transition group-hover:opacity-100 lg:block">
            {dark ? "Light theme" : "Dark theme"}
          </span>
        </button>

        <a
          href="/api/docs"
          target="_blank"
          rel="noreferrer noopener"
          aria-label="OpenAPI Swagger"
          className="group relative hidden h-11 w-11 place-items-center rounded-full opacity-75 transition hover:bg-white/15 hover:opacity-100 lg:grid"
        >
          <ExternalLink className="h-[18px] w-[18px]" />
          <span className="pointer-events-none absolute left-[calc(100%+14px)] hidden whitespace-nowrap rounded-xl bg-white px-2.5 py-1.5 text-xs font-semibold text-[#14202a] opacity-0 shadow-lg transition group-hover:opacity-100 lg:block">
            OpenAPI Swagger
          </span>
        </a>
      </nav>

      {/* Main container */}
      <div className="mx-auto max-w-[100rem] px-4 pb-24 pt-5 sm:px-6 lg:pb-12 lg:pl-[104px] lg:pr-8">
        {/* Top bar */}
        <header className="mb-6 flex flex-wrap items-center justify-between gap-2 sm:gap-4">
          <button
            type="button"
            onClick={onBackLanding}
            aria-label="Back to Yubi Bond Engine home"
            className="flex min-w-0 max-w-full items-center gap-2 text-left sm:gap-3"
          >
            <img
              src={dark ? emblemDark : emblemLight}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="h-8 w-auto shrink-0 select-none sm:h-9"
            />
            <div className="flex min-w-0 flex-col items-start gap-1 sm:gap-1.5">
              <img
                src={dark ? wordmarkDark : wordmarkLight}
                alt=""
                aria-hidden="true"
                draggable={false}
                className="h-[18px] w-auto shrink-0 select-none sm:h-[22px]"
              />
              <div className="hidden truncate text-[11px] leading-none tracking-[0.01em] opacity-60 sm:block">
                Fixed income workspace · INR benchmark
              </div>
            </div>
          </button>

          {/* Centered Corbel Pill Tabs */}
          <div className={`hidden items-center gap-1 rounded-full p-1 lg:flex ${glassPane}`}>
            {TABS.map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onChangeTab(t.id)}
                  className={`rounded-full px-4 py-2 text-[13.5px] font-semibold transition ${active
                      ? dark
                        ? "bg-[#e8eef1] text-[#0f171c]"
                        : "bg-[#14202a] text-[#f3f7f8]"
                      : "opacity-70 hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10"
                    }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="ml-auto flex items-center gap-2 sm:gap-2.5">
            <div
              className="inline-flex h-9 items-center gap-2 rounded-full bg-[#a7e1ca] px-1.5 text-xs font-semibold text-[#14202a] sm:px-3.5"
              title="Engine live"
            >
              <span className="h-2 w-2 animate-pulse rounded-full bg-[#1b5e4a]" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">Engine live</span>
            </div>
            <button
              type="button"
              onClick={() => runPrice(bond)}
              disabled={pricingBusy}
              className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition sm:px-4 ${dark ? "bg-[#e8eef1] text-[#0f171c]" : "bg-[#14202a] text-[#f3f7f8]"
                }`}
            >
              <Check className="h-3.5 w-3.5" />
              <span>{pricingBusy ? "Pricing…" : "Run pricing"}</span>
            </button>
          </div>
        </header>

        {/* Corbel Pastel KPI Strip */}
        <section aria-label="Key metrics" className="grid grid-cols-2 gap-3.5 md:grid-cols-5">
          {kpiCards.map((k, i) => (
            <motion.article
              key={k.label}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: i * 0.05 }}
              whileHover={{ y: -3 }}
              className={`rounded-[22px] p-5 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.42),0_20px_40px_-28px_rgba(20,40,56,0.35)] ${k.cls} ${i === 4 ? "col-span-2 md:col-span-1" : ""
                }`}
            >
              <div className="text-[12.5px] font-semibold opacity-75">{k.label}</div>
              <div className="mt-2 font-mono text-[24px] font-semibold leading-tight tracking-tight">{k.val}</div>
              <div className="mt-1.5 text-xs opacity-70">{k.sub}</div>
            </motion.article>
          ))}
        </section>

        {/* Console Tab */}
        {tab === "console" && (
          <div className="mt-4 grid gap-4 lg:grid-cols-[390px_minmax(0,1fr)]">
            <section className={`rounded-[22px] p-5 ${glassPane}`}>
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider opacity-60">Term sheet</div>
                  <h2 className="text-base font-semibold">Instrument</h2>
                </div>
                <SelectMenu
                  aria-label="Load sample bond"
                  compact
                  dark={dark}
                  className="max-w-[180px]"
                  value={bond.isin}
                  options={sampleOptions}
                  onChange={(isin) => {
                    const found = samples.find((s) => s.isin === isin);
                    if (found) {
                      setBond(found);
                      runPrice(found);
                    }
                  }}
                />
              </div>

              <div className="grid gap-3">
                <div className="grid grid-cols-2 gap-2.5">
                  <label className="grid gap-1 text-xs">
                    <span className="font-semibold opacity-70">ISIN</span>
                    <input
                      className={glassInput}
                      value={bond.isin}
                      onChange={(e) => setBond({ ...bond, isin: e.target.value })}
                    />
                  </label>
                  <label className="grid gap-1 text-xs">
                    <span className="font-semibold opacity-70">Coupon %</span>
                    <input
                      type="number"
                      step="0.01"
                      className={glassInput}
                      value={(bond.coupon_rate * 100).toFixed(2)}
                      onChange={(e) => setBond({ ...bond, coupon_rate: Number(e.target.value) / 100 })}
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="grid gap-1 text-xs">
                    <span className="font-semibold opacity-70">Settlement</span>
                    <input
                      type="date"
                      className={glassInput}
                      value={settlement}
                      onChange={(e) => setSettlement(e.target.value)}
                    />
                  </label>
                  <label className="grid gap-1 text-xs">
                    <span className="font-semibold opacity-70">Maturity</span>
                    <input
                      type="date"
                      className={glassInput}
                      value={bond.maturity_date}
                      onChange={(e) => setBond({ ...bond, maturity_date: e.target.value })}
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="grid gap-1 text-xs">
                    <span className="font-semibold opacity-70">Day count</span>
                    <SelectMenu
                      aria-label="Day count convention"
                      dark={dark}
                      value={bond.day_count}
                      options={(meta?.day_counts ?? [bond.day_count]).map((dc) => ({ value: dc, label: dc }))}
                      onChange={(day_count) => setBond({ ...bond, day_count })}
                    />
                  </div>
                  <div className="grid gap-1 text-xs">
                    <span className="font-semibold opacity-70">Frequency</span>
                    <SelectMenu
                      aria-label="Coupon frequency"
                      dark={dark}
                      value={String(bond.frequency)}
                      options={[
                        { value: "1", label: "Annual" },
                        { value: "2", label: "Semi-annual" },
                        { value: "4", label: "Quarterly" },
                        { value: "12", label: "Monthly" },
                      ]}
                      onChange={(frequency) => setBond({ ...bond, frequency: Number(frequency) })}
                    />
                  </div>
                </div>

                <div className="pt-1">
                  <div className="mb-1.5 text-xs font-semibold opacity-70">Quote source</div>
                  <div className="grid grid-cols-3 rounded-full bg-black/5 p-1 dark:bg-white/10">
                    {(["curve", "yield", "price"] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setSource(s)}
                        className={`rounded-full py-1.5 text-xs font-semibold capitalize transition ${source === s
                            ? dark
                              ? "bg-white/20 text-white"
                              : "bg-white text-[#14202a] shadow-xs"
                            : "opacity-65 hover:opacity-100"
                          }`}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>

                {source === "curve" && (
                  <label className="grid gap-1 text-xs">
                    <span className="font-semibold opacity-70">Z-Spread (bps)</span>
                    <input
                      type="number"
                      className={glassInput}
                      value={spreadBp}
                      onChange={(e) => setSpreadBp(Number(e.target.value))}
                    />
                  </label>
                )}
                {source === "yield" && (
                  <label className="grid gap-1 text-xs">
                    <span className="font-semibold opacity-70">Street Yield %</span>
                    <input
                      type="number"
                      step="0.01"
                      className={glassInput}
                      value={yieldInput}
                      onChange={(e) => setYieldInput(Number(e.target.value))}
                    />
                  </label>
                )}
                {source === "price" && (
                  <label className="grid gap-1 text-xs">
                    <span className="font-semibold opacity-70">Clean Quote</span>
                    <input
                      type="number"
                      step="0.01"
                      className={glassInput}
                      value={cleanInput}
                      onChange={(e) => setCleanInput(Number(e.target.value))}
                    />
                  </label>
                )}

                {priceErr && (
                  <div className="rounded-xl bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
                    {priceErr}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => runPrice(bond)}
                  className={`mt-1 h-10 w-full rounded-full text-sm font-semibold transition ${dark ? "bg-[#e8eef1] text-[#0f171c]" : "bg-[#14202a] text-[#f3f7f8]"
                    }`}
                >
                  {pricingBusy ? "Calculating…" : "Price instrument"}
                </button>
              </div>
            </section>

            <div className="grid gap-4">
              <section className={`rounded-[22px] p-5 ${glassPane}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider opacity-60">
                      Active curve &amp; valuation
                    </div>
                    <h2 className="text-base font-semibold">
                      {pricing ? `${pricing.isin} · Dirty ${pricing.dirty_price.toFixed(4)} · Accrued ${pricing.accrued.toFixed(4)}` : "Zero curve"}
                    </h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCurveKind(curveKind === "zero" ? "par" : "zero")}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${dark ? "bg-white/10 hover:bg-white/20" : "bg-black/5 hover:bg-black/10"
                        }`}
                    >
                      {curveKind === "zero" ? "Zero input" : "Par (2x bootstrap)"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCurveInterp(curveInterp === "linear_zero" ? "log_df" : "linear_zero")}
                      className="rounded-full bg-[#d6e8f5] px-2.5 py-1 text-[11px] font-semibold text-[#1d5578] transition hover:opacity-90"
                    >
                      {curveInterp === "linear_zero" ? "Linear zero" : "Log-DF (flat fwd)"}
                    </button>
                  </div>
                </div>
                <div className="mt-3">
                  <CurveSparkline points={curvePreview?.points ?? meta?.curve.points ?? []} dark={dark} />
                </div>
                {pricing?.invariants && (
                  <div className="mt-3 grid grid-cols-3 gap-2 border-t border-black/5 pt-3 text-[11px] dark:border-white/5">
                    <div>
                      <span className="block opacity-60">|Dirty − (Clean+Acc)|</span>
                      <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                        {pricing.invariants.clean_accrued_gap.toExponential(1)}
                      </span>
                    </div>
                    <div>
                      <span className="block opacity-60">|YTM round-trip|</span>
                      <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                        {pricing.invariants.roundtrip_dirty_gap.toExponential(1)}
                      </span>
                    </div>
                    <div>
                      <span className="block opacity-60">|Analytic vs ±1bp DV01|</span>
                      <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                        {pricing.invariants.dv01_relative_error.toExponential(1)}
                      </span>
                    </div>
                  </div>
                )}
              </section>

              <section className={`overflow-hidden rounded-[22px] ${glassPane}`}>
                <div className="flex items-center justify-between px-5 pt-4 pb-3">
                  <h2 className="text-base font-semibold">Payment schedule</h2>
                  <span className="text-xs opacity-65">
                    {pricing ? `${pricing.cashflows.length} cash flows` : "—"}
                  </span>
                </div>
                <div className="max-h-[260px] overflow-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="bg-black/[0.03] text-[11px] uppercase tracking-wider opacity-65 dark:bg-white/[0.04]">
                      <tr>
                        <th className="px-5 py-2.5 font-semibold">Payment date</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Coupon</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Principal</th>
                        <th className="px-3 py-2.5 text-right font-semibold">DF</th>
                        <th className="px-5 py-2.5 text-right font-semibold">PV</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(pricing?.cashflows ?? []).map((cf) => (
                        <tr
                          key={cf.payment_date}
                          className="border-t border-black/5 transition hover:bg-white/40 dark:border-white/5 dark:hover:bg-white/5"
                        >
                          <td className="px-5 py-2.5 font-mono">{cf.payment_date}</td>
                          <td className="px-3 py-2.5 text-right font-mono">{cf.coupon.toFixed(4)}</td>
                          <td className="px-3 py-2.5 text-right font-mono">{cf.principal.toFixed(2)}</td>
                          <td className="px-3 py-2.5 text-right font-mono">{cf.discount_factor.toFixed(5)}</td>
                          <td className="px-5 py-2.5 text-right font-mono font-semibold">{cf.present_value.toFixed(4)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          </div>
        )}

        {/* Portfolio Tab */}
        {tab === "portfolio" && (
          <section className={`mt-4 overflow-hidden rounded-[22px] ${glassPane}`}>
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
              <div>
                <h2 className="text-base font-semibold">12-instrument INR desk book</h2>
                <p className="text-xs opacity-65">Click any row to load into the Pricing Console</p>
              </div>
              <label className="relative w-full max-w-xs">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 opacity-50" />
                <input
                  value={pfQuery}
                  onChange={(e) => setPfQuery(e.target.value)}
                  placeholder="Filter ISIN, issuer, rating…"
                  className={`${glassInput} rounded-full pl-9`}
                />
              </label>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead className="bg-black/[0.03] text-xs opacity-70 dark:bg-white/[0.04]">
                  <tr>
                    <th className="px-5 py-2.5 font-semibold">Instrument</th>
                    <th className="px-3 py-2.5 font-semibold">Rating</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Clean</th>
                    <th className="px-3 py-2.5 text-right font-semibold">YTM</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Mod. dur</th>
                    <th className="px-3 py-2.5 text-right font-semibold">DV01</th>
                    <th className="px-5 py-2.5 text-right font-semibold">Market value</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((row) => (
                    <tr
                      key={row.isin}
                      onClick={() => {
                        const found = samples.find((s) => s.isin === row.isin);
                        if (found) {
                          setBond(found);
                          runPrice(found);
                          onChangeTab("console");
                        }
                      }}
                      className="cursor-pointer border-t border-black/5 transition hover:bg-white/45 dark:border-white/5 dark:hover:bg-white/5"
                    >
                      <td className="px-5 py-3">
                        <div className="font-semibold">{row.name || row.isin}</div>
                        <div className="font-mono text-[11px] opacity-60">{row.isin}</div>
                      </td>
                      <td className="px-3 py-3 font-semibold">{row.rating || "NR"}</td>
                      <td className="px-3 py-3 text-right font-mono">{row.clean_price.toFixed(3)}</td>
                      <td className="px-3 py-3 text-right font-mono">{(row.yield * 100).toFixed(3)}%</td>
                      <td className="px-3 py-3 text-right font-mono">{row.mod_duration.toFixed(3)}</td>
                      <td className="px-3 py-3 text-right font-mono">{row.dv01.toFixed(4)}</td>
                      <td className="px-5 py-3 text-right font-mono font-semibold">
                        {row.market_value.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Scenarios & Primary Issuance Tab */}
        {tab === "scenarios" && (
          <div className="mt-4 grid gap-4">
            <section className={`rounded-[22px] p-5 ${glassPane}`}>
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold">Parallel curve shock ladder</h2>
                  <p className="text-xs opacity-65">
                    Instantaneous portfolio P&amp;L across ±100 bp parallel shifts
                    {scenarios ? ` · Base MV ${Math.round(scenarios.base_market_value).toLocaleString("en-US")}` : ""}
                  </p>
                </div>
                <BarChart3 className="h-5 w-5 opacity-60" />
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                {(scenarios?.columns ?? []).map((sh) => {
                  const up = sh.delta >= 0;
                  return (
                    <div
                      key={sh.shock_bp}
                      className={`rounded-2xl p-4 ${sh.shock_bp === 0
                          ? "bg-[#a9d2f1] text-[#14202a]"
                          : up
                            ? "bg-[#a7e1ca]/85 text-[#14202a]"
                            : "bg-[#f6b4a3]/85 text-[#14202a]"
                        }`}
                    >
                      <div className="text-xs font-semibold opacity-75">
                        {sh.shock_bp > 0 ? `+${sh.shock_bp} bp` : `${sh.shock_bp} bp`}
                      </div>
                      <div className="mt-1 font-mono text-xl font-semibold">
                        {sh.delta >= 0 ? "+" : ""}
                        {sh.delta.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                      </div>
                      <div className="mt-1 text-xs opacity-75">
                        MV {sh.market_value.toLocaleString("en-US", { maximumFractionDigits: 0 })} ({sh.delta_pct >= 0 ? "+" : ""}{sh.delta_pct.toFixed(2)}%)
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className={`rounded-[22px] p-5 ${glassPane}`}>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider opacity-60">
                    Price elasticity overlay
                  </div>
                  <h2 className="text-base font-semibold">Primary issuance book-building ({bond.name || bond.isin})</h2>
                </div>
                {issuance && (
                  <div className="flex flex-wrap gap-2 text-xs font-semibold">
                    <span className="rounded-full bg-[#a7e1ca] px-3 py-1 text-[#14202a]">
                      Clearing +{issuance.clearing_spread_bp.toFixed(1)} bp
                    </span>
                    <span className="rounded-full bg-[#a9d2f1] px-3 py-1 text-[#14202a]">
                      Clean {issuance.clearing_clean_price.toFixed(3)} · Yield {(issuance.clearing_yield * 100).toFixed(3)}%
                    </span>
                  </div>
                )}
              </div>

              <div className="mb-4 grid gap-3 sm:grid-cols-4">
                <label className="grid gap-1 text-xs">
                  <span className="font-semibold opacity-70">Target size (Cr)</span>
                  <input
                    type="number"
                    className={glassInput}
                    value={targetSize}
                    onChange={(e) => setTargetSize(Math.max(10, Number(e.target.value)))}
                  />
                </label>
                <label className="grid gap-1 text-xs">
                  <span className="font-semibold opacity-70">Ref spread (bp)</span>
                  <input
                    type="number"
                    className={glassInput}
                    value={refSpreadBp}
                    onChange={(e) => setRefSpreadBp(Math.max(5, Number(e.target.value)))}
                  />
                </label>
                <label className="grid gap-1 text-xs">
                  <span className="font-semibold opacity-70">Spread elasticity</span>
                  <input
                    type="number"
                    step="0.1"
                    className={glassInput}
                    value={spreadElasticity}
                    onChange={(e) => setSpreadElasticity(Math.max(0.1, Number(e.target.value)))}
                  />
                </label>
                <div className="flex items-end">
                  <button
                    type="button"
                    disabled={issuanceBusy}
                    onClick={() => runIssuance(bond, targetSize, refSpreadBp, spreadElasticity)}
                    className={`h-10 w-full rounded-full text-xs font-semibold transition ${dark ? "bg-[#e8eef1] text-[#0f171c]" : "bg-[#14202a] text-[#f3f7f8]"
                      }`}
                  >
                    {issuanceBusy ? "Simulating…" : "Solve clearing spread"}
                  </button>
                </div>
              </div>

              {issuance && (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="bg-black/[0.03] text-[11px] uppercase tracking-wider opacity-65 dark:bg-white/[0.04]">
                      <tr>
                        <th className="px-4 py-2 font-semibold">Spread</th>
                        <th className="px-3 py-2 text-right font-semibold">Clean</th>
                        <th className="px-3 py-2 text-right font-semibold">All-in YTM</th>
                        <th className="px-3 py-2 text-right font-semibold">Book demand</th>
                        <th className="px-3 py-2 text-right font-semibold">Cover</th>
                        <th className="px-4 py-2 text-right font-semibold">Proceeds</th>
                      </tr>
                    </thead>
                    <tbody>
                      {issuance.ladder.map((row) => (
                        <tr
                          key={row.spread_bp}
                          className="border-t border-black/5 dark:border-white/5"
                        >
                          <td className="px-4 py-2 font-mono font-semibold">+{row.spread_bp} bp</td>
                          <td className="px-3 py-2 text-right font-mono">{row.clean_price.toFixed(3)}</td>
                          <td className="px-3 py-2 text-right font-mono">{(row.yield * 100).toFixed(3)}%</td>
                          <td className="px-3 py-2 text-right font-mono">{row.demand.toFixed(1)} Cr</td>
                          <td
                            className={`px-3 py-2 text-right font-mono font-semibold ${row.subscription_x >= 1
                                ? "text-emerald-700 dark:text-emerald-300"
                                : "text-rose-700 dark:text-rose-300"
                              }`}
                          >
                            {row.subscription_x.toFixed(2)}×
                          </td>
                          <td className="px-4 py-2 text-right font-mono">{row.proceeds.toFixed(1)} Cr</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
