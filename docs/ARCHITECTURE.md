# Architecture

This document describes the implemented system, not an intended design. Every
statement below maps to a module under `src/yubi_bond/`, a test under `tests/`,
or a measured artifact under `benchmarks/`.

**Diagrams**

- [System architecture](diagrams/architecture.svg) — layers, dependency rule,
  committed artifacts.
- [Pricing pipeline](diagrams/pricing-pipeline.svg) — inputs, six stages,
  invariant gates.
- The Mermaid diagrams below render directly on GitHub and in the docs viewer.

---

## 1. Design goals and constraints

| Goal | Constraint that shaped the design |
|---|---|
| Deterministic output | No wall-clock, locale, hash-order, or unseeded randomness inside valuation. Dates are `datetime.date`, money is `Decimal`, day-count math is `Fraction`. |
| Auditable conventions | Every schedule, stub, roll, and day-count rule is explicit in `domain/` and pinned by a unit or golden test. |
| One core, several edges | FastAPI, CLI, CSV, and the UI all call the same `PricingService`; no adapter contains pricing logic. |
| Cold-container speed | Runtime image copies a committed Vite bundle and a hash-pinned wheel set. No Node or compiler stage at container build time. |
| Honest scope | Vanilla fixed-rate bonds only. No callable, floating, inflation, or credit model is implied. |

The engine favours provability over micro-optimisation. Exact rational
arithmetic is used where a one-day error would change a coupon; `float64` is
used only for analytics where the tolerated error is far below quoting
precision.

---

## 2. System context

```mermaid
flowchart LR
    U[Analyst / reviewer] -->|browser| UI[React SPA<br/>landing, console,<br/>portfolio, scenarios]
    U -->|HTTP| API[FastAPI adapter]
    CLI[CLI<br/>python -m yubi_bond] --> APP[Application services]
    CSV[CSV files<br/>sample/*.csv] --> IO[CSV adapter]
    UI -->|JSON| API
    API --> APP
    IO --> APP
    APP --> DOM[Pure domain<br/>schedule · daycount · cashflow<br/>curve · pricing · risk · elasticity]
    APP --> CFG[Settings + reference curve]
    API --> DIST[frontend/dist<br/>static bundle]
    DOM --> OUT[Immutable result objects]
    OUT --> API
    OUT --> CLI
    OUT -->|out/results.json| FS[(Filesystem)]
```

The UI never computes a price. It sends a term sheet and valuation source, then
renders the JSON returned by the API. The CLI and CSV path produce the same
numbers, which is asserted by `tests/integration/test_api_and_io.py`.

---

## 3. Layers and the dependency rule

```
adapters  →  app  →  domain
```

Arrows point inward only. The domain imports no web framework, no filesystem,
no environment variable, and no application module.

| Layer | Files | Owns | Must not own |
|---|---|---|---|
| Domain | `domain/types.py`, `calendar.py`, `daycount.py`, `schedule.py`, `termsheet.py`, `cashflow.py`, `curve.py`, `pricing.py`, `risk.py`, `elasticity.py`, `errors.py` | Conventions, valuation math, risk math, typed errors | HTTP, JSON, files, settings |
| Application | `app/service.py`, `app/synthetic.py`, `config.py` | Use cases, book aggregation, scenario runner, issuance simulator, settings | Discounting formulas, schedule rules |
| Adapters | `adapters/api.py`, `schemas.py`, `cli.py`, `io_csv.py`, `web/` | Transport, validation at the edge, serialisation, static files | Pricing logic, convention rules |
| Presentation | `frontend/src/`, `frontend/dist/`, `web/` | Rendering, interaction, charts, LaTeX | Valuation logic |

`TermSheet` is a frozen Pydantic model. `PricingResult`, `BookResult`,
`CashFlowView`, `YieldCurve`, and the elasticity curves are frozen dataclasses.
A handler cannot mutate a cached or shared result.

### Domain module map

