Submission Header: Problem 1 – High-Precision Bond Pricing Engine
Candidate Name: [Full Name]
Institution & Roll Identifier: [College Name | Roll Number]
GitHub Repository Link: https://github.com/xyushman/Challenge
Target Commit Hash: 2a5d7768a14e66111b0bf19f62d4c1f7f5d05634

## 1. Problem Definition

Build a production-grade engine that prices fixed-income instruments with auditable precision across real market conventions. It must ingest term sheets and curves, support clean/dirty pricing, yield solving, bootstrapping, risk and portfolios, and run end to end with one command under three minutes.

## 2. Solution Approach with usecase

An analyst opens the console, loads the sample book or enters a term sheet, chooses a source (zero curve, yield or market clean price), and clicks Price. The engine validates conventions, builds the schedule and cash flows, discounts them, and returns clean/dirty price, accrued interest, yield, duration, convexity, DV01 and a dated cash-flow table. Portfolio, Scenarios and Curve Lab expose book aggregates, parallel shocks and pillar edits.

Trade-offs: exact rational arithmetic for calendars and day counts but float64 in the discount loop; a hand-written solver instead of QuantLib/SciPy to keep the runtime hermetic; one stateless engine shared by HTTP, CLI and CSV.

## 3. User Interface Design

A single-page console with no CDN or build step: hand-written HTML, CSS, inline SVG and vanilla JavaScript. Views cover the console, portfolio, scenario ladder, curve editor and API reference. Accessible labels and a dark visual system keep dense data legible. Charts render engine output; nothing is hardcoded.

## 4. System Architecture & Technical Approach

Hexagonal layers: pure domain (schedule, day count, cash flow, curve, pricing, risk), application services, and adapters (FastAPI, CSV, CLI). Price is

P = Σ CF_i / (1 + y/f)^(w + k_i),

where w is the remaining fraction of the current coupon period and k_i the offset from the settlement period. Curve mode discounts with exp(-z(t)·t) on an ACT/365F grid; par inputs bootstrap sequentially. Duration, convexity and DV01 are analytic, with DV01 cross-checked by a ±1 bp reprice. A safeguarded Newton solver with a finite bracket and bisection fallback guarantees convergence. Schedule and cash-flow construction run once per instrument and thread through every stage, removing nine redundant schedule builds per price.

## 5. Invariants, Concurrency & Edge Conditions

Guaranteed: clean = dirty − accrued; yield round-trip ≤ 1e-12; par prices at 100; zero-coupon matches the closed form; price decreases monotonically with yield; analytic and numerical DV01 agree to 1e-7 relative; flows reconcile to dirty price. The engine is stateless and request-isolated; shared state is one atomic counter. Tests cover EOM rules, short/long stubs, leap days, zero coupons, odd first periods, unsorted/duplicate pillars, negative-yield brackets, unknown calendars/columns, non-finite inputs and API/CLI/CSV parity. 91 tests (unit, Hypothesis, golden, adversarial, integration) pass; ruff and mypy are clean.

## 6. Empirical Benchmarks & Performance Metrics

Environment: Windows 11, Intel i7-13650HX (14 cores/20 threads), Python 3.12.16, single process, no GPU. Synthetic book: 20,000 seeded INR bonds, 2–30 years, four conventions, flat curve. After removing repeated schedule builds and tightening the solver start: p50 677 µs, p95 2.55 ms, p99 4.14 ms, 1,068 bonds/s (18.7 s for 20,000), 6.0× faster than the first profile. The 12-bond sample prices in 3.3 ms in Docker. Cold build 22.9 s, default run 1.4 s, well inside three minutes.

## 7. Trade-Off Analysis & Scalability Limits

Pure Python with Decimal/Fraction buys auditability and exact convention math at the cost of throughput; float64 is confined to analytics. The single-node in-memory design is simple and deterministic but shares no caches across processes. At 10× (200,000 bonds) the bottlenecks are schedule/flow construction, Decimal-to-float conversion and Python call overhead in the discount loop. Remediation: cache schedules by term-sheet hash, vectorise discounting with NumPy, shard across processes, stream CSV, and move the hot loop to PyO3/Rust if needed.

## 8. AI Assistance Audit Log

Tools: the OpenCode coding agent (Big Pickle) for scaffolding, implementation, test generation, profiling and review; Python, uv, ruff, mypy and pytest as deterministic local tooling. No AI runs at request time.

Real incident: the agent assigned each cash flow's discount exponent from its position in the filtered future-flow list. That is only correct on a coupon date. For a mid-period settlement the first flow got exponent w instead of w + 1 and every later flow shifted one period, so prices were wrong wherever a coupon had accrued. The cash-flow reconciliation property test and par-bond golden test exposed it. Diagnosis: exponents belong to the payment schedule, not the filtered list. Fix: locate the settlement period in the full schedule, count periods forward from that index and add w; off-schedule amortisation falls back to an ACT/365F fraction. A second incident — comparing analytic yield DV01 with a zero-curve bump — showed a fictitious gap until numerical DV01 was redefined as a ±1 bp yield reprice, with a separate curve DV01.
