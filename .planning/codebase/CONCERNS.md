---
last_mapped_commit: e95acb348cd955e68ba895782e429e043b206293
last_mapped_at: 2026-12-03
---
# Codebase Concerns

**Analysis Date:** 2026-12-03

## Tech Debt

**Accrued Interest Scaling vs. Coupon Period:**

- Issue: `accrued_interest()` in `src/yubi_bond/domain/cashflow.py:135` computes `termsheet.face * termsheet.coupon_rate * _to_decimal(Fraction(fraction))`, and `act_act_icma()` already scales by `1 / frequency`, which matches annual coupon rate for `ACT/ACT ICMA`, `ACT/365F`, etc. However, `stub_factor()` (`src/yubi_bond/domain/cashflow.py:42-61`) explicitly passes `quasi_periods=((q_start, q_end),)` to `year_fraction()` for each sub-period; if a user creates an `ACT/ACT ICMA` bond with a short/long stub, `year_fraction` behavior on partial quasi-periods vs. `period.quasi_periods` in `accrued_interest` relies on `act_act_icma` summing across all quasi-periods in `period.quasi_periods` without unit tests specifically asserting `accrued_interest` on a long-stub `ACT/ACT ICMA` bond.
- Files: `src/yubi_bond/domain/cashflow.py`, `src/yubi_bond/domain/daycount.py`
- Impact: Edge-case accrual on long-stub `ACT/ACT ICMA` instruments is not directly pinned by a golden test.
- Fix approach: Add golden/unit tests covering `accrued_interest()` and `stub_factor()` for short and long front/back stubs under `ACT/ACT ICMA`, `30/360 US`, and `ACT/365F`.

**Par-Curve Bootstrap Frequency & Pillar Assumptions:**

- Issue: `build_curve(..., kind="par")` in `src/yubi_bond/domain/curve.py:97-118` assumes annual coupons (`coupon_times = [float(k) for k in range(1, int(math.ceil(tenor)))]`) and does not support custom coupon frequencies or non-integer fractional par pillars cleanly (sub-annual par pillars skip the coupon loop and treat `par` as a 1-year coupon rate `(1 - 0)/(1 + par)` regardless of tenor).
- Files: `src/yubi_bond/domain/curve.py`, `src/yubi_bond/adapters/io_csv.py`
- Impact: Bootstrapping a `par` curve with semi-annual convention or sub-1Y tenors (e.g., `0.25`, `0.5`) yields inaccurate zero rates compared to market par-swap/bond bootstrapping.
- Fix approach: Parameterize par frequency on `build_curve()` / `CurveSchema` and handle sub-period tenors explicitly if `par` curves with tenors `< 1.0` are supported.

**`load_curve` CSV Row-Level Override:**

- Issue: In `src/yubi_bond/adapters/io_csv.py:105-108`, `kind` and `label` are mutated inside the `for line_number, raw in enumerate(reader, start=2):` loop if present on a row, meaning the last row silently wins over earlier rows or caller defaults. Also `load_curve` does not reject unknown CSV columns (unlike `load_bonds` which checks `unknown = set(reader.fieldnames) - BOND_COLUMNS`).
- Files: `src/yubi_bond/adapters/io_csv.py`
- Impact: Inconsistent strictness between `load_bonds()` and `load_curve()`.
- Fix approach: Validate allowed curve columns (`{"tenor", "rate", "kind", "label"}`) and verify `kind`/`label` consistency across rows.

**Unused / Stale Config Overrides:**

- Issue: `pyproject.toml:72-75` includes a `[[tool.mypy.overrides]]` block for `numpy.*` and line 86 registers a `quantlib` pytest marker, though neither `numpy` nor `quantlib` is in dependencies or tests. Additionally, `src/yubi_bond/adapters/cli.py:52` defaults `bench --out` to `benchmarks/results/latest.json` while `.dockerignore` excludes `benchmarks/` and no `benchmarks/` directory exists in the repo.
- Files: `pyproject.toml`, `src/yubi_bond/adapters/cli.py`
- Impact: Minor config noise; `bench` creates `benchmarks/results/latest.json` outside `out/`.
- Fix approach: Remove unused `numpy` override / align `bench --out` under `out/` if desired.

## Known Bugs / Edge Cases

**Off-Schedule Amortization Exponent Approximation:**

