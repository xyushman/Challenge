# Yubi Bond Engine

A deterministic, high-precision fixed-income pricing engine and analytics
console. One command prices a book end to end and writes an auditable JSON
result; a second command serves the same engine behind an HTTP API and a
hand-built analytics UI.

```
docker build -t yubi-bond .
docker run --rm yubi-bond          # prices sample/bonds.csv, exits < 3 min
docker run --rm -p 8000:8000 yubi-bond serve --host 0.0.0.0
```

Open <http://localhost:8000> for the console and
<http://localhost:8000/api/docs> for the OpenAPI reference.

---

## What it does

* **Price ↔ yield.** Street convention with ICMA exponents, clean/dirty split,
  accrued interest, and a safeguarded Newton solver that cannot leave its
  bracket.
* **Curve valuation.** Zero or par input, bootstrapped to a zero curve,
  discounted on an ACT/365F grid, optional Z-spread.
* **Risk.** Macaulay and modified duration, convexity, DV01 (analytic and
  cross-checked by a ±1 bp yield reprice), key-rate contributions, and a
  separate curve DV01.
* **Books and scenarios.** Aggregate market value, face, weighted YTM and
  duration, plus a parallel-shock ladder across the whole book.
* **Schedules.** Regular, short-stub, and long-stub bonds; EOM; five business-day
  conventions; four calendars (IN, US, UK, NONE).
* **Day counts.** ACT/365F, ACT/360, ACT/ACT ISDA, ACT/ACT ICMA, 30/360 US,
  30E/360, 30E/360 ISDA, NL/365, 1/1.
* **Elasticity overlay.** Constant-elasticity and linear demand, marginal
  revenue, and a revenue-maximising price. Isolated from the pricing core.

## Single-command run

The container's default command is the end-to-end evaluation path:

```bash
docker build -t yubi-bond . && time docker run --rm yubi-bond
```

It loads `sample/bonds.csv` and `sample/curve.csv`, prices every instrument,
prints a summary, and writes `out/results.json` with per-bond analytics and
cash flows. The image is multi-stage, runs as a non-root user, and installs
runtime dependencies from a hash-pinned lockfile.

## Local development

Python 3.12 is required (3.13+ also works; the pins target 3.12).

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate    POSIX: source .venv/bin/activate
make setup          # hash-pinned dev deps + editable install
make run            # price the sample book
make serve          # http://localhost:8000
make test           # full suite
make lint type      # ruff + mypy --strict
make bench          # 50k-instrument latency/throughput report
```

Without `make`, the equivalent is:

```bash
pip install --require-hashes --no-deps -r requirements-dev.lock
pip install --no-deps -e .
python -m yubi_bond price --bonds sample/bonds.csv --curve sample/curve.csv \
  --settlement 2026-12-05 --out out/results.json
