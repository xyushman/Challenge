---
last_mapped_commit: e95acb348cd955e68ba895782e429e043b206293
last_mapped_at: 2026-12-03
---
<!-- refreshed: 2026-12-03 -->

# Architecture

**Analysis Date:** 2026-12-03

## System Overview

```text
┌─────────────────────────────────────────────────────────────────────┐
│                       Adapters & Presentation                        │
├──────────────────┬──────────────────┬──────────────────┬────────────┤
│   Web Console    │   FastAPI HTTP   │       CLI        │   CSV IO   │
│ `src/yubi_bond/  │ `src/yubi_bond/  │ `src/yubi_bond/  │ `src/yubi_ │
│   web/*`         │ adapters/api.py` │ adapters/cli.py` │ bond/adap  │
│                  │                  │                  │ ters/io_   │
│                  │                  │                  │ csv.py`    │
└────────┬─────────┴────────┬─────────┴────────┬─────────┴─────┬──────┘
         │                  │                  │               │
         │ fetch(/api/*)    ▼                  ▼               ▼
         └────────►┌──────────────────────────────────────────────────┐
                   │             Application Use Cases                │
                   │  `src/yubi_bond/app/service.py`                  │
                   │  `src/yubi_bond/app/synthetic.py`                │
                   │  `src/yubi_bond/config.py`                       │
                   └────────────────────────┬─────────────────────────┘
                                            │
                                            ▼
                   ┌──────────────────────────────────────────────────┐
                   │               Pure Domain Core                   │
                   │  `src/yubi_bond/domain/`                         │
                   │  `termsheet.py` · `schedule.py` · `cashflow.py`  │
                   │  `daycount.py`  · `calendar.py` · `curve.py`     │
                   │  `pricing.py`   · `risk.py`     · `elasticity.py`│
                   └──────────────────────────────────────────────────┘
```

## Component Responsibilities

| Component | Responsibility | File |
| --- | --- | --- |
| Core Types & Money | Currencies, ISO-4217 minor units, `Frequency`, `DayCount`, `BusinessDayConvention`, `Money` | `src/yubi_bond/domain/types.py` |
| Error Hierarchy | Typed `YubiBondError` subclasses with stable string codes | `src/yubi_bond/domain/errors.py` |
| Business Calendars | Holiday sets (`IN`, `US`, `UK`, `NONE`), business-day rolling, `add_months` | `src/yubi_bond/domain/calendar.py` |
| Day-Count Engine | Exact `Fraction` year fractions for 9 conventions including `ACT/ACT ICMA` | `src/yubi_bond/domain/daycount.py` |
| Term Sheet Model | Frozen Pydantic `TermSheet`, `AmortizationEntry`, `settlement_date()` | `src/yubi_bond/domain/termsheet.py` |
| Schedule Generator | Maturity-anchored unadjusted accrual grid, short/long stubs, `quasi_periods` | `src/yubi_bond/domain/schedule.py` |
| Cash-Flow Builder | Coupon/stub scaling via `stub_factor()`, amortization principal, `accrued_interest()` | `src/yubi_bond/domain/cashflow.py` |
| Yield Curve | Zero/par curve construction, sequential par bootstrap, linear interpolation, `exp(-z*t)` DF | `src/yubi_bond/domain/curve.py` |
| Pricing Core | `price_bond()`, bracketed Newton-bisection yield solver, yield/curve pricing, duration/convexity/DV01 | `src/yubi_bond/domain/pricing.py` |
| Risk Analytics | Parallel shift, key-rate durations, `curve_dv01`, `numerical_dv01`, `dv01_table` | `src/yubi_bond/domain/risk.py` |
| Elasticity Overlay | Isolated constant/linear demand curves and marginal revenue analytics | `src/yubi_bond/domain/elasticity.py` |
| Application Service | Stateless `PricingService` (`price`, `price_book`, `scenarios`, `sensitivity`) & frozen `BookResult` | `src/yubi_bond/app/service.py` |
| Synthetic Book | Deterministic seeded book generator for benchmarks (`generate_book`) | `src/yubi_bond/app/synthetic.py` |
| Runtime Config | `Settings` env loader and `DEFAULT_PILLARS` INR curve | `src/yubi_bond/config.py` |
| HTTP Adapter | FastAPI app, exception mapping, endpoints, static console serving | `src/yubi_bond/adapters/api.py` |
| API Schemas | Strict `extra="forbid"` Pydantic request models | `src/yubi_bond/adapters/schemas.py` |
| CLI Adapter | `price`, `serve`, `bench`, `validate` subcommands | `src/yubi_bond/adapters/cli.py` |
| CSV/JSON IO | Strict CSV bond/curve loaders with row numbers, JSON writer | `src/yubi_bond/adapters/io_csv.py` |
| Web Console | Dark-theme SPA with SVG charts (Console, Portfolio, Scenarios, Curve Lab, API Docs) | `src/yubi_bond/web/` |