| Module | Responsibility | Representative tests |
|---|---|---|
| `calendar.py` | Weekend masks, holiday sets, joint calendars, roll conventions, month arithmetic | `tests/unit/test_calendar.py` |
| `daycount.py` | Nine day-count conventions, exact `Fraction` output, ICMA quasi-period context | `tests/unit/test_daycount.py` |
| `schedule.py` | Maturity-anchored coupon grid, EOM, short/long stubs, quasi-periods, payment dates | `tests/unit/test_schedule.py` |
| `termsheet.py` | Instrument validation, settlement lag, amortisation validation, cached schedule | `tests/adversarial/test_invalid_inputs.py` |
| `cashflow.py` | Coupon sizing, stub scaling, principal/amortisation, `Decimal` money | `tests/property/test_pricing_invariants.py` |
| `curve.py` | Zero/par curve construction, bootstrap, interpolation, discount factors, forwards | `tests/golden/test_reference_values.py` |
| `pricing.py` | Yield ↔ price, clean/dirty, settlement, curve valuation, solver, risk measures | `tests/property/`, `tests/golden/` |
| `risk.py` | Parallel shifts, curve DV01, numerical DV01, key-rate contributions | `tests/unit/test_risk.py` |
| `elasticity.py` | Demand curve, marginal revenue, spread demand, clearing spread | `tests/unit/test_elasticity.py` |

---

## 4. Request lifecycle

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser / CLI
    participant A as FastAPI adapter
    participant S as PricingService
    participant D as Domain
    participant C as Curve / schedule cache
    B->>A: POST /api/price {bond, settlement, curve|yield|clean_price}
    A->>A: Pydantic validation, size and header checks
    A->>S: price(termsheet, settlement, ...)
    S->>D: price_bond(...)
    D->>C: termsheet.schedule()
    C-->>D: cached CouponPeriod tuple
    D->>D: build cash flows, discount, solve YTM, compute risk
    D-->>S: frozen PricingResult
    S-->>A: result + invariant checks
    A-->>B: JSON with X-Request-ID and no-store cache policy
