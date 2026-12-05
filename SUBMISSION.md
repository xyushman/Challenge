Submission Header: Problem 1 – High-Precision Bond Pricing Engine
Candidate Name: Ayushman Gupta
Institution & Roll Identifier: VIT Bhopal University | 23BAI11059
GitHub Repository Link: https://github.com/xyushman/Challenge
Target Commit Hash: d18087377432a6c15a2b3f37a6ce01ec69e04fac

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

Verified invariants: $P_{\text{dirty}}-P_{\text{clean}}=AI$; YTM round-trip $\le 10^{-10}$; par and semi-annual par bootstrap match par; zero-coupon matches closed form; `log_df` produces constant intra-segment forwards; price is strictly monotone in yield; analytic vs ±1 bp DV01 agree; flows sum to dirty price; bit-identical checksums across sequential and `ProcessPoolExecutor` multi-worker runs. Tests cover EOM, short/long stubs, leap days, zero coupons, amortization, bad inputs, and HTTP/CLI/CSV parity (`160` tests passing, 90% total and 95% domain coverage; `ruff` and `mypy --strict` clean). A golden test re-prices `sample/bonds.csv` and asserts exact equality with the committed `sample/expected.json`.

## 6. Empirical Benchmarks & Performance Metrics

Environment: Windows 11, Intel Core i7-13650HX (14C/20T), 23.7 GB RAM, Python 3.12.16, 20,000 seeded INR bonds (2-30y, four conventions, benchmark curve). With schedule caching enabled: single-worker p50 `280.2 us`, p95 `1.067 ms`, p99 `1.830 ms`, throughput `2,494.4 bonds/s` (`8.02 s` wall); 4-worker `ProcessPoolExecutor` p50 `219.1 us`, p95 `935.1 us`, p99 `1,543.6 us`, throughput `8,782.0 bonds/s` (`2.28 s` wall, identical checksum `2022835.674706`). Cold single-worker baseline: `1,067.9 bonds/s` (p50 `677.3 us`). The raw reports are committed under `benchmarks/` (`w1.json`, `w4.json`, cold `latest.json`). Container: clean-clone build `40.7 s` + run `1.03 s`; final no-cache rebuild `13.8 s` + run `1.39 s`, all under 180 s.

## 7. Trade-Off Analysis & Scalability Limits

Pure Python with `Decimal`/`Fraction` maximizes auditability at the cost of per-bond Python object overhead. Schedule `lru_cache` accelerates repeated conventions 2.34× single-threaded and multi-process sharding scales to `8.78k bonds/s`. At 10× (200,000+ bonds) or cross-node bursts, `Decimal`-to-float conversion and IPC serialization dominate; next steps are vectorized NumPy discounting or PyO3 batch kernels plus chunked CSV/Arrow streaming.

## 8. AI Assistance Audit Log

Tools: OpenCode and Antigravity AI coding agents alongside deterministic local checks (`pytest`, `Hypothesis`, `ruff`, `mypy --strict`). No AI executes at runtime.

Incidents & fixes:
1. Initial agent pricing assigned discount exponents from filtered future cash-flow indices (`w, w+1, ...`), mispricing mid-period zero/amortising bonds when coupons had already accrued; caught by cash-flow reconciliation property tests and fixed by indexing exponents against the full `TermSheet` schedule.
2. Initial React dashboard type mappings read `scenarios.shocks`/`pnl` instead of backend `columns`/`delta`/`delta_pct`, leaving the Scenarios view empty until schema alignment and API/UI verification caught and fixed the mismatch.
3. Early UI code used native `<select>` controls, which rendered unstyled OS menus over the dark console; replaced with a themed, keyboard-accessible `SelectMenu` after browser review. The full log, including the first pricing defect, is in `docs/ai-log.md`.
4. Browser review found a hardcoded `$` on an INR portfolio KPI; replaced with currency-aware formatting (`₹`, `INR` face) and re-captured the screenshots.
