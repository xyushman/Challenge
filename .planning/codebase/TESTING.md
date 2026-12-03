---
last_mapped_commit: e95acb348cd955e68ba895782e429e043b206293
last_mapped_at: 2026-12-03
---
# Testing Patterns

**Analysis Date:** 2026-12-03

## Test Framework

**Runner:**

- `pytest` `8.3.4` (`pyproject.toml` `[tool.pytest.ini_options]`)
- Config: `pyproject.toml` (`minversion = "8.0"`, `testpaths = ["tests"]`, `pythonpath = ["src"]`, `addopts = "-q --strict-markers --strict-config"`)
- Custom markers: `slow`, `quantlib` (registered in `pyproject.toml`)

**Assertion Library:**

- Built-in Python `assert` with `pytest.approx` (absolute tolerances `1e-6` to `1e-12`, relative tolerances `1e-9` to `1e-12`) and `pytest.raises(..., match=...)`

**Property-Based & HTTP Testing:**

- `hypothesis` `6.123.2` for invariant properties over generated instruments (`tests/property/test_pricing_invariants.py`)
- `fastapi.testclient.TestClient` (backed by `httpx` `0.28.1`) for HTTP integration tests (`tests/integration/test_api_and_io.py`)

**Run Commands:**

```bash
python -m pytest                                                              # Run all tests (or `make test`)
python -m pytest --cov=src/yubi_bond --cov-report=term-missing --cov-report=html  # Branch coverage (or `make cov`)
python -m ruff check src tests && python -m ruff format --check src tests     # Lint & format check (or `make lint`)
python -m mypy src                                                            # Strict type check (or `make type`)
```

## Test File Organization

**Location:**

- Separate `tests/` directory organized by verification strategy rather than mirroring every source file.

**Naming:**

- `test_<category_or_module>.py`

**Structure:**

```text
tests/
├── conftest.py                            # Shared make_bond(), bond, flat_curve fixtures
├── unit/
│   ├── test_calendar.py                   # Business-day rolling, add_months, EOM, business_days_between
│   ├── test_daycount.py                   # Known fractions, ICMA context, additivity, sign reversal
│   └── test_schedule.py                   # Regular grid, short/long stubs, EOM, frequencies
├── golden/
│   └── test_reference_values.py           # Closed-form par, zero-coupon, ACT/365F, par bootstrap, amortization
├── property/
│   └── test_pricing_invariants.py         # Hypothesis round-trips, monotonicity, DV01 agreement, exponent ladder
├── adversarial/
│   └── test_invalid_inputs.py             # Invalid TermSheets, non-finite values, degenerate curves, malformed CSVs, CLI error code
└── integration/
    └── test_api_and_io.py                 # FastAPI endpoints, error envelopes, sample book parity across API/CLI/service
```

## Test Structure

**Suite Organization:**

```python
def _bond(**overrides: object) -> TermSheet:
    payload: dict[str, object] = { ... }
    payload.update(overrides)
    return TermSheet(**payload)

def test_par_bond_prices_at_par_on_a_coupon_date() -> None:
    priced = price_bond(_bond(), date(2025, 1, 1), yield_rate=0.07)
    assert priced.clean_price == pytest.approx(100.0, abs=1e-9)
```

**Patterns:**

- **Factory helpers over heavy fixtures:** Each test module defines a lightweight local `_bond(...)`, `_schedule(...)`, or `_bond_payload(...)` helper with `**overrides` (`tests/conftest.py` also provides `make_bond`).
- **Parametrization:** `@pytest.mark.parametrize` is used in `tests/adversarial/test_invalid_inputs.py` for invalid term sheets, settlement boundary dates, non-finite floats (`nan`, `inf`, `-inf`), and degenerate curves.
- **Independent Oracles:** `tests/golden/test_reference_values.py` compares engine results against independent closed-form formulas rather than hardcoded snapshots.
- **Cross-Adapter Parity:** `tests/integration/test_api_and_io.py` prices `sample/bonds.csv` via `service.price_book()`, `GET /api/demo`, and `cli.main(["price", ...])` and asserts numerical equality.

## Mocking

**Framework:** None used (no `unittest.mock`, `monkeypatch`, or network mocks).

**Patterns:**