```

`/api/price` supports exactly one valuation source: a curve, a street yield, or
a market clean price. Supplying none raises `VALIDATION_ERROR`; supplying more
than one is rejected by the schema. `/api/batch`, `/api/scenarios`, and
`/api/issuance` compose the same single-bond path rather than reimplementing
it.

---

## 5. Data model

A term sheet carries the full instrument definition:

| Field group | Fields | Validation |
|---|---|---|
| Identity | `isin`, `name`, `issuer`, `rating`, `currency`, `face` | Non-empty ISIN; currency from ISO-4217 minor-unit table |
| Dates | `issue_date`, `maturity_date`, `first_coupon_date`, `settlement_lag` | Issue precedes maturity; first coupon inside the bond |
| Coupon | `coupon_rate`, `frequency`, `day_count` | Rate finite; frequency in 1, 2, 4, 12; day count from registry |
| Calendar | `business_day_convention`, `calendar`, `eom` | Five conventions; IN, US, UK, NONE |
| Amortisation | `amortization` entries | Positive factors, non-decreasing dates, factors sum to 1 |

A schedule is a tuple of `CouponPeriod`. Each period exposes:

- `accrual_start` and `accrual_end` — unadjusted valuation dates;
- `payment_date` — accrual end rolled by the business-day convention;
- `quasi_periods` — nominal sub-periods used by ACT/ACT ICMA and long stubs.

Cash flows are per 100 face. A `CashFlow` carries coupon and principal in
`Decimal`, plus the schedule period index. The present-value view adds
`discount_factor` and `present_value` without changing the cash-flow object.

---

## 6. Mathematical formulation

### 6.1 Day-count fractions

A day-count convention is a function
$\tau(d_0,d_1)\in\mathbb{Q}$ computed with `fractions.Fraction`. The
implemented set is:

| Convention | Formula |
|---|---|
| ACT/365F | $\tau=\dfrac{d_1-d_0}{365}$ |
| ACT/360 | $\tau=\dfrac{d_1-d_0}{360}$ |
| ACT/ACT ISDA | $\tau=\dfrac{d_1-d_0}{365}$ split across leap-year boundaries |
| ACT/ACT ICMA | $\tau=\displaystyle\sum_j \dfrac{\lvert [d_0,d_1]\cap q_j\rvert}{\lvert q_j\rvert}\cdot\dfrac{1}{f}$ over quasi-periods $q_j$ |
| NL/365 | $\tau=\dfrac{(d_1-d_0)-\text{leap days in }[d_0,d_1)}{365}$ |
| 30/360 US | $\tau=\dfrac{360(y_1-y_0)+30(m_1-m_0)+(d_1-d_0)}{360}$ with the 31st/February rules |
| 30E/360 | Same numerator with European end-of-month collapsing |
| 30E/360 ISDA | Same numerator with February-end collapsing |
| 1/1 | $\tau=d_1-d_0$ |

`Fraction` is converted to `Decimal` only when a money amount is formed, and to
`float` only at the analytics boundary.

### 6.2 Schedules and stubs

The grid is anchored on maturity and extended backwards by
$1/f$ years. The final coupon is therefore never an accidental stub. A short
front stub runs from issue to the first coupon. A long front stub spans more
than one nominal period and exposes multiple quasi-periods.

A regular coupon is

$$
C_i = F\cdot\frac{c}{f},
$$

where $F$ is face, $c$ is the annual coupon rate, and $f$ is the coupon
frequency. A stub coupon is scaled by the ratio of its actual accrual fraction
to the nominal period fraction:

$$
C_{\text{stub}} = F\cdot\frac{c}{f}\cdot
\frac{\tau(d_{\text{start}},d_{\text{end}})}
     {\tau(d_{\text{quasi-start}},d_{\text{quasi-end}})}.
$$

Amortising principal is a dated factor $a_j\in(0,1]$ with
$\sum_j a_j=1$. The principal paid at date $d_j$ is $F\cdot a_j$.

### 6.3 Accrued interest and clean/dirty

Accrued interest from the current period start $d_s$ to settlement $s$ is

$$
AI = F\cdot\frac{c}{f}\cdot
\frac{\tau(d_s,s)}{\tau(d_s,d_e)}
$$

for a regular period, with the same quasi-period sum used for stubs. The
clean/dirty identity is enforced on every result:

$$
P_{\text{dirty}} = P_{\text{clean}} + AI.
$$

### 6.4 Street-yield pricing

Let $y$ be the annualised yield, $f$ the coupon frequency, and let the $i$-th
remaining cash flow fall $k_i$ coupon boundaries after settlement. Define the
remaining fraction of the current period as

$$
w=\sum_j \frac{\text{days}\left(q_j\cap[s,d_e]\right)}
             {\text{days}(q_j)},
$$

where $q_j$ are the quasi-periods of the current coupon period. The dirty price
is

$$
P_{\text{dirty}}(y)=\sum_i \frac{CF_i}{(1+y/f)^{w+k_i}}.
$$

The exponents come from the full schedule, not from the position of a flow in a
filtered list. This is the fix recorded as Incident 1 in
[`ai-log.md`](ai-log.md): indexing from the filtered list understates every
exponent by the elapsed fraction of the current period.

The yield solver is a safeguarded Newton iteration with an explicit bracket.
For a target dirty price $P^\*$, it solves

$$
g(y)=\sum_i \frac{CF_i}{(1+y/f)^{w+k_i}}-P^\*=0,
\qquad
g'(y)=-\sum_i \frac{(w+k_i)/f\cdot CF_i}{(1+y/f)^{w+k_i+1}}.
$$

If a Newton step leaves the bracket, the solver bisects. A converged solution is
verified by repricing; the residual tolerance is $10^{-10}$.

### 6.5 Curve construction and discounting

A zero curve stores pillars $(t_j,z_j)$. Discount factors are

$$
DF(t)=\exp\left(-z(t)\,t\right),
$$

with $t$ measured in ACT/365F years from settlement. Two interpolation modes
are supported:

- `linear_zero`: $z(t)$ is linear between pillars;
- `log_df`: $-\ln DF(t)=z(t)t$ is linear between pillars, so instantaneous
  forwards are piecewise constant.

The curve is flat before the first pillar and after the last. A parallel shift
adds a constant to every zero rate.

For par input, the bootstrap solves each pillar sequentially. With par rate
$c_n$ at tenor $t_n$ and coupon frequency $f$, the par identity is

$$
1=\sum_{j=1}^{n-1}\frac{c_n}{f}DF(t_j)
  +\left(1+\frac{c_n}{f}\right)DF(t_n)
$$

for a full final period, with the final accrual shortened to
$\min(t_n,1/f)$ for a stub. Solving for the last discount factor gives

$$
DF(t_n)=
\frac{1-\sum_{j=1}^{n-1}(c_n/f)DF(t_j)}
     {1+c_n\min(t_n,1/f)},
\qquad
z_n=-\frac{\ln DF(t_n)}{t_n}.
$$

A curve price with continuous z-spread $s$ is

$$
P_{\text{dirty}}=\sum_i CF_i\exp\left(-\left(z(t_i)+s\right)t_i\right).
$$

### 6.6 Risk measures

Let $P=P_{\text{dirty}}$, $e_i=w+k_i$, and $t_i=e_i/f$. The implemented
measures are

$$
D_{\text{mac}}=\frac{1}{P}\sum_i t_i\,\frac{CF_i}{(1+y/f)^{e_i}},
\qquad
D_{\text{mod}}=\frac{D_{\text{mac}}}{1+y/f},
$$

$$
C=\frac{1}{P(1+y/f)^2}\sum_i
\frac{CF_i}{(1+y/f)^{e_i}}\,
t_i\left(t_i+\frac{1}{f}\right),
\qquad
DV01=P\,D_{\text{mod}}\cdot 10^{-4}.
$$

DV01 is cross-checked by a central difference of the yield repricer:

$$
DV01_{\text{num}}=
\frac{P(y+10^{-4})-P(y-10^{-4})}{2}.
$$

The invariant suite requires the analytic and numerical values to agree well
inside a basis point. Curve DV01 is a separate risk: it bumps the zero curve,
not the yield-to-maturity, so it is deliberately not compared to the analytic
yield DV01.

### 6.7 Portfolio and scenarios

For a book of $n$ instruments with market values $MV_i$ and face $F_i$:

$$
MV=\sum_i MV_i,\qquad
w_i=\frac{MV_i}{MV},
$$

$$
YTM_{\text{book}}=\sum_i w_i\,y_i,\qquad
D_{\text{book}}=\sum_i w_i\,D_{\text{mod},i},
$$

$$
DV01_{\text{book}}=\sum_i \frac{DV01_i}{100}\,F_i.
$$

A scenario at shock $\Delta$ reprices every instrument on the shifted curve and
reports

$$
\Delta MV(\Delta)=MV(\Delta)-MV(0),\qquad
\Delta\%(\Delta)=\frac{\Delta MV(\Delta)}{MV(0)}\cdot 100.
$$

### 6.8 Demand elasticity and primary issuance

The constant-elasticity demand curve anchored at $(P_0,Q_0)$ is

$$
Q(P)=Q_0\left(\frac{P}{P_0}\right)^{-\varepsilon},
\qquad
R(P)=P\,Q(P).
$$

The linear model chooses slope $b=\varepsilon Q_0/P_0$ and intercept
$a=Q_0+bP_0$, so

$$
Q(P)=\max(0,a-bP),
\qquad
P^\*=\frac{a}{2b}.
$$

For primary issuance, demand is a function of spread pickup $s$ in basis
points:

$$
D(s)=D_0\left(\frac{s}{s_0}\right)^{\varepsilon_s}.
$$

The minimum clearing spread for target size $T$ is the inverse:

$$
s^\* = s_0\left(\frac{T}{D_0}\right)^{1/\varepsilon_s}.
$$

The service then prices the bond at $s^*/10^4$ and builds a spread ladder with
demand, cover ratio, proceeds, and DV01. Elasticity consumes the pricer; the
pricer never imports elasticity.

---

## 7. Determinism, caching, and concurrency

- **Schedule cache.** Schedule construction is cached with
  `lru_cache(maxsize=2048)` on an immutable key, so the repeated
  `TermSheet.schedule()` calls inside one valuation share one result. The cache
  is bounded and process-local; it cannot change a result.
- **Deterministic synthetic book.** `generate_book(count, seed=20261203)`
  uses `random.Random(seed)` and a fixed issuer/convention cycle. The benchmark
  workload is reproducible across commits.
- **Worker parity.** The benchmark shards the same synthetic book across a
  `ProcessPoolExecutor`. Runs at 1, 2, 4, and 8 workers produce the identical
  20,000-bond checksum `2022835.674706`; 4 and 8 workers produce
  `20229148.265581` on the 200,000-bond book. No result depends on worker order.
- **Stateless HTTP.** The service holds no mutable pricing state. The
  `/api/health` counter is per process and is documented as such; it is not a
  correctness signal.
- **No ambient inputs.** The domain never reads the clock, locale, environment,
  or filesystem. `generated_at` is the only non-reproducible field in CLI and
  benchmark reports, and it is outside the priced payload.

---

## 8. Failure model

All engine failures derive from `YubiBondError` and carry a stable code. The
HTTP adapter maps them to a typed envelope:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "settlement cannot precede the issue date" } }
```

