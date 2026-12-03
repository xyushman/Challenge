---
last_mapped_commit: e95acb348cd955e68ba895782e429e043b206293
last_mapped_at: 2026-12-03
---
# External Integrations

**Analysis Date:** 2026-12-03

## APIs & External Services

**External Financial / Market Data APIs:**

- None - The engine is intentionally hermetic with no live market data feeds, external pricing APIs, or QuantLib runtime dependency (`README.md`, `src/yubi_bond/config.py`).

**Internal HTTP API Surface (Exposed by FastAPI in `src/yubi_bond/adapters/api.py`):**

- `GET /api/health` - Liveness, engine version, uptime, and in-memory priced-instrument counter
- `GET /api/meta` - Supported day-count conventions, calendars, business-day conventions, frequencies, and `DEFAULT_PILLARS` benchmark curve
- `POST /api/price` - Single-instrument valuation (curve, yield, or clean price + optional sensitivity series)
- `POST /api/batch` - Portfolio pricing and book-level risk aggregation (max 5,000 bonds per request in `src/yubi_bond/adapters/schemas.py`)
- `POST /api/scenarios` - Parallel curve-shock ladder across a book (1 to 21 shocks in bp)
- `POST /api/demand` - Price elasticity overlay (`constant` or `linear` demand curve, marginal revenue, revenue-maximizing price)
- `GET /api/demo` - Prices `sample/bonds.csv` against `sample/curve.csv`
- `GET /api/demo/scenarios` - Parallel shock ladder on the shipped sample book
- `GET /api/docs` / `GET /api/openapi.json` - Interactive Swagger/OpenAPI reference
- `GET /` & `/static/*` - Serves the single-page vanilla JS console (`src/yubi_bond/web/`)

## Data Storage

**Databases:**

- None - Service is completely stateless; all state comes from request payloads or local CSV inputs.

**File Storage:**

- Local filesystem only:
  - Input CSVs: `sample/bonds.csv` (12 sample INR instruments) and `sample/curve.csv` (10 zero-rate pillars) read via `src/yubi_bond/adapters/io_csv.py`
  - Output JSONs: `out/results.json` (default CLI `price` output) and `benchmarks/results/latest.json` (default CLI `bench` output) written via `write_json()` in `src/yubi_bond/adapters/io_csv.py`
  - Fallback benchmark curve: `DEFAULT_PILLARS` hardcoded in `src/yubi_bond/config.py`

**Caching:**

- Process-local `@lru_cache(maxsize=4)` on `_sample_book()` in `src/yubi_bond/adapters/api.py` to avoid re-parsing `sample/bonds.csv` and `sample/curve.csv` on repeated `/api/demo` calls

## Authentication & Identity

**Auth Provider:**

- None - No authentication, authorization, API keys, sessions, or user identity layer is implemented; designed for local/evaluation single-tenant execution.

## Monitoring & Observability

**Error Tracking:**

- None (no Sentry, OpenTelemetry, etc.)
- Typed error contract: all domain/IO exceptions subclass `YubiBondError` (`src/yubi_bond/domain/errors.py`), serialized to `{"error": {"code": ..., "message": ...}}` with HTTP `422` in `src/yubi_bond/adapters/api.py` or JSON to `stderr` with exit code `2` in `src/yubi_bond/adapters/cli.py`.

**Logs:**

- Standard `uvicorn` logging configured via `settings.log_level` (`YUBI_LOG_LEVEL`, default `"info"`)
- CLI commands print human-readable summaries to `stdout` and structured JSON errors to `stderr` (`src/yubi_bond/adapters/cli.py`)
- In-memory `_COUNTER["priced"]` and `_STARTED_AT` uptime exposed on `GET /api/health` (`src/yubi_bond/adapters/api.py`)

## CI/CD & Deployment

**Hosting:**

- Containerized deployment via `Dockerfile` (`python:3.12-slim` multi-stage build, non-root `appuser`, port `8000`)

**CI Pipeline:**

- None detected in repository (no `.github/workflows/` or CI config files present); verification is run locally via `Makefile` targets (`make test`, `make lint`, `make type`, `make docker-run`).

## Environment Configuration

**Required env vars:**

- None required to run; all settings have defaults in `src/yubi_bond/config.py` (`YUBI_HOST`, `YUBI_PORT`, `YUBI_LOG_LEVEL`, `YUBI_SAMPLE_DIR`).

**Secrets location:**

- Not applicable (no secrets, API tokens, or credentials used; `.env` / `.env.*` gitignored).

## Webhooks & Callbacks

**Incoming:**

- None

**Outgoing:**

- None

---

*Integration audit: 2026-12-03*
