# Testing

The suite is organised by the kind of failure it is designed to catch. Unit
tests pin conventions; property tests attack invariants over random
instruments; golden tests compare against independent closed forms; adversarial
tests feed malformed or extreme input; integration tests prove that HTTP, CLI,
and CSV produce the same book.

Run everything with:

```bash
.venv\Scripts\python.exe -m pytest --cov
# or
make cov
```

---

## 1. Current result

| Gate | Command | Result |
|---|---|---|
| Tests | `pytest` | **160 passed**, 0 skipped, 0 xfailed |
| Total coverage | `pytest --cov` | **90%** |
| Domain coverage | `coverage report --include="src/yubi_bond/domain/*"` | **95%** |
| Lint | `ruff check src tests index.py` | clean |
| Format | `ruff format --check src tests index.py` | clean |
| Types | `mypy src index.py` | clean (`strict = true`) |
| Frontend build | `npm --prefix frontend run build` | succeeds, deterministic hashed assets |
| Browser console | landing, console, portfolio, scenarios, issuance | 0 errors, 0 failed requests |
| Docker | clean-clone build + cold run; final no-cache rebuild + run | 40.7 s + 1.03 s = **41.7 s**; 13.8-25.1 s + 1.14-1.39 s = **15.0-26.5 s** |

The CI workflow in `.github/workflows/ci.yml` repeats lint, type-check, tests,
the 90% domain coverage gate, the timed container build/run, and the frontend
production build on a clean runner.

---

## 2. Test inventory

| Suite | File | Tests | What it protects |
|---|---|---:|---|
| Unit | `tests/unit/test_calendar.py` | 17 | rolls, EOM, month arithmetic, joint calendars, registry extensibility |
| Unit | `tests/unit/test_daycount.py` | 21 | nine conventions, leap years, ICMA context, additivity, reversed dates |
| Unit | `tests/unit/test_schedule.py` | 13 | regular grid, short/long stubs, EOM, frequencies, contiguity |
| Unit | `tests/unit/test_risk.py` | 6 | parallel shifts, key rates, analytic/numerical DV01, zero-coupon risk |
| Unit | `tests/unit/test_elasticity.py` | 14 | power law, linear demand, revenue optimum, spread demand, clearing spread |
| Unit | `tests/unit/test_types.py` | 11 | enum stability, currency decimals, Money rounding and arithmetic |
| Property | `tests/property/test_pricing_invariants.py` | 7 | round-trip, clean/dirty, monotonicity, ladder, cash flows, DV01 parity |
| Golden | `tests/golden/test_reference_values.py` | 10 | par identity, zero-coupon closed form, par-curve bootstrap |
| Golden | `tests/golden/test_sample_expected.py` | 1 | exact book output against `sample/expected.json` |
| Adversarial | `tests/adversarial/test_invalid_inputs.py` | 37 | bad schemas, dates, NaNs, curves, CSV, CLI, error hierarchy |
| Integration | `tests/integration/test_api_and_io.py` | 23 | HTTP/CLI/CSV parity, demo endpoints, error envelopes, security headers |
| **Total** | | **160** | |

---

## 3. Property tests and the invariants they assert

`tests/property/test_pricing_invariants.py` generates random instruments with
Hypothesis: frequencies from 1 to 12, all supported day counts, short and long
stubs, EOM, zero-coupon, and amortising structures. Settlements are generated
inside coupon periods, which is where the original exponent bug lived.

### 3.1 Clean-price round trip

For a generated bond and yield $y$, start from a clean price, solve for the
yield, and reprice:

$$
\left|P_{\text{clean}}\!\left(\hat{y}\right)-P_{\text{clean}}\right|\le 10^{-9}.
$$

The solver residual tolerance is $10^{-10}$; the assertion leaves room only for
floating-point representation at the money boundary.

### 3.2 Clean, dirty, and accrued

For every result:

$$
P_{\text{dirty}}-P_{\text{clean}}-AI=0,
$$

and accrued is bounded by one coupon:

$$
0\le AI\le \frac{F\,c}{f}.
$$

The bound is checked with a small tolerance for end-of-period settlements.

### 3.3 Monotonicity

For $y_2>y_1$:

$$
P_{\text{dirty}}(y_2)<P_{\text{dirty}}(y_1).
$$

This is asserted, not sampled. It catches sign errors in the solver derivative
and discount-exponent errors that a single golden value would miss.

### 3.4 Coupon-exponent ladder

For consecutive remaining coupon dates $d_i,d_{i+1}$:

$$
e_{i+1}-e_i=1,
$$

where $e_i=w+k_i$. The first exponent satisfies $0<e_0\le 1$. This is the
regression test for AI Incident 1.

### 3.5 Cash-flow reconciliation

Every generated cash flow is positive, principal reconciles to face (or to the
amortisation schedule), and the sum of discounted flows equals the dirty price:

$$
\sum_i CF_i\,DF_i=P_{\text{dirty}}.
$$

### 3.6 Analytic versus numerical DV01

For a generated bond and a curve:

$$
\frac{\left|DV01_{\text{analytic}}-DV01_{\text{num}}\right|}
     {\max\left(\left|DV01_{\text{analytic}}\right|,10^{-9}\right)}