## Pattern Overview

**Overall:** Hexagonal / Ports-and-Adapters architecture with inward-only dependencies (`adapters → app → domain`).

**Key Characteristics:**

- **Pure Domain Isolation:** `src/yubi_bond/domain/` performs no file, network, or environment IO (though `TermSheet` imports Pydantic for boundary validation and `TermSheet.settlement_date()` defaults to `date.today()`).
- **Immutable Value Objects:** All domain and service results (`CouponPeriod`, `CashFlow`, `YieldCurve`, `PricingResult`, `BookRow`, `BookResult`, `TermSheet`) are frozen dataclasses or frozen Pydantic models.
- **Exact-Before-Float Precision Boundary:** Dates use timezone-naive `datetime.date`, accrual/stub math uses `fractions.Fraction`, coupons/principal use `decimal.Decimal` (`ROUND_HALF_EVEN`), and `float64` is confined to discounting and root-finding.
- **Single-Pass Schedule & Flow Threading:** `price_bond()` (`src/yubi_bond/domain/pricing.py:385-386`) builds `schedule` and `flows` once and threads them through accrual, valuation, yield solving, risk measures, and cash-flow views.

## Layers

**Domain Layer:**

- Purpose: Pure fixed-income conventions, schedule generation, cash-flow construction, yield curve math, pricing, risk, and demand elasticity.
- Location: `src/yubi_bond/domain/`
- Contains: Value objects, pure math functions, `YubiBondError` hierarchy.
- Depends on: Python stdlib + `pydantic` (for `TermSheet` and `AmortizationEntry` only).
- Used by: `src/yubi_bond/app/`, `src/yubi_bond/adapters/`.

**Application Layer:**

- Purpose: Composes domain primitives into book-level use cases and synthetic workloads without embedding numeric logic.
- Location: `src/yubi_bond/app/` and `src/yubi_bond/config.py`
- Contains: `PricingService` (`service` singleton), `BookRow`, `BookResult`, `curve_from_payload()`, `generate_book()`, `Settings`.
- Depends on: `src/yubi_bond/domain/`.
- Used by: `src/yubi_bond/adapters/api.py`, `src/yubi_bond/adapters/cli.py`.

**Adapters & Presentation Layer:**

- Purpose: Translates external protocols (HTTP/JSON, CLI args, CSV files, browser UI) into domain/app calls and formats responses/errors.
- Location: `src/yubi_bond/adapters/` and `src/yubi_bond/web/`
- Contains: FastAPI routes, Pydantic request schemas, `argparse` CLI, strict CSV parser, vanilla JS SPA.
- Depends on: `src/yubi_bond/app/`, `src/yubi_bond/domain/`, `fastapi`, `uvicorn`.
- Used by: External callers (Docker CMD, CLI users, HTTP clients, browser users).

## Data Flow

### Primary Request Path (Single Bond Pricing via HTTP or Domain)

1. Client sends `POST /api/price` (`src/yubi_bond/adapters/api.py:136`) with `PriceRequest` (`src/yubi_bond/adapters/schemas.py:32`), validated strictly by Pydantic (`extra="forbid"`).
2. Adapter resolves curve (`_resolve_curve` or `default_curve()`) when neither `yield_rate` nor `clean_price` is supplied, and resolves `settlement` (`_settlement` at `api.py:82`).
3. `service.price()` (`src/yubi_bond/app/service.py:74`) delegates to `price_bond()` (`src/yubi_bond/domain/pricing.py:356`).
4. `price_bond()` validates preconditions, builds `schedule = termsheet.schedule()` (`src/yubi_bond/domain/schedule.py:65`), `flows = build_cashflows(termsheet, schedule)` (`src/yubi_bond/domain/cashflow.py:68`), and `accrued = float(accrued_interest(...))` (`src/yubi_bond/domain/cashflow.py:117`).
5. Depending on valuation mode:
   - `yield_rate`: `dirty_price_from_yield()` discounts using schedule-derived `coupon_exponents()`.
   - `clean_price`: adds `accrued` and solves `yield_from_dirty()` via `solve_bracketed()`.
   - `curve`: `dirty_price_on_curve()` discounts each flow by `exp(-z(t)*t)` on ACT/365F time, then solves `yield_from_dirty()`.