python -m uvicorn yubi_bond.adapters.api:app --port 8000
```

### React dashboard (optional)

A Vite + React frontend lives in `frontend/`. When a production build exists,
the API serves it at `/`, `/dashboard`, `/console`, `/portfolio`, and
`/scenarios`; otherwise it falls back to the bundled vanilla console.

```bash
cd frontend
npm ci
npm run dev     # http://localhost:5173, proxies /api to :8000
npm run build   # emits frontend/dist, served automatically by the API
```

## Deploy on Vercel

The repository is a single Vercel project: the FastAPI app and the built React
console share one origin, so no CORS or API-base-URL configuration is needed.
Vercel's native FastAPI preset reads `[tool.vercel]` from `pyproject.toml`:

* `entrypoint = "index:app"` — `index.py` adds `src/` to `sys.path` and
  re-exports the application.
* `[tool.vercel.scripts] build` — runs `npm --prefix frontend ci && npm --prefix
  frontend run build` after Python dependencies are installed.
* `[tool.vercel.fastapi.static] cdn = true` — promotes `frontend/dist` to the
  CDN even though the app has top-level security middleware. `vercel.json`
  repeats the security and cache headers for CDN responses, which bypass the
  function.

Deploy from a clean checkout:

```bash
npm --prefix frontend ci          # optional local pre-flight
npx vercel                        # preview deployment
npx vercel --prod                 # production deployment
```

Or import the GitHub repository in the Vercel dashboard. The project needs no
build-time environment variables; `YUBI_*` settings are optional:

| Variable | Default | Purpose |
| --- | --- | --- |
| `YUBI_CORS_ORIGINS` | empty | Comma-separated extra browser origins |
| `YUBI_MAX_BODY_BYTES` | `5000000` | Reject oversized request bodies with `413` |
| `YUBI_SAMPLE_DIR` | `./sample` | Location of `bonds.csv` and `curve.csv` |
| `YUBI_FRONTEND_DIST` | `./frontend/dist` | Built console to serve |
| `YUBI_LOG_LEVEL` | `info` | Uvicorn log level |

`vercel.json` keeps `sample/**` inside the function bundle (the demo endpoints
read the CSVs at runtime), bounds the function at 30 s, and sets the security
headers. API responses are `Cache-Control: no-store`; hashed Vite assets are
immutable for a year.

Vercel Functions are stateless and scale horizontally, so the in-process
`/api/health` counter is per instance. That is expected: pricing itself is
deterministic and holds no state.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | liveness, version, instruments priced |
| `GET` | `/api/meta` | supported conventions, calendars, benchmark curve |
| `POST` | `/api/settlement` | roll a trade date to settlement on a calendar |
| `POST` | `/api/price` | price one instrument from curve, yield, or clean price |
| `POST` | `/api/curve` | preview a zero/par curve (`linear_zero`/`log_df`, `par_frequency`) and implied forwards |
| `POST` | `/api/batch` | price a book and aggregate risk |
| `POST` | `/api/scenarios` | reprice a book across parallel shocks |
| `POST` | `/api/demand` | elasticity overlay (`DemandCurve`) |
| `POST` | `/api/issuance` | primary issuance spread book-building simulator |
| `GET` | `/api/demo/instruments` | shipped sample book terms |
| `GET` | `/api/demo` | the shipped sample book, priced |
| `GET` | `/api/demo/scenarios` | the shipped book across parallel shocks |
| `GET` | `/api/docs` | interactive OpenAPI reference |

Every error is a typed envelope:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "settlement cannot precede the issue date" } }
```

Unknown `/api/...` paths return the same JSON shape with `NOT_FOUND` rather than
the SPA shell. Every response carries an `X-Request-ID` (an inbound value is
accepted only when it matches `[A-Za-z0-9._-]{1,64}`; otherwise one is
generated). Production responses also set HSTS on HTTPS, a restrictive CSP,
`Permissions-Policy`, `X-Frame-Options: DENY`, and `nosniff`, while bodies over
`YUBI_MAX_BODY_BYTES` are rejected before parsing.

## Architecture

```
src/yubi_bond/
  domain/      pure math: types, calendar, daycount, schedule, cashflow,
               curve, pricing, risk, elasticity. No IO, no framework.
  app/         use cases: pricing service, book aggregation, scenarios,
               synthetic book generator, settings.
  adapters/    edges: FastAPI, CLI, Pydantic request schemas, CSV IO.
  web/         console (HTML/CSS/vanilla JS, hand-drawn SVG charts).
tests/
  unit/        conventions, schedules, calendars, cash-flow construction.
  property/    Hypothesis invariants over random instruments.
  golden/      analytic closed forms (par, zero-coupon, par-curve bootstrap).
  adversarial/ malformed input, boundary dates, non-finite values.
  integration/ HTTP, CLI, and CSV adapters price the same book identically.
sample/        bonds.csv, curve.csv — the one-command evaluation dataset.
```

Dependencies point inward only: `adapters → app → domain`. The domain imports
no web framework, no file system, and no environment variables, so it is
testable as pure functions.

## Precision policy

* **Dates and schedules** use `datetime.date` and exact month arithmetic.
* **Day counts and stub factors** use `fractions.Fraction`; no float touches
  accrual math before the money boundary.
* **Coupons and principal** use `Decimal` with ISO-4217 minor units and
  `ROUND_HALF_EVEN`.
* **Analytics** use `float64` only where IEEE-754 error is far below the
  quoting precision (prices to 1e-6, yields to 1e-8).
* The solver's residual tolerance is `1e-10`; every solved yield is verified by
  repricing.

## Conventions, stated explicitly

* Coupon **accrual** dates are unadjusted. Only **payment** dates are rolled by
  the business-day convention. Analytics therefore stay on a stable grid.
* Settlement on a coupon date excludes that coupon (seller keeps it).
* Yield mode discounts the *k*-th remaining coupon boundary by
  `(1 + y/f) ** (w + k)`, where `w` is the remaining fraction of the current
  period. Exponents come from the schedule, not from list position, so
  zero-coupon and amortising bonds price correctly.
* Curve mode discounts each dated flow by `exp(-z(t)·t)` with `t` in ACT/365F
  years; the curve is flat before the first pillar and after the last.
* Par-curve bootstrap defaults to annual coupons (`par_frequency=1`) and
  supports `2` (semi-annual G-Secs), `4`, or `12`, with `linear_zero` or
  `log_df` (piecewise-constant forward rate) interpolation.

## Testing

```bash
make test    # pytest: unit + property + golden + adversarial
make cov     # branch coverage
```

The suite asserts invariants rather than memorised outputs:

* a par bond prices at 100 when coupon equals yield;
* a zero-coupon bond matches the closed form;
* price → yield → price round-trips to 1e-9;
* price is strictly decreasing in yield;
* dirty − clean equals accrued;
* schedule dates are contiguous, start at issue, end at maturity;
* analytic and numerical (yield-bump) DV01 agree to well inside a basis point;
* the HTTP, CLI, and CSV paths agree on every sample-book value.

## Scope and honest limits

* Vanilla fixed-rate bonds only: no callable/putable, floating, inflation-linked,
  or credit-default modelling.
* No live market feed. The shipped curve and book are illustrative INR data.
* No database. State is the input file; the service is stateless.
* Elasticity is an optional market overlay, not part of valuation.
* QuantLib is not a runtime dependency. Cross-checks use closed forms that run
  everywhere.

## Repository layout

```
README.md  SUBMISSION.md  Dockerfile  Makefile  pyproject.toml
requirements.lock  requirements-dev.lock
index.py  vercel.json  .python-version  .github/workflows/ci.yml
src/  tests/  sample/  frontend/
```

The engine is deterministic: identical inputs produce identical numeric output
on every run and every worker, which is what makes the invariant suite meaningful.
The only non-reproducible field is the wall-clock `generated_at` timestamp in CLI
and benchmark reports.