\le 10^{-4}.
$$

The actual observed error in the sample book is around $10^{-7}$ to $10^{-8}$.

### 3.7 Sensitivity-grid monotonicity

The 25-point clean-price grid returned for the console is strictly decreasing
in yield. This protects the chart from a non-monotone solver branch.

---

## 4. Golden references

Golden tests use independent formulas, not engine output:

| Test | Reference |
|---|---|
| Par bond on a coupon date | $P_{\text{clean}}=100$ when $c=y$ |
| Zero-coupon bond | $P_{\text{dirty}}=F(1+y/f)^{-e}$ |
| ACT/365F accrual | $\tau=(d_1-d_0)/365$ |
| Par-curve bootstrap | par instrument prices at 100 on the built zero curve |
| `log_df` interpolation | intra-segment instantaneous forwards are constant |
| Sample book | exact equality with committed `sample/expected.json` |

`sample/expected.json` is the contract for the shipped book at settlement
`2026-12-05`. Any change to pricing math, schedule construction, or
serialisation breaks this test before it can ship.

---

## 5. Adversarial coverage

The adversarial suite targets the failure modes the problem statement calls
out:

| Category | Cases |
|---|---|
| Schema | missing valuation source, unknown fields, wrong types, non-finite prices |
| Dates | settlement before issue, settlement on/after maturity, bad first coupon |
| Curves | fewer than two pillars, unsorted pillars, unknown kind, non-positive par pillar, reversed forward window |
| Amortisation | factors not summing to one, unordered dates |
| Solver | yield below the compounding bound, unbracketed root |
| CSV | unknown column, missing required column, malformed row with line number, empty book, missing file, non-numeric rate |
| CLI | bad file returns exit code 2 and JSON error; sample book validates |
| Errors | every engine failure shares `YubiBondError` |
| Extreme input | leap days, month ends, 100-year maturities, negative yields, zero coupons |

These are not fixture-keyed lookups. The engine is convention-driven; the tests
choose inputs that exercise each branch and assert a typed outcome.

---

## 6. Integration parity

`tests/integration/test_api_and_io.py` loads the same `sample/` book through
three paths:

1. FastAPI `TestClient` → `/api/demo` and `/api/batch`;
2. CLI `main(["price", ...])` → `out/results.json`;
3. direct CSV loaders → `PricingService.price_book`.

It asserts that all three produce the same prices, yields, durations, DV01, and
cash-flow counts. A serialisation rounding change, a different default curve, or
an adapter-specific shortcut fails here. It also checks:

- `/api/price` rejects settlement before issue with `VALIDATION_ERROR`;
- unknown `/api/...` paths return JSON, not the SPA shell;
- request IDs are accepted only when they match `[A-Za-z0-9._-]{1,64}`;
- security headers are present;
- `/api/scenarios` returns `columns` with `shock_bp`, `delta`, `delta_pct`;
- `/api/issuance` returns a clearing spread and ladder.

The scenario schema check exists because AI Incident 2 read the wrong field
names and rendered an empty table with HTTP 200.

---

## 7. Browser and screenshot verification

Screenshots in `docs/screenshots/` were captured from the running app at
`http://127.0.0.1:8000`. For each view the browser was checked for:

- zero console errors;
- zero failed network requests;
- expected text and values present in the DOM;
- light and dark theme rendering;
- responsive layout and the custom dropdown menu.

| View | Light | Dark |
|---|---|---|
| Landing | `landing.png` | `landing-dark.png` |
| Pricing console | `console-light.png` | `console-dark.png` |
| Portfolio | `portfolio.png` | `portfolio-dark.png` |
| Scenarios | `scenarios.png` | `scenarios-dark.png` |
| Primary issuance | `issuance.png` | `issuance-dark.png` |

The portfolio check caught a real defect: an INR book rendered `$1,195`
because the KPI hardcoded a dollar sign. The fix derives the currency from the
book rows and renders `₹1,195` with an `INR 1,200 face` subtitle. This is
recorded as AI Incident 4 in [`ai-log.md`](ai-log.md).

---

## 8. Determinism checks

The benchmark harness prices the same 20,000-instrument book at 1, 2, 4, and 8
workers. All four runs produce:

```
checksum = 2022835.674706
```

A 200,000-instrument run at 4 and 8 workers produces `20229148.265581` in both
cases. The checksum is a sum of dirty prices computed in a fixed order.
Identical checksums mean worker count, process boundaries, and scheduling do not
affect the result. The frontend production build is also deterministic:
rebuilding from unchanged source produces the same hashed asset names.

`generated_at` is the only non-reproducible field in CLI and benchmark JSON. It
is outside the priced payload and is excluded from golden comparisons.

---

## 9. What is not tested

Honest limits:

- No live market feed or exchange calendar service. Calendars are static sets
  through 2026 (US/UK) and 2027 (IN); later dates silently lose holidays.
- No callable, putable, floating-rate, inflation-linked, or credit-default
  modelling.
- No database or multi-request consistency layer. The service is stateless.
- No browser automation in CI; UI checks were manual plus scripted DOM and
  network inspection.
- QuantLib is not a runtime dependency and is not used as an oracle. Golden
  tests use closed-form identities instead, so the suite runs anywhere.