6. `_risk_measures()` computes Macaulay duration, modified duration, convexity, and analytic DV01; `_view_for_yield()` or `curve_views` builds `CashFlowView` entries.
7. `PricingResult.to_dict()` rounds outputs and returns JSON; if `include_sensitivity=True`, `service.sensitivity()` computes a 25-point clean-price grid around YTM.

### Batch CSV / CLI Pipeline (`make run` / Container Default)

1. `python -m yubi_bond price ...` enters `src/yubi_bond/__main__.py` -> `adapters/cli.py:main()` -> `_cmd_price()`.
2. `load_bonds()` and `load_curve()` (`src/yubi_bond/adapters/io_csv.py`) strictly parse CSVs into `list[TermSheet]` and `YieldCurve`.
3. `service.price_book()` (`src/yubi_bond/app/service.py:93`) prices each bond on `curve`, computes market value (`dirty_price / 100 * face`), and aggregates market-value-weighted YTM, modified duration, weighted clean price, and total DV01.
4. `write_json()` writes deterministic sorted-key JSON to `out/results.json` (plus runtime `meta` block) and prints a summary to `stdout`.

**State Management:**

- Stateless per request/invocation; the only mutable process state is `_COUNTER["priced"]` in `src/yubi_bond/adapters/api.py:36` and the `@lru_cache(maxsize=4)` cache on `_sample_book()` (`api.py:94`).

## Key Abstractions

**`TermSheet` (`src/yubi_bond/domain/termsheet.py:54`):**

- Purpose: Canonical frozen instrument specification normalizing conventions and validating dates/amortization.
- Pattern: Frozen Pydantic `BaseModel` with `extra="forbid"` and `str_strip_whitespace=True`.

**`CouponPeriod` & `QuasiPeriod` (`src/yubi_bond/domain/schedule.py:25-35`):**

- Purpose: Separates unadjusted `accrual_start`/`accrual_end` from rolled `payment_date`, and carries `quasi_periods` for short/long stub scaling and `ACT/ACT ICMA`.
- Pattern: Immutable `@dataclass(frozen=True, slots=True)`.

**`YieldCurve` (`src/yubi_bond/domain/curve.py:27`):**

- Purpose: Immutable zero-rate curve with linear zero-rate interpolation, flat extrapolation outside pillar bounds, continuous compounding (`exp(-z*t)`), and sequential annual par-curve bootstrapping (`build_curve(..., kind="par")`).

**`solve_bracketed` (`src/yubi_bond/domain/pricing.py:95`):**

- Purpose: Safeguarded Newton-Raphson root-finder with bisection fallback when Newton steps leave `[low, high]` or encounter zero/non-finite slopes.

## Entry Points

**CLI / Container Entry Point:**

- Location: `src/yubi_bond/__main__.py` and `src/yubi_bond/adapters/cli.py:main` (`yubi-bond` console script)
- Triggers: `python -m yubi_bond {price,serve,bench,validate}` or `Dockerfile` `ENTRYPOINT`

**ASGI Web Entry Point:**

- Location: `src/yubi_bond/adapters/api.py:app`
- Triggers: `uvicorn yubi_bond.adapters.api:app` via `make serve` or `yubi-bond serve`

**Web Console:**

- Location: `src/yubi_bond/web/index.html` + `src/yubi_bond/web/app.js`
- Triggers: `GET /` served via `FileResponse`, boots on `DOMContentLoaded` by fetching `/api/meta` and `POST /api/price`

## Architectural Constraints

