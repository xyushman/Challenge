---
last_mapped_commit: e95acb348cd955e68ba895782e429e043b206293
last_mapped_at: 2026-12-03
---
# Codebase Structure

**Analysis Date:** 2026-12-03

## Directory Layout

```text
yubi/
├── .dockerignore              # Excludes tests, docs, benchmarks, caches from Docker context
├── .gitignore                 # Excludes Python caches, .venv, out/, .env*, local planning docs
├── Dockerfile                 # Multi-stage python:3.12-slim wheel build + non-root runtime
├── Makefile                   # Canonical task runner (setup, run, serve, test, cov, lint, type, bench, docker-*)
├── pyproject.toml             # Packaging, dependencies, Ruff, MyPy, Pytest, Coverage config
├── README.md                  # Architecture, precision policy, conventions, and usage documentation
├── SUBMISSION.md              # Submission writeup, benchmarks, trade-offs, and AI audit log
├── requirements.lock          # Hash-pinned runtime dependencies
├── requirements-dev.lock      # Hash-pinned runtime + dev dependencies
├── sample/                    # Shipped evaluation dataset
│   ├── bonds.csv              # 12 sample INR instruments (fixed, zero-coupon, EOM, multiple day counts)
│   └── curve.csv              # 10-pillar INR benchmark zero curve
├── src/
│   └── yubi_bond/             # Installable Python package (src layout)
│       ├── __init__.py        # Package version ("1.0.0")
│       ├── __main__.py        # `python -m yubi_bond` entrypoint
│       ├── config.py          # Settings dataclass and DEFAULT_PILLARS benchmark curve
│       ├── py.typed           # PEP 561 typed package marker
│       ├── domain/            # Pure financial math and immutable models (no web/FS IO)
│       ├── app/               # Use-case orchestration and synthetic book generation
│       ├── adapters/          # HTTP (FastAPI), CLI (argparse), CSV/JSON IO, Pydantic schemas
│       └── web/               # Single-page console (HTML, CSS, vanilla JS, SVG icon)
├── tests/                     # Categorized automated test suite
│   ├── conftest.py            # Shared `make_bond()`, `bond`, `flat_curve` fixtures
│   ├── unit/                  # Calendars, day counts, schedules
│   ├── property/              # Hypothesis invariant tests
│   ├── golden/                # Closed-form analytic checks
│   ├── adversarial/           # Malformed inputs, boundary dates, non-finite numbers, CLI/CSV errors
│   └── integration/           # FastAPI TestClient, CLI, and CSV cross-adapter parity
└── out/                       # Generated runtime output directory (gitignored)
```

## Directory Purposes

**`src/yubi_bond/domain/`:**

- Purpose: Pure, deterministic fixed-income calculation core and typed errors.
- Contains: Python modules only; no FastAPI, CLI, or filesystem dependencies.
- Key files: `src/yubi_bond/domain/pricing.py`, `src/yubi_bond/domain/schedule.py`, `src/yubi_bond/domain/cashflow.py`, `src/yubi_bond/domain/daycount.py`, `src/yubi_bond/domain/curve.py`, `src/yubi_bond/domain/calendar.py`, `src/yubi_bond/domain/risk.py`, `src/yubi_bond/domain/termsheet.py`, `src/yubi_bond/domain/types.py`, `src/yubi_bond/domain/errors.py`, `src/yubi_bond/domain/elasticity.py`.

**`src/yubi_bond/app/`:**

- Purpose: Application-level use cases combining domain calls into book valuation, scenario ladders, sensitivity grids, and benchmark generation.
- Contains: `PricingService`, `BookRow`, `BookResult`, `curve_from_payload`, `generate_book`.
- Key files: `src/yubi_bond/app/service.py`, `src/yubi_bond/app/synthetic.py`.

**`src/yubi_bond/adapters/`:**

- Purpose: External IO boundaries (HTTP server, CLI, CSV/JSON serialization, request schemas).
- Contains: FastAPI routes and exception handlers, `argparse` subcommands, CSV readers/JSON writers, Pydantic request models.
- Key files: `src/yubi_bond/adapters/api.py`, `src/yubi_bond/adapters/cli.py`, `src/yubi_bond/adapters/io_csv.py`, `src/yubi_bond/adapters/schemas.py`.

**`src/yubi_bond/web/`:**

- Purpose: Self-contained dark-mode analytics UI with hand-drawn inline SVG charts and zero external CDN or npm dependencies.
- Contains: Static frontend assets packaged inside the Python wheel via `pyproject.toml`.
- Key files: `src/yubi_bond/web/index.html`, `src/yubi_bond/web/app.js`, `src/yubi_bond/web/styles.css`, `src/yubi_bond/web/favicon.svg`.

**`tests/`:**

- Purpose: Multi-tier verification separated by test strategy (`unit`, `property`, `golden`, `adversarial`, `integration`).
- Contains: Pytest test modules and `tests/conftest.py`.
- Key files: `tests/integration/test_api_and_io.py`, `tests/property/test_pricing_invariants.py`, `tests/golden/test_reference_values.py`, `tests/adversarial/test_invalid_inputs.py`.

