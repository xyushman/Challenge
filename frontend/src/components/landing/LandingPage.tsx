import { useEffect, useRef, useState } from "react";
import { AnimatePresence, animate, motion } from "motion/react";
import {
  ArrowRight,
  ArrowUpRight,
  Briefcase,
  Check,
  Layers,
  Moon,
  ShieldCheck,
  Sun,
  TrendingUp,
} from "lucide-react";
import { GooeyButton } from "@/components/ui/gooey-button";
import { Latex } from "@/components/ui/latex";
import emblemDark from "@/assets/logo-emblem-dark.png";
import emblemLight from "@/assets/logo-emblem-light.png";
import wordmarkDark from "@/assets/logo-wordmark-dark.png";
import wordmarkLight from "@/assets/logo-wordmark-light.png";
import { apiFetch } from "@/lib/api";
import {
  DEFAULT_BOND,
  type BondPayload,
  type CurvePoint,
  type MetaResponse,
  type PortfolioBookResponse,
  type PriceResponse,
} from "@/types/yubi";

interface LandingPageProps {
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onOpenDashboard: (tab?: "console" | "portfolio" | "scenarios") => void;
}

const EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

export function CurveSparkline({ points, dark }: { points: CurvePoint[]; dark: boolean }) {
  if (!points.length) {
    return (
      <div className="flex h-[150px] items-center justify-center rounded-2xl border border-dashed border-black/10 text-xs opacity-60 dark:border-white/10">
        Loading benchmark curve…
      </div>
    );
  }
  const minT = Math.min(...points.map((p) => p.tenor));
  const maxT = Math.max(...points.map((p) => p.tenor));
  const minR = Math.min(...points.map((p) => p.rate)) * 0.96;
  const maxR = Math.max(...points.map((p) => p.rate)) * 1.04;
  const W = 520;
  const H = 160;
  const padX = 20;
  const padY = 16;
  const coords = points.map((p) => {
    const x = padX + ((p.tenor - minT) / Math.max(0.01, maxT - minT)) * (W - padX * 2);
    const y = H - padY - ((p.rate - minR) / Math.max(0.0001, maxR - minR)) * (H - padY * 2);
    return { x, y, tenor: p.tenor, rate: p.rate };
  });
  const path = coords.map((c, i) => `${i === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(" ");
  const area = `${path} L ${coords[coords.length - 1]!.x.toFixed(1)} ${H - padY} L ${coords[0]!.x.toFixed(1)} ${H - padY} Z`;
  const stroke = dark ? "#79b6e3" : "#1f4d6a";

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-[150px] w-full overflow-visible" role="img" aria-label="INR benchmark zero curve">
      <defs>
        <linearGradient id="landing-curve-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.26" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0.25, 0.5, 0.75].map((f) => (
        <line
          key={f}
          x1={padX}
          x2={W - padX}
          y1={padY + f * (H - padY * 2)}
          y2={padY + f * (H - padY * 2)}
          stroke={dark ? "rgba(255,255,255,0.08)" : "rgba(20,32,42,0.08)"}
          strokeDasharray="4 4"
        />
      ))}
      <path d={area} fill="url(#landing-curve-fill)" />
      <path d={path} fill="none" stroke={stroke} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
      {coords.map((c) => (
        <circle
          key={c.tenor}
          cx={c.x}
          cy={c.y}
          r={3.5}
          fill={dark ? "#172129" : "#ffffff"}
          stroke={stroke}
          strokeWidth={2}
        >
          <title>{`${c.tenor}Y: ${(c.rate * 100).toFixed(2)}%`}</title>
        </circle>
      ))}
    </svg>
  );
}

const PULSES = [
  { left: "calc(50% - 378px)", dur: "5.2s", delay: "0.2s" },
  { left: "calc(50% - 162px)", dur: "6.1s", delay: "1.4s" },
  { left: "calc(50% + 162px)", dur: "4.9s", delay: "0.8s" },
  { left: "calc(50% + 378px)", dur: "5.8s", delay: "2.1s" },
];

export default function LandingPage({ theme, onToggleTheme, onOpenDashboard }: LandingPageProps) {
  const dark = theme === "dark";
  const [auditOn, setAuditOn] = useState(false);
  const [hasClickedSite, setHasClickedSite] = useState(false);
  const [wavePhase, setWavePhase] = useState<"mono" | "wave" | "clear">("mono");
  const overlayRef = useRef<HTMLDivElement>(null);
  const waveAnimRef = useRef<ReturnType<typeof animate> | null>(null);
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [bonds, setBonds] = useState<BondPayload[]>([DEFAULT_BOND]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [previewPrice, setPreviewPrice] = useState<PriceResponse | null>(null);
  const [book, setBook] = useState<PortfolioBookResponse | null>(null);

  const revealColorFrom = (x: number, y: number) => {
    waveAnimRef.current?.stop();
    setAuditOn(true);
    setHasClickedSite(true);
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setWavePhase("clear");
      return;
    }
    setWavePhase("wave");
    const endR = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    ) + 220;
    requestAnimationFrame(() => {
      const el = overlayRef.current;
      if (!el) {
        setWavePhase("clear");
        return;
      }
      el.style.setProperty("--wx", `${x}px`);
      el.style.setProperty("--wy", `${y}px`);
      el.style.setProperty("--r0", "0px");
      el.style.setProperty("--r1", "0px");
      waveAnimRef.current = animate(0, endR, {
        duration: 0.72,
        ease: EXPO,
        onUpdate: (r) => {
          el.style.setProperty("--r0", `${Math.max(0, r - 180)}px`);
          el.style.setProperty("--r1", `${r}px`);
        },
        onComplete: () => setWavePhase("clear"),
      });
    });
  };

  const turnOffToMono = () => {
    waveAnimRef.current?.stop();
    setAuditOn(false);
    setHasClickedSite(true);
    setWavePhase("mono");
  };

  useEffect(() => () => waveAnimRef.current?.stop(), []);

  useEffect(() => {
    let active = true;
    Promise.all([
      apiFetch<MetaResponse>("/api/meta").catch(() => null),
      apiFetch<{ bonds: BondPayload[] }>("/api/demo/instruments").catch(() => null),
      apiFetch<PortfolioBookResponse>("/api/demo?as_of=2026-12-05").catch(() => null),
    ]).then(([m, inst, demoBook]) => {
      if (!active) return;
      if (m) setMeta(m);
      if (inst?.bonds?.length) setBonds(inst.bonds.slice(0, 4));
      if (demoBook) setBook(demoBook);
    });
    return () => {
      active = false;
    };
  }, []);

  const currentBond = bonds[selectedIdx] ?? DEFAULT_BOND;

  useEffect(() => {
    let active = true;
    apiFetch<PriceResponse>("/api/price", {
      method: "POST",
      body: JSON.stringify({ bond: currentBond, settlement: "2026-12-05", include_sensitivity: false }),
    })
      .then((res) => {
        if (active) setPreviewPrice(res);
      })
      .catch(() => {
        /* fallback gracefully when API server isn't running */
      });
    return () => {
      active = false;
    };
  }, [currentBond]);

  const glassPane = dark
    ? "bg-white/[0.055] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.085),0_24px_48px_-30px_rgba(0,0,0,0.72)] backdrop-blur-md"
    : "bg-white/62 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.86),0_24px_48px_-30px_rgba(28,60,82,0.28)] backdrop-blur-md";

  return (
    <div
      onClick={(e) => {
        if (!hasClickedSite && !auditOn) {
          revealColorFrom(e.clientX, e.clientY);
        }
      }}
      className={`relative isolate min-h-screen overflow-x-clip transition-colors ${
        dark ? "bg-[#0c1216] text-[#e8eef1]" : "bg-[#e6ecef] text-[#14202a]"
      }`}
    >
      {/* Monochrome-to-color overlay: grey when toggle is OFF, radial wave reveal on click */}
      {wavePhase !== "clear" && (
        <div
          ref={overlayRef}
          data-state={wavePhase}
          aria-hidden="true"
          className="cv-mono-overlay"
        />
      )}
      {/* Corbel ambient mesh backdrop */}
      <div className="pointer-events-none fixed inset-0 -z-20 overflow-hidden" aria-hidden="true">
        <div
          className="absolute -left-44 -top-56 h-[56vmax] w-[56vmax] rounded-full blur-[68px]"
          style={{
            background: dark
              ? "radial-gradient(closest-side, rgba(70,140,200,0.28), transparent)"
              : "radial-gradient(closest-side, #bcd9f2, transparent)",
          }}
        />
        <div
          className="absolute -bottom-64 -right-48 h-[62vmax] w-[62vmax] rounded-full blur-[68px]"
          style={{
            background: dark
              ? "radial-gradient(closest-side, rgba(46,160,128,0.22), transparent)"
              : "radial-gradient(closest-side, #bfe6d6, transparent)",
          }}
        />
        <div
          className="absolute -top-36 right-24 h-[42vmax] w-[42vmax] rounded-full blur-[68px]"
          style={{
            background: dark
              ? "radial-gradient(closest-side, rgba(230,120,95,0.14), transparent)"
              : "radial-gradient(closest-side, #f6cfc7, transparent)",
          }}
        />
      </div>

      {/* Provably-style vertical architectural grid + falling light pulses */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[860px] overflow-hidden"
        style={{ ["--cv-line" as string]: dark ? "rgba(255,255,255,0.06)" : "rgba(20,32,42,0.065)" }}
        aria-hidden="true"
      >
        <div className="cv-grid" />
        <div className="cv-pulses">
          {PULSES.map((p, i) => (
            <span
              key={i}
              className="cv-pulse"
              style={{
                left: p.left,
                ["--pulse-dur" as string]: p.dur,
                ["--pulse-delay" as string]: p.delay,
              }}
            />
          ))}
        </div>
      </div>

      {/* Provably 3-column centered navbar + Corbel glass pill styling */}
      <header className="relative z-30">
        <nav
          aria-label="Primary"
          className="mx-auto grid h-20 max-w-7xl grid-cols-[1fr_auto_1fr] items-center px-5 sm:px-8"
        >
          {/* Left links */}
          <div className="hidden items-center gap-1 lg:flex">
            {[
              ["#architecture", "Architecture"],
              ["#live-book", "Desk Book"],
            ].map(([href, label]) => (
              <a
                key={href}
                href={href}
                className="rounded-full px-3.5 py-2 text-[13.5px] font-semibold opacity-70 transition hover:bg-white/60 hover:opacity-100 dark:hover:bg-white/10"
              >
                {label}
              </a>
            ))}
            <button
              type="button"
              onClick={() => onOpenDashboard("portfolio")}
              className="rounded-full px-3.5 py-2 text-[13.5px] font-semibold opacity-70 transition hover:bg-white/60 hover:opacity-100 dark:hover:bg-white/10"
            >
              Portfolio
            </button>
          </div>

          <div className="justify-self-start lg:hidden">
            <button
              type="button"
              onClick={() => onOpenDashboard("console")}
              className={`inline-flex h-9 items-center rounded-full px-3.5 text-xs font-semibold ${glassPane}`}
            >
              Console
            </button>
          </div>

          {/* Center Brand */}
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
            className="flex items-center justify-self-center"
          >
            <img
              src={dark ? wordmarkDark : wordmarkLight}
              alt="Yubi Bond"
              draggable={false}
              className="hidden h-6 w-auto select-none sm:block"
            />
            <img
              src={dark ? emblemDark : emblemLight}
              alt="Yubi Bond"
              draggable={false}
              className="h-8 w-auto select-none sm:hidden"
            />
          </a>

          {/* Right controls */}
          <div className="flex items-center justify-self-end gap-2.5">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle theme"
              className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition ${glassPane}`}
            >
              {dark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{dark ? "Light" : "Dark"}</span>
            </button>

            <GooeyButton
              size="sm"
              onClick={() => onOpenDashboard("console")}
              style={
                {
                  "--gooey-bg": dark ? "#79b6e3" : "#14202a",
                  "--gooey-bg-hover": dark ? "#a9d2f1" : "#1f4d6a",
                  "--gooey-ink": dark ? "#0f171c" : "#f3f7f8",
                } as React.CSSProperties
              }
            >
              <span>Open dashboard</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </GooeyButton>
          </div>
        </nav>
      </header>

      <main className="mx-auto max-w-7xl px-5 pb-20 sm:px-8">
        {/* Provably-style Centered Hero Stage + Corbel Floating Pastel Cards */}
        <section className="relative pt-8 pb-10 lg:pt-12 lg:pb-16">
          <div className="relative mx-auto flex max-w-4xl flex-col items-center text-center">
            {/* Eyebrow badge */}
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: EXPO }}
              className={`inline-flex items-center gap-2 rounded-full py-1.5 pl-2 pr-3.5 text-[11px] font-semibold uppercase tracking-[0.2em] ${glassPane}`}
            >
              <span className="grid h-4 w-4 place-items-center rounded-full bg-[#1f4d6a] text-white">
                <Check className="h-2.5 w-2.5" strokeWidth={3} />
              </span>
              <span>Deterministic Fixed-Income Core</span>
            </motion.div>

            {/* Giant Provably-inspired 3-line display headline with interactive inline pill toggle */}
            <h1 className="mt-6 text-[clamp(44px,7vw,92px)] font-bold leading-[0.94] tracking-[-0.045em]">
              <motion.span
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: 0.05, ease: EXPO }}
                className="block"
              >
                Bond pricing
              </motion.span>
              <motion.span
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: 0.12, ease: EXPO }}
                className="relative inline-flex items-center justify-center"
              >
                <span>built to be</span>
                <button
                  type="button"
                  onClick={() => onOpenDashboard("console")}
                  aria-label="Open pricing console"
                  className="ml-3 hidden h-11 w-11 place-items-center rounded-full bg-[#14202a] text-[#f3f7f8] shadow-lg transition hover:-translate-y-0.5 hover:bg-[#1f4d6a] sm:inline-grid dark:bg-[#e8eef1] dark:text-[#0f171c]"
                >
                  <ArrowUpRight className="h-5 w-5" />
                </button>
              </motion.span>
              <motion.span
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: 0.19, ease: EXPO }}
                className="mt-1 block whitespace-nowrap text-[1.16em] leading-[0.9] tracking-[-0.05em]"
              >
                <span className="relative inline-flex items-center">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={auditOn}
                    aria-label="Toggle color and audit mode"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (auditOn) {
                        turnOffToMono();
                      } else {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const cx = e.clientX || rect.left + rect.width / 2;
                        const cy = e.clientY || rect.top + rect.height / 2;
                        revealColorFrom(cx, cy);
                      }
                    }}
                    className="cv-inline-toggle"
                  >
                    <span className="cv-inline-toggle-track" />
                    <span className="cv-inline-toggle-knob" />
                  </button>
                  <span className="pointer-events-none absolute -top-5 left-2 hidden rounded-full bg-white/80 px-2 py-0.5 text-[10px] font-semibold tracking-normal text-[#4c5a65] shadow-xs sm:block dark:bg-white/10 dark:text-slate-300">
                    {auditOn ? "Color ON" : "Click anywhere"}
                  </span>
                </span>
                <span>{auditOn ? "Auditable" : "Instant"}</span>
              </motion.span>
            </h1>

            <motion.p
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.25, ease: EXPO }}
              className="mt-6 max-w-xl text-pretty text-[15.5px] leading-relaxed opacity-75 sm:text-[17px]"
            >
              {auditOn ? (
                <>
                  Every accrual fraction, par-curve bootstrap, and clean-price round-trip reconciles to{" "}
                  <Latex math="1 \times 10^{-10}" className="mx-0.5 align-baseline" /> tolerance before reaching the
                  float boundary.
                </>
              ) : (
                "Instant parallel curve shocks, street-yield solving, and 12-instrument portfolio DV01 ladders served by one stateless FastAPI engine."
              )}
            </motion.p>

            {/* Primary GooeyButton + Secondary Corbel Pill CTA */}
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.32, ease: EXPO }}
              className="mt-8 flex flex-wrap items-center justify-center gap-3.5"
            >
              <GooeyButton
                onClick={() => onOpenDashboard("console")}
                style={
                  {
                    "--gooey-bg": dark ? "#79b6e3" : "#14202a",
                    "--gooey-bg-hover": dark ? "#a9d2f1" : "#1f4d6a",
                    "--gooey-ink": dark ? "#0f171c" : "#f3f7f8",
                  } as React.CSSProperties
                }
              >
                <span>Launch pricing dashboard</span>
                <ArrowRight className="h-4 w-4" />
              </GooeyButton>

              <button
                type="button"
                onClick={() => onOpenDashboard("portfolio")}
                className={`inline-flex h-[44px] items-center gap-2 rounded-full px-5 text-[13.5px] font-semibold transition hover:-translate-y-0.5 ${glassPane}`}
              >
                <Briefcase className="h-4 w-4 text-[#2a6f9a] dark:text-[#79b6e3]" />
                <span>Inspect sample book</span>
              </button>
            </motion.div>
          </div>

          {/* 4 Corbel Pastel Floating Cards framing the Hero (responsive bento below on mobile, crisp 4-card strip on desktop) */}
          <div className="mt-12 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            {/* Tile 1: Sky */}
            <motion.button
              type="button"
              onClick={() => onOpenDashboard("console")}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 0.36, ease: EXPO }}
              whileHover={{ y: -4 }}
              className="rounded-[22px] bg-[#a9d2f1] p-5 text-left text-[#14202a] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.45),0_20px_40px_-28px_rgba(20,40,56,0.35)]"
            >
              <div className="flex items-center justify-between text-xs font-semibold opacity-75">
                <span>Live clean quote</span>
                <span className="rounded-full bg-white/55 px-2 py-0.5 text-[11px] font-bold">
                  {currentBond.rating || "AAA"}
                </span>
              </div>
              <div className="mt-2 font-mono text-[26px] font-semibold tracking-tight">
                {previewPrice ? previewPrice.clean_price.toFixed(4) : "—"}
              </div>
              <div className="mt-2 flex items-center justify-between border-t border-dashed border-black/15 pt-2.5 text-xs font-semibold opacity-75">
                <span className="truncate">{currentBond.name || currentBond.isin}</span>
                <span>{previewPrice ? `${(previewPrice.yield * 100).toFixed(2)}%` : "YTM"}</span>
              </div>
            </motion.button>

            {/* Tile 2: Mint */}
            <motion.button
              type="button"
              onClick={() => onOpenDashboard("portfolio")}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 0.43, ease: EXPO }}
              whileHover={{ y: -4 }}
              className="rounded-[22px] bg-[#a7e1ca] p-5 text-left text-[#14202a] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.45),0_20px_40px_-28px_rgba(20,40,56,0.35)]"
            >
              <div className="flex items-center justify-between text-xs font-semibold opacity-75">
                <span>Sample desk book</span>
                <span className="rounded-full bg-white/55 px-2 py-0.5 text-[11px] font-bold text-[#1b5e4a]">
                  12 bonds
                </span>
              </div>
              <div className="mt-2 font-mono text-[26px] font-semibold tracking-tight">
                {book ? `$${Math.round(book.market_value).toLocaleString("en-US")}` : "—"}
              </div>
              <div className="mt-2 flex items-center justify-between border-t border-dashed border-black/15 pt-2.5 text-xs font-semibold opacity-75">
                <span>Weighted YTM</span>
                <span>{book ? `${(book.weighted_ytm * 100).toFixed(2)}%` : "—"}</span>
              </div>
            </motion.button>

            {/* Tile 3: Lemon */}
            <motion.button
              type="button"
              onClick={() => onOpenDashboard("scenarios")}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 0.5, ease: EXPO }}
              whileHover={{ y: -4 }}
              className="rounded-[22px] bg-[#f1e08f] p-5 text-left text-[#14202a] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.45),0_20px_40px_-28px_rgba(20,40,56,0.35)]"
            >
              <div className="flex items-center justify-between text-xs font-semibold opacity-75">
                <span>Solver guarantee</span>
                <ShieldCheck className="h-4 w-4" />
              </div>
              <div className="mt-2 font-mono text-[26px] font-semibold tracking-tight">
                <Latex math="1 \times 10^{-10}" />
              </div>
              <div className="mt-2 flex items-center justify-between border-t border-dashed border-black/15 pt-2.5 text-xs font-semibold opacity-75">
                <span>Exact Fraction core</span>
                <span>{meta?.day_counts.length ?? 9} day counts</span>
              </div>
            </motion.button>

            {/* Tile 4: Coral */}
            <motion.button
              type="button"
              onClick={() => onOpenDashboard("console")}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 0.57, ease: EXPO }}
              whileHover={{ y: -4 }}
              className="rounded-[22px] bg-[#f6b4a3] p-5 text-left text-[#14202a] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.45),0_20px_40px_-28px_rgba(20,40,56,0.35)]"
            >
              <div className="flex items-center justify-between text-xs font-semibold opacity-75">
                <span>First-order DV01</span>
                <TrendingUp className="h-4 w-4" />
              </div>
              <div className="mt-2 font-mono text-[26px] font-semibold tracking-tight">
                {previewPrice ? previewPrice.dv01.toFixed(4) : "—"}
              </div>
              <div className="mt-2 flex items-center justify-between border-t border-dashed border-black/15 pt-2.5 text-xs font-semibold opacity-75">
                <span>Mod. duration</span>
                <span>{previewPrice ? <Latex math={`${previewPrice.mod_duration.toFixed(2)}\\,\\mathrm{y}`} /> : "—"}</span>
              </div>
            </motion.button>
          </div>
        </section>

        {/* Corbel Ocean Highlight + Frosted Glass Live Curve Workspace Preview */}
        <section id="live-book" className="mt-4 grid gap-4 lg:grid-cols-12">
          {/* Corbel Ocean Card (4 cols) */}
          <div className="flex flex-col justify-between rounded-[22px] bg-[#1f4d6a] p-6 text-[#f3f7f8] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.12),0_24px_48px_-30px_rgba(20,40,56,0.45)] lg:col-span-4">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold">
                <Layers className="h-3.5 w-3.5" />
                <span>Audit Invariants</span>
              </span>
              <h2 className="mt-4 text-2xl font-semibold leading-tight tracking-tight">
                Clean = Dirty − Accrued, strictly enforced.
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[#f3f7f8]/80">
                Inspect any shipped instrument live below, or jump straight into the dashboard to run curve shocks and CSV books.
              </p>
            </div>

            <div className="mt-6 grid gap-2 border-t border-white/15 pt-4 text-xs">
              {[
                ["Calendars", `${meta?.calendars.length ?? 5} market holiday sets`],
                ["Benchmark", meta?.curve.label ?? "INR Benchmark"],
                ["Round-trip", "< 1e-8 clean → yield → clean"],
              ].map(([k, v]) => (
                <div key={k} className="flex items-center justify-between">
                  <span className="text-[#f3f7f8]/70">{k}</span>
                  <span className="font-mono font-semibold">{v}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Frosted Glass Live Preview Pane (8 cols) */}
          <div className={`rounded-[22px] p-6 lg:col-span-8 ${glassPane}`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider opacity-60">
                  Interactive zero curve &amp; preview
                </p>
                <h3 className="text-lg font-semibold tracking-tight">
                  {currentBond.name || currentBond.isin}
                </h3>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {bonds.map((b, i) => (
                  <button
                    key={b.isin}
                    type="button"
                    onClick={() => setSelectedIdx(i)}
                    className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                      selectedIdx === i
                        ? dark
                          ? "bg-[#e8eef1] text-[#0f171c]"
                          : "bg-[#14202a] text-[#f3f7f8]"
                        : "bg-black/5 opacity-75 hover:opacity-100 dark:bg-white/10"
                    }`}
                  >
                    {b.name || b.isin}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4">
              <CurveSparkline points={meta?.curve.points ?? []} dark={dark} />
            </div>

            <AnimatePresence mode="wait">
              <motion.div
                key={currentBond.isin}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4"
              >
                {[
                  ["Clean price", previewPrice ? previewPrice.clean_price.toFixed(4) : "—"],
                  ["Dirty price", previewPrice ? previewPrice.dirty_price.toFixed(4) : "—"],
                  ["Accrued", previewPrice ? previewPrice.accrued.toFixed(4) : "—"],
                  ["Convexity", previewPrice ? previewPrice.convexity.toFixed(2) : "—"],
                ].map(([label, val]) => (
                  <div
                    key={label}
                    className="rounded-2xl bg-black/[0.04] px-3.5 py-2.5 dark:bg-white/[0.06]"
                  >
                    <div className="text-[11px] opacity-60">{label}</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold">{val}</div>
                  </div>
                ))}
              </motion.div>
            </AnimatePresence>
          </div>
        </section>

        {/* Architecture & Precision Pipeline in Corbel Frosted Glass */}
        <section id="architecture" className={`mt-4 rounded-[22px] p-6 ${glassPane}`}>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider opacity-60">Precision policy</p>
              <h2 className="mt-0.5 text-xl font-semibold tracking-tight">
                Exact rational arithmetic before the float boundary
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onOpenDashboard("console")}
              className="text-xs font-semibold text-[#2a6f9a] hover:underline dark:text-[#79b6e3]"
            >
              Inspect live cash flows →
            </button>
          </div>

          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["01", "datetime.date", "Unadjusted accrual grid; rolled payment dates"],
              ["02", "fractions.Fraction", "Exact day-count & quasi-period stub ratios"],
              ["03", "decimal.Decimal", "Coupons & principal (ROUND_HALF_EVEN)"],
            ].map(([step, title, desc]) => (
              <div
                key={step}
                className="rounded-[18px] bg-white/55 p-4 shadow-[inset_0_0_0_1px_rgba(20,32,42,0.07)] dark:bg-white/[0.05] dark:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]"
              >
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#d6e8f5] font-mono text-[11px] font-bold text-[#1d5578]">
                  {step}
                </span>
                <div className="mt-2.5 font-mono text-xs font-semibold">{title}</div>
                <p className="mt-1 text-xs leading-relaxed opacity-70">{desc}</p>
              </div>
            ))}
            <div className="rounded-[18px] bg-white/55 p-4 shadow-[inset_0_0_0_1px_rgba(20,32,42,0.07)] dark:bg-white/[0.05] dark:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]">
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#d6e8f5] font-mono text-[11px] font-bold text-[#1d5578]">
                04
              </span>
              <div className="mt-2.5 font-mono text-xs font-semibold">float64 solver</div>
              <p className="mt-1 text-xs leading-relaxed opacity-70">
                Bracketed Newton-bisection (<Latex math="1 \times 10^{-10}" className="align-baseline" /> tol)
              </p>
            </div>
          </div>
        </section>

        {/* Closing CTA */}
        <section className={`mt-4 flex flex-wrap items-center justify-between gap-6 rounded-[22px] p-7 ${glassPane}`}>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider opacity-60">Ready to inspect</p>
            <h2 className="mt-1 text-2xl font-semibold tracking-tight">
              Start pricing instruments or stress-testing a book.
            </h2>
            <p className="mt-1 text-sm opacity-70">
              Served cleanly at <code>/</code> with zero hash redirects.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <GooeyButton
              onClick={() => onOpenDashboard("console")}
              style={
                {
                  "--gooey-bg": dark ? "#79b6e3" : "#14202a",
                  "--gooey-bg-hover": dark ? "#a9d2f1" : "#1f4d6a",
                  "--gooey-ink": dark ? "#0f171c" : "#f3f7f8",
                } as React.CSSProperties
              }
            >
              <span>Open pricing dashboard</span>
              <ArrowRight className="h-4 w-4" />
            </GooeyButton>
            <a
              href="/api/docs"
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex h-[44px] items-center rounded-full bg-black/5 px-5 text-[13.5px] font-semibold transition hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/15"
            >
              OpenAPI Swagger
            </a>
          </div>
        </section>
      </main>
    </div>
  );
}