- **Threading / Concurrency:** Single-process synchronous CPU math inside FastAPI sync path operations (Starlette runs sync endpoints in its worker threadpool); `_COUNTER["priced"] += ...` in `src/yubi_bond/adapters/api.py` is unguarded by a lock (benign under GIL for stats, non-atomic across workers).
- **Global State:** `settings` in `src/yubi_bond/config.py:45`, `service` singleton in `src/yubi_bond/app/service.py:194`, mutable `_REGISTRY` in `src/yubi_bond/domain/calendar.py:202` (populated at import time, extendable via `register_calendar`), and `_STARTED_AT`/`_COUNTER` in `src/yubi_bond/adapters/api.py:35-36`.
- **Circular Imports:** Avoided strictly by layered import DAG (`adapters -> app -> domain`) and intra-domain DAG (`types/errors -> calendar -> daycount -> schedule -> termsheet -> cashflow -> pricing -> risk`). Note `termsheet.py` imports `schedule.py` while `cashflow.py` imports both `termsheet.py` and `schedule.py`.
- **Domain/Pydantic Coupling:** `TermSheet` in `src/yubi_bond/domain/termsheet.py` uses `pydantic.BaseModel` directly, whereas `src/yubi_bond/adapters/schemas.py` isolates HTTP request schemas.

## Anti-Patterns

### Assigning Discount Exponents from Filtered Cash-Flow Index

**What happens:** Using `enumerate(remaining_flows)` to compute `(1 + y/f) ** (w + i)` for discounting.
**Why it's wrong:** Breaks on mid-period settlement, zero-coupon bonds, and amortizing bonds where future flows do not match 1:1 with remaining coupon periods (`SUBMISSION.md`, `src/yubi_bond/domain/pricing.py:5-10`).
**Do this instead:** Derive exponents from the full coupon schedule via `coupon_exponents()` and `_exponent_for()` in `src/yubi_bond/domain/pricing.py:180-212`.

### Mixing Unadjusted Accrual Dates with Rolled Payment Dates

**What happens:** Rolling accrual period boundaries by business-day conventions before computing day-count fractions or discount exponents.
**Why it's wrong:** Shifts accrued interest and discount grids by 1–3 days around weekends/holidays.
**Do this instead:** Keep `accrual_start`/`accrual_end` unadjusted and roll only `payment_date` via `calendar.advance(end, business_day_convention)` (`src/yubi_bond/domain/schedule.py:146`, `src/yubi_bond/domain/pricing.py:13-16`).

### Comparing Analytic Yield DV01 to Zero-Curve Parallel Bump DV01

**What happens:** Expecting `dirty * mod_duration * 1e-4` to equal a ±1 bp bump of the zero curve.
**Why it's wrong:** Zero-curve shifts and YTM shifts measure different sensitivities unless the curve is flat and matches YTM compounding (`src/yubi_bond/domain/risk.py:8-11`).
**Do this instead:** Cross-check `analytic_dv01` against `numerical_dv01` (yield-to-maturity bump) and use `curve_dv01` separately for zero-curve parallel risk (`src/yubi_bond/domain/risk.py:52-81`).

## Error Handling

**Strategy:** Fail loudly with typed domain/IO exceptions; never silently coerce invalid inputs or return `NaN`/`inf`.

**Patterns:**

- Domain modules raise subclasses of `YubiBondError` (`ValidationError`, `ConventionError`, `CalendarError`, `CurveError`, `ConvergenceError`, `IOValidationError` in `src/yubi_bond/domain/errors.py`).
- Boundary validation on `TermSheet` and API schemas uses Pydantic (`ValidationError` caught by `RequestValidationError` handler in FastAPI or wrapped into `IOValidationError` in `src/yubi_bond/adapters/io_csv.py:78-81`).
- FastAPI translates `YubiBondError` into HTTP `422` `{"error": {"code": ..., "message": ...}}`; CLI catches `YubiBondError` and writes JSON to `stderr` with exit code `2`.

## Cross-Cutting Concerns

**Logging:** Uvicorn access/server logs at `settings.log_level`; domain/app layers emit no logs.
**Validation:** Strict `extra="forbid"` at both Pydantic request schemas (`src/yubi_bond/adapters/schemas.py`) and `TermSheet` (`src/yubi_bond/domain/termsheet.py`), plus explicit `math.isfinite` and date-order checks in `price_bond()`.
**Authentication:** Not implemented (stateless open API/console).

---

*Architecture analysis: 2026-12-03*
