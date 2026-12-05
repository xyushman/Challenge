# Technical Defense

This is the preparation document for the live defense. It maps the four
evaluation pillars to concrete evidence, then lists the questions a reviewer is
likely to ask and the answer grounded in this repository.

---

## 1. The 60-second opening

> Yubi Bond Engine is a deterministic fixed-income pricer with one pure core and
> three edges: a FastAPI/React console, a CLI, and CSV ingestion. It prices
> vanilla fixed-rate bonds on a zero or par curve, solves yield, computes
> duration, convexity, DV01, portfolio shocks, and a primary-issuance demand
> overlay. The design bet is that correctness should be provable: exact
> `Fraction` and `Decimal` math on the audit-sensitive path, closed-form golden
> tests, Hypothesis invariants, a golden book, and an identical checksum across
> worker counts. The full suite is 160 tests at 90% total and 95% domain
> coverage, the container builds and runs in 41.7 seconds, and the engine prices
> 20,000 bonds at 11,345 bonds/s on eight workers (14,684 bonds/s on a 10× book).

Then point to the architecture diagram and the benchmark table.

---

## 2. Four-pillar mapping

### Pillar 1 — Correctness and System Invariants (35%)

| Claim | Evidence |
|---|---|
| Clean/dirty/accrued identity | `tests/property/test_pricing_invariants.py::test_clean_price_is_dirty_minus_accrued_and_accrual_is_bounded`; every `PricingResult` carries the gap in `invariants` |
| Yield round trip | `test_yield_survives_a_clean_price_round_trip`, tolerance $10^{-9}$ against a $10^{-10}$ solver residual |
| Price monotone in yield | `test_price_is_strictly_decreasing_in_yield` |
| Exponent ladder | `test_coupon_exponents_form_a_unit_ladder`; regression for AI Incident 1 |
| Cash-flow reconciliation | `test_every_cash_flow_is_positive_and_principal_reconciles`; discounted flows sum to dirty |
| DV01 parity | analytic $P D_{\text{mod}}10^{-4}$ vs central ±1 bp reprice, relative error gate $10^{-4}$ |
| Par identity | `tests/golden/test_reference_values.py` prices a par bond at 100 on a coupon date |
| Par bootstrap | built zero curve reprices par instruments at 100 |
| Zero-coupon closed form | $P=F(1+y/f)^{-e}$ |
| Determinism under parallelism | `2022835.674706` at 20k and `20229148.265581` at 200k across worker counts |
| Adapter parity | HTTP, CLI, and CSV produce the same book in `tests/integration/test_api_and_io.py` |
| Sample-book golden | exact equality with `sample/expected.json` |

The important distinction: these are invariants, not memorised outputs. The
sample golden file is one check; the property suite is the general proof
strategy.

### Pillar 2 — Software Engineering Rigor and Maintainability (25%)

| Claim | Evidence |
|---|---|
| Hexagonal layering | `adapters → app → domain`; domain imports no framework, filesystem, environment, or clock |
| Strict typing | `mypy --strict` clean over `src` and `index.py` |
| Lint and format | Ruff clean, 100-character line length, import order enforced |
| Coverage gate | CI fails below 90% on `src/yubi_bond/domain/*` |
| Dependency pinning | hash-pinned `requirements.lock` and `requirements-dev.lock`; `--require-hashes --no-deps` |
| Reproducible container | digest-pinned `python:3.12-slim`, non-root UID 10001, no network at run time |
| CI | lint, type, tests, coverage gate, timed container build/run, frontend build |
| Documentation | README, architecture, testing, benchmarks, AI audit, defense, submission |
| Failure model | one typed exception hierarchy and consistent HTTP envelopes |
| Frontend quality | React 19 + TypeScript, deterministic Vite build, committed `dist`, light/dark, KaTeX |

### Pillar 3 — Performance Optimization and Quantitative Depth (20%)

| Claim | Evidence |
|---|---|
| 20,000-bond stress workload | `benchmarks/w1.json` through `w8.json` |
| p50 / p95 / p99 reported | yes, nearest-rank over per-bond samples |
| Throughput | 4,226.4 / 6,730.4 / 9,818.9 / 11,344.8 bonds/s at 1/2/4/8 workers |
| 10× experiment | 200,000 bonds: 9,746.1 bonds/s at 4 workers, 14,683.6 at 8 |
| Scaling | 2.32× at 4 workers, 2.68× at 8; 58.1% and 33.6% efficiency |
| Schedule cache | measured 5.75% warm vs 4.75% cold; throughput unchanged, so reuse is within-bond |
| Deterministic parallel result | identical checksums at 20k and 200k across worker counts |
| Container gate | 40.7 s build + 1.03 s run = 41.7 s total |
| Bottleneck analysis | Python object overhead, result serialisation, IPC at scale |
| 10× remediation | chunked streaming, vectorised discounting, Arrow, deterministic sharding |