| Failure class | Example | HTTP status |
|---|---|---|
| Request schema | missing valuation source, unknown field | 422 |
| Domain validation | settlement before issue, yield below compounding bound | 422 |
| Curve/schedule | fewer than two pillars, non-positive bootstrap DF | 422 |
| CSV ingestion | unknown column, malformed row, empty book | 422 |
| Oversized body | body above `YUBI_MAX_BODY_BYTES` | 413 |
| Unknown API path | `/api/does-not-exist` | 404 JSON, not the SPA shell |
| Unexpected | unhandled exception | 500 typed envelope |

The exception hierarchy is tested by
`tests/adversarial/test_invalid_inputs.py::test_all_engine_failures_share_the_base_type`.
Unknown `/api/...` paths are tested to return JSON rather than HTML.

---

## 9. Deployment topologies

### Docker (primary)

`Dockerfile` is a runtime-only image:

1. digest-pinned `python:3.12-slim` base;
2. `pip install --require-hashes --no-deps -r requirements.lock`;
3. copy `src/`, committed `frontend/dist`, and `sample/`;
4. run as UID 10001;
5. default command prices the sample book and exits.

Measured clean-clone build: **40.7 s**; repeated no-cache rebuilds:
**13.8-25.1 s**. Container run: **1.03-1.39 s**. Even the conservative clean-clone total,
**41.7 s**, is far below the 3-minute gate.