- Symptoms: When an `AmortizationEntry.date` does not match any coupon `accrual_end` date, `_exponent_for()` in `src/yubi_bond/domain/pricing.py:203-211` falls back to `year_fraction("ACT/365F", settlement, target) * termsheet.frequency`.
- Files: `src/yubi_bond/domain/pricing.py`
- Trigger: Defining an `AmortizationEntry` on a date that is not on the coupon schedule.
- Workaround: Place amortization dates on scheduled coupon dates (as done in `tests/golden/test_reference_values.py:100-114`).

**Batch & Scenario Endpoint Settlement Fallback:**

- Symptoms: In `src/yubi_bond/adapters/api.py:167-174` and `184-191`, when `settlement` is omitted and `trade_date` is provided to `/api/batch` or `/api/scenarios`, settlement is computed from `request.bonds[0]`'s `settlement_lag`, `cal`, and `bdc` and applied to the whole book; if neither is provided, it falls back to `date.today()` instead of `bonds[0].settlement_date()`.
- Files: `src/yubi_bond/adapters/api.py`
- Trigger: Calling `POST /api/batch` or `POST /api/scenarios` with mixed settlement lags/calendars across bonds and omitting `settlement`.
- Workaround: Always pass an explicit `settlement` date in batch/scenario requests.

**Non-Finite Float Validation Gaps in API Schemas & Demand/Curve:**

- Symptoms: `price_bond()` checks `math.isfinite()` on `yield_rate`, `clean_price`, `spread`, whereas `CurvePoint` (`src/yubi_bond/domain/curve.py`), `DemandCurve` (`src/yubi_bond/domain/elasticity.py`), and `parallel_shift` do not explicitly reject `NaN` or `inf` if invoked directly from Python (note JSON forbids `NaN`/`Infinity` over HTTP, and Pydantic bounds `ge`/`le` catch `NaN` in schemas).
- Files: `src/yubi_bond/domain/curve.py`, `src/yubi_bond/domain/elasticity.py`
- Trigger: Direct Python calls passing `float("nan")` or `float("inf")` into `CurvePoint` or `DemandCurve`.

## Security Considerations

**Unescaped HTML Interpolation in Web Console:**

- Risk: `src/yubi_bond/web/app.js` interpolates bond fields (`r.name`, `r.isin`, `r.rating`, `r.curve`, `meta.day_counts`) directly into `innerHTML` templates (e.g., lines `103`, `253-271`, `441-455`). While currently backed by local sample data or user-entered values, untrusted CSV/API data containing `<` or `>` could inject HTML/DOM in the browser.
- Files: `src/yubi_bond/web/app.js`
- Current mitigation: Single-user local console with no authentication/multi-user persistence.
- Recommendations: Add a small `escapeHtml()` helper or use `textContent` when rendering string fields from API responses.

**Unbounded In-Memory Request Counter:**

- Risk: `_COUNTER["priced"]` in `src/yubi_bond/adapters/api.py:36` is a plain dict mutated without a lock across FastAPI sync threadpool workers; not a security risk, but non-atomic under concurrent multi-thread updates and resets on restart.

## Performance Bottlenecks

**Per-Bond Pure-Python Schedule & Object Allocation in Book/Scenario Loops:**

- Problem: Each `price_bond()` call constructs a fresh `CouponPeriod` tuple, `CashFlow` tuple, `CashFlowView` tuple, and runs iterative Newton/bisection solving in pure Python (`~677 µs` p50, `~1,068 bonds/s` per `SUBMISSION.md`).
- Files: `src/yubi_bond/domain/schedule.py`, `src/yubi_bond/domain/cashflow.py`, `src/yubi_bond/domain/pricing.py`, `src/yubi_bond/app/service.py`
- Cause: Repeated `TermSheet.schedule()`, `Decimal`/`Fraction` conversions, and scalar Python loops per bond; `scenarios()` in `service.py:137-141` also calls `price_book()` once per shock, rebuilding schedules and cash flows for every bond on every shock even though only the curve changes.
- Improvement path: Precompute `schedule` and `flows` once per bond across scenario shocks, cache schedules by term-sheet key, or vectorize discounting for homogeneous books.

**Linear Scan in `YieldCurve.zero_rate` and `nl_365`:**