- Temporary files use pytest's built-in `tmp_path: Path` fixture (`tests/adversarial/test_invalid_inputs.py`, `tests/integration/test_api_and_io.py`).
- CLI output capture uses `capsys: pytest.CaptureFixture[str]`.
- HTTP routes are tested against the real FastAPI `app` via `TestClient(app)` (`scope="module"` fixture in `tests/integration/test_api_and_io.py`).

**What to Mock:**

- Nothing in domain/app/adapter tests; the engine is hermetic with no external network/DB dependencies.

**What NOT to Mock:**

- Do not mock `price_bond`, `generate_schedule`, `build_cashflows`, or CSV loaders in integration tests; parity assertions depend on real execution.

## Fixtures and Factories

**Test Data:**

- `tests/conftest.py` defines `make_bond(**overrides)` plus `bond` and `flat_curve` fixtures.
- `tests/property/test_pricing_invariants.py` defines a `@st.composite` strategy `instruments(draw)` sampling tenors (2–20y), frequencies (`[1, 2, 4]`), coupons (`0`, `0.0425`, `0.0718`, `0.115`), 6 day counts, and random valid settlement offsets, run with `max_examples=80, deadline=None`.
- `sample/bonds.csv` and `sample/curve.csv` serve as the integration test fixture book.

**Location:**

- Shared fixtures in `tests/conftest.py`; module-specific factories inline in each test file.

## Coverage

**Requirements:** No hard percentage threshold enforced in `pyproject.toml`, though branch coverage is configured (`branch = true` on `src/yubi_bond`).

**Exclusions (`pyproject.toml`):**

- `pragma: no cover`, `if TYPE_CHECKING:`, `raise NotImplementedError`.

**View Coverage:**

```bash
python -m pytest --cov=src/yubi_bond --cov-report=term-missing --cov-report=html
```

## Test Types

**Unit Tests (`tests/unit/`):**

- Calendar arithmetic (`FOLLOWING`, `PRECEDING`, `MODIFIED_FOLLOWING`, `UNADJUSTED`, `add_months`, `business_days_between`)
- Day-count fractions (`ACT/365F`, `ACT/360`, `ACT/ACT ISDA`, `30/360 US`, `30E/360`, `30E/360 ISDA`, `ACT/ACT ICMA`)
- Schedule generation (regular, short front stub, long front stub quasi-periods, EOM, annual)

**Golden Tests (`tests/golden/`):**

- Par identity, zero-coupon closed form, ACT/365F accrued interest, sequential par-curve bootstrap, flat zero-curve exponential discounting, amortizing principal reconciliation.

**Property Tests (`tests/property/`):**

- Hypothesis invariants: `clean -> yield -> clean` round-trip (`abs=1e-8`), `clean == dirty - accrued`, bounded accrual, strict price-yield monotonicity, unit-spaced coupon exponents, positive cash flows, analytic vs. numerical DV01 agreement (`relative_error < 1e-5`), sensitivity curve monotonicity.

**Adversarial Tests (`tests/adversarial/`):**

- Invalid `TermSheet` fields, bad amortization schedules, pre-issue/post-maturity settlement, `nan`/`inf`/`-inf`, missing pricing source, yield below `-frequency`, unbracketed solver, invalid curves, malformed CSVs with row-number reporting, CLI exit code `2` + JSON error contract.

**Integration Tests (`tests/integration/`):**

- End-to-end FastAPI endpoints (`/api/health`, `/api/meta`, `/api/price`, `/api/batch`, `/api/scenarios`, `/api/demand`, `/api/demo`, `/`) and CLI/API/service numerical parity.

**E2E / Browser Tests:**

- Not used (no Playwright/Selenium tests for `src/yubi_bond/web/app.js`).

## Common Patterns

**Yield / Price Round-Trip Testing (`tests/property/test_pricing_invariants.py`):**

```python
priced = price_bond(termsheet, settlement, yield_rate=yield_rate)
recovered = yield_from_clean(termsheet, settlement, priced.clean_price)
assert recovered == pytest.approx(yield_rate, abs=1e-8)
```

**Error Contract Testing (`tests/adversarial/test_invalid_inputs.py`, `tests/integration/test_api_and_io.py`):**

```python
with pytest.raises(ValidationError, match="issue date"):
    price_bond(_bond(), date(2023, 12, 31), yield_rate=0.07)
```

---

*Testing analysis: 2026-12-03*