**`sample/`:**

- Purpose: Shipped evaluation inputs for `make run`, `Dockerfile`, and `/api/demo`.
- Contains: `sample/bonds.csv`, `sample/curve.csv`.

## Key File Locations

**Entry Points:**

- `src/yubi_bond/__main__.py`: Module CLI launcher (`python -m yubi_bond`)
- `src/yubi_bond/adapters/cli.py`: `main()` CLI entrypoint (`price`, `serve`, `bench`, `validate`)
- `src/yubi_bond/adapters/api.py`: `app` FastAPI ASGI application and static `/` console route
- `Dockerfile`: Container `ENTRYPOINT ["python", "-m", "yubi_bond"]` and default `CMD`

**Configuration:**

- `pyproject.toml`: Build, dependency, Ruff, MyPy, Pytest, and Coverage configuration
- `src/yubi_bond/config.py`: Runtime `Settings` and `DEFAULT_PILLARS`
- `requirements.lock` / `requirements-dev.lock`: Hash-pinned pip lockfiles
- `Makefile`: Developer command shortcuts

**Core Logic:**

- `src/yubi_bond/domain/pricing.py`: `price_bond()`, `solve_bracketed()`, `dirty_price_from_yield()`, `dirty_price_on_curve()`
- `src/yubi_bond/domain/schedule.py`: `generate_schedule()`, `CouponPeriod`
- `src/yubi_bond/domain/cashflow.py`: `build_cashflows()`, `accrued_interest()`, `stub_factor()`
- `src/yubi_bond/domain/daycount.py`: `year_fraction()`, `act_act_icma()`, `resolve()`
- `src/yubi_bond/domain/curve.py`: `YieldCurve`, `build_curve()`
- `src/yubi_bond/app/service.py`: `PricingService` (`price`, `price_book`, `scenarios`, `sensitivity`)

**Testing:**

- `tests/conftest.py`: Shared `make_bond()`, `bond`, `flat_curve` fixtures
- `tests/unit/test_calendar.py`, `tests/unit/test_daycount.py`, `tests/unit/test_schedule.py`: Core convention unit tests
- `tests/property/test_pricing_invariants.py`: Hypothesis property suite
- `tests/golden/test_reference_values.py`: Closed-form analytic checks
- `tests/adversarial/test_invalid_inputs.py`: Boundary and error-contract checks
- `tests/integration/test_api_and_io.py`: HTTP API and CLI/CSV parity checks

## Naming Conventions

**Files:**

- Python modules: `snake_case.py` (e.g., `io_csv.py`, `termsheet.py`)
- Test modules: `test_<subject>.py` grouped into strategy subdirectories (`tests/unit/`, `tests/property/`, `tests/golden/`, `tests/adversarial/`, `tests/integration/`)
- Web assets: lowercase standard names (`index.html`, `app.js`, `styles.css`, `favicon.svg`)

**Directories:**

- Lowercase singular/short nouns matching architectural layers (`domain`, `app`, `adapters`, `web`, `sample`, `tests`)

## Where to Add New Code

**New Financial Convention / Pricing Math:**

- Primary code: `src/yubi_bond/domain/` (e.g., `daycount.py`, `calendar.py`, `risk.py`, `curve.py`, or a new focused module)
- Tests: Closed-form checks in `tests/golden/`, invariants in `tests/property/`, convention unit tests in `tests/unit/`, invalid inputs in `tests/adversarial/`

**New Application Use Case / Aggregation:**

- Implementation: `src/yubi_bond/app/service.py` (add method on `PricingService` returning frozen dataclass or plain dict)

**New HTTP Endpoint or CLI Subcommand:**

- HTTP route: `src/yubi_bond/adapters/api.py` + request model in `src/yubi_bond/adapters/schemas.py`
- CLI subcommand: `src/yubi_bond/adapters/cli.py` (`_build_parser` + `_cmd_<name>` + `COMMANDS` dict)
- Integration test: `tests/integration/test_api_and_io.py`

**Console UI View or Chart:**

- Markup & controller: `src/yubi_bond/web/index.html`, `src/yubi_bond/web/app.js`, `src/yubi_bond/web/styles.css` (keep zero external CDN/bundler dependencies)

**Utilities:**

- Domain helpers stay inside the relevant `src/yubi_bond/domain/*.py` module; IO helpers live in `src/yubi_bond/adapters/io_csv.py`.

## Special Directories

**`out/`:**

- Purpose: Default destination for `make run` / Docker `CMD` output (`out/results.json`).
- Generated: Yes
- Committed: No (excluded in `.gitignore` and `.dockerignore`)

**`.venv/`, `.pytest_cache/`, `.mypy_cache/`, `.ruff_cache/`, `.hypothesis/`:**

- Purpose: Local environment and tooling caches.
- Generated: Yes
- Committed: No (excluded in `.gitignore` and `.dockerignore`)

**`PLAN.md`, `REQUIREMENTS.md`, `EXECUTION_PLAN.md`:**

- Purpose: Local working planning docs present in workspace root.
- Generated: Manual
- Committed: No (explicitly excluded in `.gitignore`)

---

*Structure analysis: 2026-12-03*
