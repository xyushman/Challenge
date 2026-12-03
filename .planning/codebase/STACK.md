---
last_mapped_commit: e95acb348cd955e68ba895782e429e043b206293
last_mapped_at: 2026-12-03
---
# Technology Stack

**Analysis Date:** 2026-12-03

## Languages

**Primary:**

- Python 3.12 (`requires-python = ">=3.12"` in `pyproject.toml`) - Domain pricing core, application services, CLI, HTTP API, CSV IO, and test suite

**Secondary:**

- HTML5 / CSS3 / Vanilla JavaScript (ES6+) - Browser-based pricing console in `src/yubi_bond/web/index.html`, `src/yubi_bond/web/styles.css`, and `src/yubi_bond/web/app.js` (no frontend build step or bundler)

## Runtime

**Environment:**

- CPython 3.12 (`python:3.12-slim` base image in `Dockerfile`)
- Single-process ASGI server (`uvicorn` 0.34.0) for HTTP mode; synchronous CLI (`python -m yubi_bond` / `yubi-bond`) for batch/benchmark mode

**Package Manager:**

- `pip` + `pip-tools` (`pip-compile` target in `Makefile`)
- Lockfiles: present (`requirements.lock` for hash-pinned runtime dependencies; `requirements-dev.lock` for hash-pinned runtime + dev dependencies)
- Build backend: `setuptools>=75` and `wheel` (`setuptools.build_meta` in `pyproject.toml`)

## Frameworks

**Core:**

- FastAPI `0.115.6` (`starlette==0.41.3`, `anyio==4.16.0`) - HTTP API, OpenAPI schema (`/api/docs`, `/api/openapi.json`), exception handlers, static file serving (`src/yubi_bond/adapters/api.py`)
- Pydantic `2.10.4` (`pydantic-core==2.27.2`, `annotated-types==0.8.0`) - Request schemas (`src/yubi_bond/adapters/schemas.py`) and immutable `TermSheet` domain model (`src/yubi_bond/domain/termsheet.py`)
- Uvicorn `0.34.0` (`click==8.5.1`, `h11==0.16.0`) - ASGI server (`src/yubi_bond/adapters/cli.py`, `Makefile`)

**Testing:**

- pytest `8.3.4` (`pyproject.toml` `[tool.pytest.ini_options]`) - Unit, golden, property, adversarial, and integration tests under `tests/`
- pytest-cov `6.0.0` (`coverage==7.18.0`) - Branch coverage measurement (`branch = true` on `src/yubi_bond`)
- Hypothesis `6.123.2` (`sortedcontainers==2.4.0`, `attrs==26.1.0`) - Property-based testing of pricing invariants (`tests/property/test_pricing_invariants.py`)
- httpx `0.28.1` - Underlying transport for FastAPI `TestClient` in `tests/integration/test_api_and_io.py`

**Build/Dev:**

- Ruff `0.8.6` - Linter and formatter (`pyproject.toml` `[tool.ruff]`, line-length 100, target `py312`)
- MyPy `1.14.1` (`mypy-extensions==1.2.0`) - Strict static type checking on `src/` (`strict = true`, `src/yubi_bond/py.typed` PEP 561 marker)
- Docker (syntax `docker/dockerfile:1.7`) - Multi-stage container build (`builder` wheel stage + `runtime` non-root `appuser` stage in `Dockerfile`)

## Key Dependencies

**Critical:**

- `fastapi==0.115.6` - Exposes `/api/*` endpoints and serves static console assets (`src/yubi_bond/adapters/api.py`)
- `pydantic==2.10.4` - Enforces strict `extra="forbid"` input validation on `TermSheet`, `AmortizationEntry`, and API request schemas
- `uvicorn==0.34.0` - Serves `yubi_bond.adapters.api:app` via `make serve` or `yubi-bond serve`

**Standard Library Foundations (Zero Numerical Third-Party Dependencies):**

- `datetime.date`, `datetime.timedelta`, `calendar` - Timezone-naive calendar arithmetic (`src/yubi_bond/domain/calendar.py`, `src/yubi_bond/domain/schedule.py`)
- `fractions.Fraction` - Exact rational day-count fractions and stub scaling (`src/yubi_bond/domain/daycount.py`, `src/yubi_bond/domain/cashflow.py`)
- `decimal.Decimal` (`ROUND_HALF_EVEN`) - Coupon, principal, and `Money` quantization (`src/yubi_bond/domain/types.py`, `src/yubi_bond/domain/cashflow.py`)
- `math` - Exponential discounting (`math.exp`, `math.log`) and finiteness checks (`src/yubi_bond/domain/curve.py`, `src/yubi_bond/domain/pricing.py`)
- `argparse`, `csv`, `json`, `statistics`, `random` - CLI subcommands, strict CSV ingestion, JSON serialization, seeded synthetic book generation (`src/yubi_bond/adapters/cli.py`, `src/yubi_bond/adapters/io_csv.py`, `src/yubi_bond/app/synthetic.py`)

**Infrastructure:**

- `pip-tools==7.4.1` (installed on demand in `make lock`) - Generates `requirements.lock` and `requirements-dev.lock` with SHA-256 hashes

## Configuration

**Environment:**

- Configured via `Settings` frozen dataclass in `src/yubi_bond/config.py`:
  - `YUBI_HOST` (default `"0.0.0.0"`)
  - `YUBI_PORT` (default `"8000"`)
  - `YUBI_LOG_LEVEL` (default `"info"`)
  - `YUBI_SAMPLE_DIR` (optional override; falls back to `cwd/sample`, `root/sample`, `root.parent/sample`)
- Container defaults in `Dockerfile`: `PYTHONUNBUFFERED=1`, `PYTHONDONTWRITEBYTECODE=1`, `PYTHONHASHSEED=0`, `YUBI_PORT=8000`, `YUBI_SAMPLE_DIR=/app/sample`
- `.gitignore` excludes `.env` and `.env.*` (none present in repository)

**Build:**

- `pyproject.toml` - Package metadata, entry point `yubi-bond = "yubi_bond.adapters.cli:main"`, package data (`py.typed`, `yubi_bond.web`), Ruff, MyPy, Pytest, Coverage settings
- `Makefile` - Targets: `setup`, `lock`, `run`, `serve`, `test`, `cov`, `lint`, `type`, `fmt`, `bench`, `docker-build`, `docker-run`, `docker-serve`, `freeze`, `clean`
- `Dockerfile` / `.dockerignore` - Hermetic multi-stage build

## Platform Requirements

**Development:**

- Python `>=3.12`, `pip`, optional GNU `make` and `docker`
- No C extensions, GPU, QuantLib, NumPy, or external database required (Note: `pyproject.toml` has a `[tool.mypy.overrides]` stub for `numpy.*` and a pytest marker `quantlib`, neither of which is installed or imported in `src/` or `tests/`)

**Production:**

- Docker container (`python:3.12-slim`) running as non-root `appuser` (UID `10001`), exposing port `8000`
- Default container command (`CMD`): prices `sample/bonds.csv` against `sample/curve.csv` as of `2026-12-05` and writes `out/results.json`
- Server mode (`serve`): stateless HTTP API + vanilla JS console on `0.0.0.0:8000`

---

*Stack analysis: 2026-12-03*
