Submission Header: Problem 1 – High-Precision Bond Pricing Engine
Candidate Name: Ayushman Gupta
Institution & Roll Identifier: VIT Bhopal University | 23BAI11059
GitHub Repository Link: https://github.com/xyushman/Challenge
Target Commit Hash: ae7b15f4586552112c34d2d5546ddd3c9dfc8878

## 1. Problem Definition

Build a deterministic, high-throughput engine that prices fixed-income instruments with auditable precision across real market conventions. It must ingest term sheets and yield curves, support clean/dirty pricing, yield solving, par bootstrapping, risk metrics, portfolio scenarios, and primary-issuance elasticity, and run end to end with one command under three minutes.

## 2. Solution Approach with usecase

An analyst loads the sample INR book or edits a term sheet, chooses a valuation source (zero/par curve with `linear_zero` or `log_df` interpolation, street yield, or clean price), and inspects clean/dirty price, accrued interest, YTM, duration, convexity, DV01, dated cash flows, and live mathematical invariant checks. Portfolio, Scenarios, and Primary Issuance tabs expose book aggregates, parallel shocks, and a spread-driven order-book simulator solving the minimum clearing spread for a target issue size.

Trade-offs: exact rational (`Fraction`/`Decimal`) math for schedules, coupons, and day counts paired with `float64` discounting; a safeguarded hand-written solver over external C++ runtime dependencies for portability; stateless execution across HTTP, CLI, and CSV.

## 3. User Interface Design

A React 19, TypeScript, Tailwind CSS v4, and Motion single-page application in `frontend/` (with KaTeX formula rendering and a light/dark glassmorphic theme), compiled via Vite into committed `frontend/dist` and served by FastAPI (Docker image + Vercel static CDN), with `src/yubi_bond/web/` retained as a zero-build fallback. Views cover Landing, Pricing Console, Curve Lab (`zero`/`par`, `linear_zero`/`log_df`), 12-bond Portfolio, Shock Ladder, and Issuance Book-Building. All figures derive directly from live API responses.

## 4. System Architecture & Technical Approach

Hexagonal layers: pure domain (`schedule`, `daycount`, `cashflow`, `curve`, `pricing`, `risk`, `elasticity`), application services, and adapters (`FastAPI`, `CSV`, `CLI`). Street yield mode discounts each flow with $(1+y/f)^{-(w+k_i)}$. Curve mode supports `zero` or `par` inputs (configurable `par_frequency`, including semi-annual G-Secs) with `linear_zero` or `log_df` (piecewise-constant forward rates) interpolation and $DF(t)=\exp(-z(t)t)$. Schedules are cached via bounded `lru_cache(maxsize=2048)` over immutable term-sheet keys. Risk computes analytic duration/convexity/DV01, ±1 bp numerical DV01 cross-checks, and key-rate contributions. Primary-issuance spread elasticity (`SpreadDemandCurve`) consumes `price_bond` in the service layer without touching pricing math.

## 5. Invariants, Concurrency & Edge Conditions

Verified invariants: $P_{\text{dirty}}-P_{\text{clean}}=AI$; YTM round-trip $\le 10^{-10}$; par and semi-annual par bootstrap match par; zero-coupon matches closed form; `log_df` produces constant intra-segment forwards; price is strictly monotone in yield; analytic vs ±1 bp DV01 agree; flows sum to dirty price; bit-identical checksums across sequential and `ProcessPoolExecutor` multi-worker runs. Tests cover EOM, short/long stubs, leap days, zero coupons, amortization, bad inputs, and HTTP/CLI/CSV parity (`160` tests passing, 90% total and 95% domain coverage; `ruff` and `mypy --strict` clean). A golden test re-prices `sample/bonds.csv` against committed `sample/expected.json`.

## 6. Empirical Benchmarks & Performance Metrics

Environment: Windows 11, i7-13650HX (14C/20T), 23.7 GB RAM, Python 3.12.16, 20,000 seeded INR bonds (2-30y, four conventions, benchmark curve). Throughput at 1/2/4/8 workers: `4,226.4 / 6,730.4 / 9,818.9 / 11,344.8 bonds/s`; single-worker p50 `163.0 us`, p95 `617.4 us`, p99 `1,053.0 us`. A 10x 200,000-bond run measured `9,746.1 bonds/s` on 4 workers (`20.52 s`) and `14,683.6 bonds/s` on 8 (`13.62 s`), with identical checksums (`2022835.674706`, `20229148.265581`). Cache hit rate is `5.75%` warm and `4.75%` cold; throughput is unchanged, so caching is within-bond reuse, not a cross-book speedup. Reports: `w1`, `w2`, `w4`, `w8`, `w1-cold`, `w4-10x`, `w8-10x` under `benchmarks/`. Container: clean-clone build `40.7 s` + run `1.03 s`; repeat no-cache rebuilds `13.8-25.1 s` + run `1.14-1.39 s`, all under 180 s.

## 7. Trade-Off Analysis & Scalability Limits

Pure Python with `Decimal`/`Fraction` maximizes auditability at the cost of per-bond Python object overhead. Single-worker throughput is `4.2k bonds/s`; multi-process sharding reaches `11.3k` at 8 workers and `14.7k` on a 10x book, with efficiency falling to 34% as result serialization and IPC dominate. Next steps: vectorized NumPy discounting, PyO3 batch kernels, or chunked CSV/Arrow streaming.

## 8. AI Assistance Audit Log

Tools: OpenCode and Antigravity AI agents alongside deterministic local checks (`pytest`, `Hypothesis`, `ruff`, `mypy --strict`). No AI executes at runtime.

Incidents & fixes:
1. Initial agent pricing assigned discount exponents from filtered future cash-flow indices (`w, w+1, ...`), mispricing mid-period zero/amortising bonds when coupons had already accrued; caught by cash-flow reconciliation property tests and fixed by indexing exponents against the full `TermSheet` schedule.
2. Initial React dashboard type mappings read `scenarios.shocks`/`pnl` instead of backend `columns`/`delta`/`delta_pct`, leaving the Scenarios view empty until schema alignment and API/UI verification caught and fixed the mismatch.
3. Early UI code used native `<select>` controls, which rendered unstyled OS menus over the dark console; replaced with a themed, keyboard-accessible `SelectMenu` after browser review. The full log is in `docs/ai-log.md`.
4. Browser review found a hardcoded `$` on an INR portfolio KPI; replaced with currency-aware formatting (`₹`, `INR` face) and re-captured the screenshots.