### Vercel (optional)

`vercel.json` and `[tool.vercel]` in `pyproject.toml` deploy the FastAPI app and
the built console on one origin. `index.py` adds `src/` to `sys.path` and
re-exports `app`. The function bundle keeps `sample/**` because the demo
endpoints read the CSVs at runtime. Vercel Functions are stateless; the health
counter is per instance.

### Local

`make run` prices the sample book. `make serve` starts uvicorn. `make test`,
`make lint`, `make type`, and `make bench` are the routine gates. The React dev
server proxies `/api` to port 8000.

---

## 10. Extension points

| Change | Where | What must be updated |
|---|---|---|
| Add a day-count convention | `domain/daycount.py` registry | enum/type, unit tests, docs table |
| Add a calendar | `domain/calendar.py` registry | holiday set, tests, `/api/meta` |
| Add a business-day convention | `domain/calendar.py` + `domain/types.py` | roll function, tests |
| Add an interpolation mode | `domain/curve.py` | validator, segment function, curve tests |
| Add an instrument feature | `domain/termsheet.py` + `domain/cashflow.py` | validation, cash-flow construction, golden values, API schema |
| Add a risk measure | `domain/pricing.py` or `domain/risk.py` | result field, serialiser, tests |
| Add an API route | `adapters/api.py` + `adapters/schemas.py` | contract tests, frontend type |

The architecture is deliberately boring at the edges. A new convention should
require a registry entry, an exact test, and a documentation line — not a change
to the pricing loop.

---

## 11. Evidence map

| Claim | Evidence |
|---|---|
| Layers point inward | module imports; `domain/` has no FastAPI, pathlib, or settings import |
| 160 tests pass | `tests/` suite output in [`TESTING.md`](TESTING.md) |
| 90% total / 95% domain coverage | `pytest --cov`, CI gate `--fail-under=90` on `domain/*` |
| Deterministic across workers | identical checksum across 1/2/4/8 workers (20k) and 4/8 workers (200k) in `benchmarks/` |
| Sub-3-minute container | Docker build/run timings in [`BENCHMARKS.md`](BENCHMARKS.md) |
| Screenshots are live | `docs/screenshots/`, captured from the running API |
| No console/network errors | browser checks recorded in [`TESTING.md`](TESTING.md) |