The performance story is quantitative but not overclaimed: no cross-node
number, no memory benchmark, and no million-bond runtime claim.

### Pillar 4 — Technical Defense and Architectural Mastery (20%)

| Claim | Evidence |
|---|---|
| Derive the price/yield formula | §6.4 of `ARCHITECTURE.md`; whiteboard script below |
| Derive duration, convexity, DV01 | §6.6 of `ARCHITECTURE.md` |
| Explain par bootstrap | §6.5 of `ARCHITECTURE.md` |
| Explain every convention choice | README “Conventions, stated explicitly” |
| Defend trade-offs | §7 below; `SUBMISSION.md` §7 |
| Live modification drill | §8 below |
| Honest limits | scope section in README and `TESTING.md` §9 |
| AI audit | `docs/ai-log.md` with four concrete incidents |

---

## 3. Whiteboard derivations

### 3.1 Price from yield

Start from the definition of yield as a constant per-period compound rate. A
cash flow $k$ periods away is discounted by $(1+y/f)^{-k}$. For a mid-period
settlement, the first flow is $w$ periods away, where $w\in(0,1]$ is the
remaining fraction of the current coupon period:

$$
P_{\text{dirty}}(y)=\sum_i CF_i(1+y/f)^{-(w+k_i)}.
$$

Clean price subtracts accrued:

$$
P_{\text{clean}}=P_{\text{dirty}}-AI.
$$

Why exponents must come from the schedule: if you filter out past flows and
re-index from zero, the first surviving flow gets exponent $w$ but the second
gets $w+1$ only if the first surviving flow is exactly one period after
settlement. For a mid-period zero-coupon or amortising bond it is not, so the
filtered index silently shifts every exponent. The fix indexes against the full
schedule and subtracts elapsed periods.

### 3.2 Yield from price

Solve $g(y)=P(y)-P^\*=0$ with Newton:

$$
y_{n+1}=y_n-\frac{g(y_n)}{g'(y_n)}.
$$

The derivative is analytic:

$$
g'(y)=-\sum_i \frac{(w+k_i)/f\cdot CF_i}{(1+y/f)^{w+k_i+1}}.
$$

The solver brackets the root and bisects if a Newton step leaves the bracket.
That is why a pathological input cannot produce a divergent iteration. The
residual is checked by repricing.

### 3.3 Duration and convexity

Macaulay duration is the PV-weighted average time:

$$
D_{\text{mac}}=\frac{\sum_i t_i PV_i}{P}.
$$

Modified duration converts to a price sensitivity:

$$
D_{\text{mod}}=\frac{D_{\text{mac}}}{1+y/f}.
$$

A first-order approximation of a price change is

$$
\frac{\Delta P}{P}\approx -D_{\text{mod}}\Delta y.
$$

DV01 is the price change for a one-basis-point rise:

$$
DV01=P\,D_{\text{mod}}\cdot 10^{-4}.
$$

The code cross-checks this analytic value with a central difference:

$$
DV01_{\text{num}}=\frac{P(y+10^{-4})-P(y-10^{-4})}{2}.
$$

Agreement is a real invariant because both measure sensitivity to the same
yield variable. Curve DV01 is different: it bumps the zero curve, so it is
reported separately and not compared to yield DV01.

### 3.4 Par bootstrap

A par bond pays the par yield as its coupon and redeems at par, so its price is
100. For the $n$-th pillar:

$$
1=\sum_{j=1}^{n-1}\frac{c_n}{f}DF(t_j)
  +\left(1+\frac{c_n}{f}\right)DF(t_n).
$$

Solve for the only unknown:

$$
DF(t_n)=
\frac{1-\sum_{j=1}^{n-1}(c_n/f)DF(t_j)}
     {1+c_n/f}.
$$

Convert to a zero rate:

$$
z_n=-\frac{\ln DF(t_n)}{t_n}.
$$

Repeat for each pillar. The implementation shortens the final accrual for a
stub and supports $f\in\{1,2,4,12\}$.

---

## 4. Likely questions and answers

### “Why Python? A pricing engine should be fast.”

Because the scoring problem is correctness-heavy, and Python buys Hypothesis,
strict typing, and a readable audit trail. The measured 11,345 bonds/s on eight
workers is enough for a 20,000-bond book in 1.76 s, and a 200,000-bond book in
13.6 s. The performance escape hatch
is explicit: vectorise the discounting loop or move it to a compiled kernel
without changing the domain contracts. A Rust rewrite would trade 2–3× velocity
for a narrower test ecosystem and a harder review story.

### “Why not use QuantLib?”

QuantLib is a large C++ runtime with its own conventions. Using it would make
the engine a wrapper and would weaken the defense: the reviewer would be
auditing QuantLib, not this code. Instead, golden tests use independent
closed forms (par identity, zero-coupon discount, ACT/365F accrual, par
bootstrap). Those run everywhere and are easy to check by hand. QuantLib would
be a useful optional oracle, but it is not a runtime dependency.

### “Why `Fraction` and `Decimal` instead of floats everywhere?”

Because a one-day stub error can move a coupon by a cent, and a cent is visible.
Day counts and stub factors are exact rationals; coupons and principal are
`Decimal` with ISO-4217 minor units and `ROUND_HALF_EVEN`. Discounting and
analytics use `float64` because their error is far below quoting precision
(prices to $10^{-6}$, yields to $10^{-8}$). The mixed-precision boundary is
deliberate and documented.

### “How do you know the schedule is right?”

Three ways. First, unit tests pin regular, short-stub, long-stub, EOM, and
frequency cases. Second, property tests assert contiguity, start at issue, end
at maturity, and a unit exponent ladder. Third, the sample golden file breaks if
any schedule change alters a priced value. The maturity-anchored grid also means
the final coupon cannot accidentally become a stub.

### “What is the hardest convention you implemented?”

ACT/ACT ICMA with long stubs. The schedule exposes quasi-periods; the day-count
function integrates the accrual interval over each quasi-period and divides by
that quasi-period's length. The unit test
`test_icma_regular_period_is_exactly_one_over_frequency` checks the regular
case, and `test_icma_partial_period` checks a partial period. For a long stub,
the bond has one payment but several quasi-periods, which is exactly where a
naive “days/365” implementation fails.

### “How do you handle EOM and business-day rolls?”

The schedule anchors on maturity. If EOM is true and the anchor is month-end,
every coupon date is pinned to month-end. Accrual dates are unadjusted; only
payment dates are rolled by the business-day convention. This separation is the
classic source of one-day pricing errors, so it is stated in the README and
tested directly.

### “What happens if settlement is on a coupon date?”

That coupon is excluded; the seller keeps it. This is a stated convention, not
an accident. The accrued interest is zero at that point, and the first remaining
flow is one full period away.

### “How do you test determinism under concurrency?”

The benchmark generates the same seeded book, prices it sequentially and with
four processes, and sums dirty prices in a fixed order. Both runs report
`2022835.674706`. The test is meaningful because the checksum covers every
priced value. There is no hash-order or wall-clock input in the priced payload.

### “What is the biggest bug the AI produced?”

The discount-exponent bug. The first implementation filtered cash flows and
re-indexed from zero. That is invisible on a coupon date and wrong for any
mid-period zero-coupon or amortising bond. Hypothesis generated settlements
inside coupon periods and the exponent-ladder test failed. The fix indexes
against the full schedule. The second real bug was a React schema mismatch that
rendered an empty scenario table with HTTP 200; the third was native dropdowns
breaking the dark theme; the fourth was a hardcoded dollar sign on an INR
portfolio. All four are in `docs/ai-log.md`.

### “How do you prevent overfitting to the sample book?”

The sample book is 12 instruments; the benchmark is 20,000 generated
instruments; the property suite generates random conventions, frequencies,
stubs, and settlements. There are no fixture-keyed lookups in `src/`. The
sample file is a golden contract, not a lookup table. The adversarial suite
feeds dates and values outside the sample range.

### “What is the role of AI at runtime?”

None. No model, API key, or network call is in the runtime path. AI was a
development tool; every generated number is checked by a test or a closed form.
The audit log records the incidents, including the wrong ones.

### “What breaks in 2027?”

The US and UK holiday sets end in 2026 and the Indian set ends in 2027. Dates
beyond that silently lose holidays. This is a real limit: a production calendar
would need a maintained holiday service or an expanded static set. It is
documented in `TESTING.md` and the README scope section.

### “What happens at 10× scale?”

At 200,000 bonds the engine measured 20.5 s on 4 workers and 13.6 s on 8
(9,746 and 14,684 bonds/s). Projecting the same rates, 1,000,000 bonds is about
102.6 s on 4 workers or 68.1 s on 8. Those projections assume the book fits in
memory and result collection does not dominate. The bottlenecks
become process-pool serialisation, memory for result objects, and schedule-cache
pressure. The remediation is chunked streaming, vectorised discounting, Arrow
for large inputs, deterministic sharding by ISIN hash, and cross-node workers.
The current implementation is not claimed as a million-bond service.

### “Why is the container so fast?”

Because the runtime image copies a committed Vite bundle and installs only
hash-pinned Python wheels. There is no Node stage, no compiler stage, and no
network at runtime. The base image is digest-pinned. Measured clean-clone build
40.7 s and run 1.03 s; repeat no-cache rebuilds took 13.8-25.1 s plus 1.14-1.39 s run.

### “What about security?”

Every response carries `X-Request-ID`; inbound IDs are accepted only when they
match `[A-Za-z0-9._-]{1,64}`. Production responses set HSTS on HTTPS, a
restrictive CSP, `Permissions-Policy`, `X-Frame-Options: DENY`, and `nosniff`.
Bodies over `YUBI_MAX_BODY_BYTES` are rejected with 413 before parsing. Unknown
`/api/...` paths return a JSON error, not the SPA shell.

### “What would you do with one more week?”

Three things: a maintained holiday service, a vectorised batch path with the
same checksum contract, and an optional QuantLib parity job in CI (dev-only,
not runtime). After that, callable bonds would be the next domain feature, but
they need a model choice (tree vs Monte Carlo) and a separate risk story; they
are out of scope now.

---

## 5. Live-modification drills

### Drill A — add a day-count convention

1. Add the enum member in `domain/types.py`.
2. Add the fraction function and registry entry in `domain/daycount.py`.
3. Add a hand-derived unit test in `tests/unit/test_daycount.py`.
4. Add the convention to the README table and `/api/meta`.
5. Run `pytest`, `ruff`, and `mypy`.

The pricing loop does not change. That is the point of the registry.

### Drill B — add a curve interpolation mode

1. Add the literal to `CurveInterp` and `_VALID_INTERP`.
2. Implement the segment function in `domain/curve.py`.
3. Add a bootstrap test and a `log_df`-style forward test.
4. Add the option to `CurveSchema` and the UI dropdown.
5. Re-run the golden book; it must not change for existing modes.

### Drill C — add a risk measure

1. Add the field to `PricingResult`.
2. Compute it in `_risk_measures` or `domain/risk.py`.
3. Serialise it in `to_dict` and the TypeScript type.
4. Assert a closed-form value on a zero-coupon bond.
5. Keep the existing invariants; do not weaken the DV01 parity gate.

### Drill D — add a callable bond

This is intentionally not a small change. It needs an exercise model, a
decision rule, a tree or Monte Carlo engine, and a separate OAS risk story. The
honest answer in a defense is: it is out of scope, and here is the seam where it
would enter (`domain/pricing.py` plus a new `domain/callable.py`), without
pretending a one-line flag is enough.

---

## 6. Trade-off ledger

| Decision | Benefit | Cost | Mitigation |
|---|---|---|---|
| Python + pure domain | auditability, Hypothesis, fast iteration | per-bond overhead | schedule cache, inlined curve path, documented vectorisation escape hatch |
| `Fraction`/`Decimal` on audit path | exact stubs and coupons | slower than float | float only at analytics boundary |
| Hand-written solver | no external runtime, explicit bracket | less battle-tested than a library | bracket + bisection fallback + reprice verification |
| Committed `frontend/dist` | fast, hermetic container | binary-ish artifacts in git | CI rebuilds from source; Vite hashes are deterministic |
| No database | simple, stateless, portable | no persistence or multi-request state | state is the input file; service is stateless |
| Static calendars | deterministic, no network | stale after 2026/2027 | documented limit; holiday service is the next step |
| 12-bond sample book | fast evaluation | not a stress test | 20,000-bond benchmark is the stress evidence |
| Vanilla bonds only | defensible scope | no callable/floating/credit | explicit scope section; extension seam documented |

---

## 7. What not to claim

Do not claim:

- QuantLib parity; the project uses closed forms instead.
- Cross-node scaling; only single-host 1/2/4/8-worker runs are measured.
- Production readiness for a million-bond book; the remediation is described,
  not implemented.
- Live market data; the curve and book are illustrative INR data.
- Callable, floating, inflation-linked, or credit modelling.
- Browser automation in CI; UI checks were manual plus scripted DOM/network
  inspection.
- That AI is used at runtime; it is not.

The defense is stronger when the limits are stated before the reviewer finds
them.