- Problem: `YieldCurve.zero_rate()` scans pillars linearly (`src/yubi_bond/domain/curve.py:50`) and `nl_365()` iterates day-by-day (`src/yubi_bond/domain/daycount.py:102-108`) instead of computing leap-year Feb-29 occurrences in O(1).
- Files: `src/yubi_bond/domain/curve.py`, `src/yubi_bond/domain/daycount.py`
- Cause: Simple sequential loops.
- Improvement path: Use `bisect` for large pillar counts if curves grow beyond ~20 pillars; count Feb 29 dates analytically in `nl_365` for long date spans.

## Fragile Areas

**Static Calendar Horizon (`_IN_HOLIDAYS`, `_US_HOLIDAYS`, `_UK_HOLIDAYS`):**

- Files: `src/yubi_bond/domain/calendar.py:42-133`
- Why fragile: Hardcoded holiday lists cover only 2024–2027 (IN) and 2025–2026 (US, UK). Bonds maturing in 2028–2041 (including instruments in `sample/bonds.csv`) roll only on weekends (`SATURDAY`, `SUNDAY`) beyond 2027 without warning.
- Safe modification: Load extended holiday calendars via `register_calendar()` or external calendar data if exact holiday rolling beyond 2027 is required.
- Test coverage: `tests/unit/test_calendar.py` tests 2024 and 2026 dates only.

**Implicit Coupling Between `TermSheet` and `pydantic`:**

- Files: `src/yubi_bond/domain/termsheet.py`
- Why fragile: Unlike the rest of `domain/`, `termsheet.py` subclasses `pydantic.BaseModel`, so invalid `TermSheet(...)` instantiation raises `pydantic.ValidationError` directly rather than `yubi_bond.domain.errors.ValidationError` (see `tests/adversarial/test_invalid_inputs.py:64`).
- Safe modification: Keep FastAPI's `RequestValidationError` handler and `io_csv.py`'s `try/except` wrapper aligned with `TermSheet` validator behavior.

## Scaling Limits

**Single-Process In-Memory Execution:**

- Current capacity: `BatchRequest.bonds` capped at `5,000` instruments (`src/yubi_bond/adapters/schemas.py:48`); `ScenarioRequest.shocks_bp` capped at `21` (`schemas.py:58`); `bench` handles 20,000–50,000 bonds sequentially in ~18–45 seconds.
- Limit: Single CPU core per request/CLI run; large CSV books load entirely into memory (`list[TermSheet]`).
- Scaling path: Reuse schedules across scenarios, shard `price_book()` across worker processes, and stream CSV/JSON output via `iter_batches()` (already present in `src/yubi_bond/adapters/io_csv.py:127` but currently unused).

## Dependencies at Risk

**Strict Hash-Pinned Lockfiles (`requirements.lock`, `requirements-dev.lock`):**

- Risk: Dependencies are locked with platform/version-specific wheels and hashes (`pip-compile` from `pyproject.toml`), including `fastapi==0.115.6` and `pydantic==2.10.4` (and `Dockerfile` pins Python `3.12-slim`).
- Impact: Upgrading Python minor versions or adding packages requires regenerating both lockfiles via `make lock` (`pip-tools==7.4.1`).

## Test Coverage Gaps

**Untested Modules and Features:**

- `src/yubi_bond/domain/daycount.py`: `nl_365` and `one_one` (`1/1`) have no dedicated unit tests in `tests/unit/test_daycount.py`.
- `src/yubi_bond/domain/risk.py`: `key_rate_durations()` and `curve_dv01()` are not directly asserted in `tests/`.
- `src/yubi_bond/domain/calendar.py`: `joint()`, `MODIFIED_PRECEDING`, `register_calendar()`, and `US`/`UK` calendars have no dedicated tests in `tests/unit/test_calendar.py`.
- `src/yubi_bond/domain/elasticity.py`: `implied_yield_move_bp()` is untested.
- `src/yubi_bond/adapters/cli.py`: `_cmd_bench()` and `_cmd_serve()` are not exercised in `tests/`.
- `src/yubi_bond/adapters/io_csv.py`: `iter_batches()` is unused and untested; `load_curve(..., kind="par")` via CSV is untested.
- `src/yubi_bond/web/`: Frontend vanilla JS (`app.js`, `index.html`, `styles.css`) has no automated browser/UI tests.
- Priority: Medium (core pricing, schedules, error contracts, and API/CLI parity are well-covered; risk helpers `key_rate_durations`/`curve_dv01` and `nl_365` are the highest-value gaps to cover next).

---

*Concerns audit: 2026-12-03*
