# Benchmarks and Performance Analysis

All numbers here come from the committed reports in `benchmarks/`. The reports
are produced by the same code path the API and CLI use; there is no benchmark
mock.

---

## 1. Executive summary

**20,000-bond book**

| Metric | 1 worker | 2 workers | 4 workers | 8 workers |
|---|---:|---:|---:|---:|
| Wall time | 4.732 s | 2.972 s | 2.037 s | 1.763 s |
| Throughput | 4,226.4 bonds/s | 6,730.4 bonds/s | 9,818.9 bonds/s | 11,344.8 bonds/s |
| p50 latency | 163.0 µs | 173.0 µs | 206.4 µs | 271.0 µs |
| p95 latency | 617.4 µs | 676.0 µs | 811.6 µs | 1,189.3 µs |
| p99 latency | 1,053.0 µs | 1,177.5 µs | 1,410.6 µs | 1,969.4 µs |
| Speedup vs 1 worker | 1.00× | 1.59× | 2.32× | 2.68× |
| Checksum | 2022835.674706 | 2022835.674706 | 2022835.674706 | 2022835.674706 |

**200,000-bond 10× book**

| Workers | Wall time | Throughput | p50 | p95 | p99 | Checksum |
|---:|---:|---:|---:|---:|---:|---:|
| 4 | 20.521 s | 9,746.1 bonds/s | 234.0 µs | 1,019.4 µs | 1,788.9 µs | 20229148.265581 |
| 8 | 13.621 s | 14,683.6 bonds/s | 288.4 µs | 1,279.2 µs | 2,231.8 µs | 20229148.265581 |

Three findings matter:

1. **Absolute throughput is high for an auditable Python pricer.** One worker
   prices 4,226 bonds/s; eight workers price 11,345 bonds/s on the 20k book.
2. **Parallel efficiency is modest.** Speedup is 2.32× at four workers and
   2.68× at eight. Result serialisation, process start-up, and memory-bandwidth
   contention dominate beyond two workers.
3. **The schedule cache is not the headline.** Warm and cold runs are within
   0.03% of each other. The cache avoids repeated `schedule()` work *inside* a
   single bond; it is not a cross-book speedup.

---

## 2. Environment

| Parameter | Value |
|---|---|
| Machine | 13th Gen Intel Core i7-13650HX, 14 cores / 20 logical processors |
| Memory | 23.7 GB |
| OS | Windows 11 Home Single Language, build 10.0.26300 |
| Python (benchmark interpreter) | CPython 3.12.16, `.venv` |
| Docker | 29.10.1, build c48360f |
| Engine version | 1.0.0 |
| Workload | 20,000 or 200,000 synthetic INR bonds, seed `20261203` |
| Curve | shipped INR benchmark, 10 pillars, `linear_zero` |
| Settlement | `2026-12-05` |
| Pricing mode | curve mode, no z-spread, full risk analytics |
| Worker model | `ProcessPoolExecutor`, contiguous shards |

The benchmark host is a laptop, not a tuned server. CPU frequency scaling and
background processes are not pinned or isolated, so absolute numbers are
indicative rather than a service-level guarantee. The checksum is the stable
part of the result.

The earlier `benchmarks/latest.json` report was produced by an older build,
lacked a worker count, and was not a genuine cold-cache baseline. It has been
removed; `w1-cold.json` is the supported cold-cache measurement.

---

## 3. Workload definition

`app/synthetic.py` generates a deterministic book:

- 20,000 instruments (or 200,000 for the 10× run);
- tenors drawn from 2, 3, 5, 7, 10, 15, 20, and 30 years;
- four day-count conventions: ACT/ACT ICMA, ACT/365F, 30/360 US, 30E/360;
- INR sovereign, utility, infrastructure, NBFC, and corporate issuers;
- ratings from AAA to A+;
- the shipped INR benchmark curve;
- settlement `2026-12-05`.

Each priced instrument includes schedule construction, cash-flow generation,
curve discounting, yield solving, duration, convexity, and DV01. The benchmark
does not skip analytics to inflate throughput.

---

## 4. Latency and throughput

Per-bond latency is measured around the pricing call. For $N$ bonds with wall
time $T$:

$$
\text{throughput}=\frac{N}{T}.
$$

Percentiles are nearest-rank over the per-bond samples:

$$
p_k = x_{\left\lceil k/100\cdot N\right\rceil}.
$$

The mean is higher than p50 because the distribution has a long right tail from
OS scheduling and process-pool handoff, not from a different pricing path. On
one worker the mean is 400.6 µs against a 163.0 µs median; the p99 is 1,053.0 µs.

The 10× run is consistent with the fixed-worker rates: 4 workers sustain
9,746.1 bonds/s at 200,000 bonds versus 9,818.9 at 20,000 (−0.7%). Eight workers
improve to 14,683.6 bonds/s because process start-up is amortised over ten times
more instruments.

### Schedule cache, measured

`w1.json` records the cache counters around the timed section:

| Run | Hits | Misses | Requests | Hit rate | Throughput |
|---|---:|---:|---:|---:|---:|
| `w1.json` (200-bond warmup) | 1,149 | 18,851 | 20,000 | 5.75% | 4,226.4 bonds/s |
| `w1-cold.json` (no warmup) | 950 | 19,050 | 20,000 | 4.75% | 4,227.6 bonds/s |

Cold and warm throughput are indistinguishable. A book of 20,000 distinct term
sheets cannot benefit from cross-book reuse; the cache pays for the several
`schedule()` calls each individual bond makes during pricing. This is why the
performance work focused on building the schedule once and threading it through
discounting, solving, and risk.

---

## 5. Multi-worker scaling

Measured speedups:

$$
S_2=\frac{4.732}{2.972}=1.59,\qquad
S_4=\frac{4.732}{2.037}=2.32,\qquad
S_8=\frac{4.732}{1.763}=2.68.
$$

Parallel efficiency:

$$
E_2=0.796,\qquad E_4=0.581,\qquad E_8=0.336.
$$

Using Amdahl's law,

$$
S(n)=\frac{1}{(1-p)+p/n},
$$

the measured speedups imply parallel fractions of roughly $p_4=0.76$ and
$p_8=0.72$. The serial or coordination share grows with worker count because:

- each worker starts a fresh interpreter and re-imports the package;
- the parent pickles the shard and un-pickles every `PricingResult`;
- 20,000 results are materialised in the parent for the checksum;
- eight workers contend for memory bandwidth and the 20 logical CPUs shared
  with Windows.

The 10× run shows the effect of amortising fixed costs: 4 workers stay at
9,746 bonds/s, while 8 workers reach 14,684 bonds/s and finish 200,000 bonds in
13.6 seconds. The eight-worker result is a single-host measurement on this
200,000-bond book; no cross-node claim is made.

---

## 6. Where the time goes

The implementation choices that matter most:

1. **Schedule built once per instrument.** `price_bond` constructs the schedule
   and cash-flow stream once and threads them through discounting, yield
   solving, and risk. Rebuilding them per stage would repeat the most expensive
   domain work; the current single-worker rate is 4,226 bonds/s on this host.
2. **Bounded schedule cache.** `_generate_schedule_cached` is capped at
   `maxsize=2048`. It deduplicates repeated `schedule()` calls within a bond,
   not across distinct term sheets. Measured hit rate is 5.75%.
3. **Inlined curve time.** Curve mode computes
   $t=(d_{\text{flow}}-d_{\text{settlement}})/365$ in the inner loop rather than
   calling the general day-count registry.
4. **Exact math only where it pays.** `Fraction` and `Decimal` are used for
   schedule, coupon, and accrual math; discounting and analytics use `float64`.
   This keeps the audit trail without paying rational arithmetic on every
   discount factor.
5. **No external quant runtime.** The solver and analytics are pure Python.
   There is no QuantLib, NumPy, or compiled extension in the runtime image, so
   cold-container startup is small and portable.

The cost of this choice is per-bond Python object overhead. The benchmark is
honest about that: 4.2k bonds/s single-threaded is good for an auditable Python
pricer, but it is not a vectorised C++ kernel.

An earlier committed run on the same laptop measured 2,494 bonds/s for the
identical 20,000-bond workload. No pricing code changed between that report and
this one, so the gap reflects host power and thermal state rather than a code
optimisation. Absolute throughput is therefore an indicative measurement on a
named machine, not a portable guarantee; the checksum is the reproducible
claim.

---

## 7. Container performance

The hard gate is build plus run under 3 minutes. Two measurements are recorded:

| Run | Build | Container run | Total |
|---|---:|---:|---:|
| Clean clone (base image and pip downloads cold) | 40.7 s | 1.03 s | 41.7 s |
| Final `--no-cache` rebuild on the same host (two runs) | 13.8-25.1 s | 1.14-1.39 s | 15.0-26.5 s |

Even the conservative clean-clone total is a **4.3× margin** under the
180-second limit. The image installs only hash-pinned runtime wheels, copies the
committed Vite bundle, and runs as a non-root user. There is no Node stage, no
compiler stage, and no network access at container run time.

The run prints the sample-book summary and writes `out/results.json`. The
12-instrument sample book is intentionally small; the 20,000- and 200,000-bond
numbers are stress workloads, not the one-command evaluation dataset.

---

## 8. Scaling limits

Let $N$ be instrument count, $w$ worker count, and $t_p$ the per-bond time. To
first order:

$$
T(N,w)\approx \frac{N\,t_p}{w}+T_{\text{serial}}(N,w).
$$

At the measured rates:

- **200,000 bonds, 4 workers:** 20.5 s measured.
- **200,000 bonds, 8 workers:** 13.6 s measured.
- **1,000,000 bonds, 4 workers:** $1{,}000{,}000/9{,}746\approx 102.6$ s of
  pricing, plus partitioning and result collection.
- **1,000,000 bonds, 8 workers:** $1{,}000{,}000/14{,}684\approx 68.1$ s under
  the same caveat.

Those projections stop being accurate when:

- the input book no longer fits comfortably in memory;
- process-pool serialisation of results becomes comparable to pricing;
- the schedule cache thrashes because the book has more distinct term sheets
  than the 2048-entry cache;
- the host has fewer free cores than workers;
- a cross-node deployment adds network serialisation.

At that point the remediation is architectural, not a larger cache:

1. **Chunked streaming.** Read and price the book in bounded chunks; write
   results incrementally instead of materialising all `PricingResult` objects.
2. **Vectorised discounting.** Move the inner cash-flow loop to NumPy or a
   compiled kernel while keeping the same domain contracts.
3. **Columnar intermediate.** Use Arrow/Parquet for large books so IPC and
   serialisation costs fall.
4. **Deterministic sharding.** Partition by ISIN hash, price independently, and
   reduce checksums in a fixed order. This preserves the determinism invariant.
5. **Cross-node orchestration.** A queue plus idempotent shard workers, with the
   same checksum contract as the local `ProcessPoolExecutor` path.

No claim is made that the current implementation is ready for a million-bond
service without those changes. The 200,000-bond run defines the measured
boundary.

---

## 9. Reproduce

```bash
# 20,000 bonds, 1 / 2 / 4 / 8 workers
.venv\Scripts\python.exe -m yubi_bond bench --count 20000 --workers 1 --out benchmarks/w1.json
.venv\Scripts\python.exe -m yubi_bond bench --count 20000 --workers 1 --warmup 0 --out benchmarks/w1-cold.json
.venv\Scripts\python.exe -m yubi_bond bench --count 20000 --workers 2 --out benchmarks/w2.json
.venv\Scripts\python.exe -m yubi_bond bench --count 20000 --workers 4 --out benchmarks/w4.json
.venv\Scripts\python.exe -m yubi_bond bench --count 20000 --workers 8 --out benchmarks/w8.json

# 200,000 bonds, 4 / 8 workers
.venv\Scripts\python.exe -m yubi_bond bench --count 200000 --workers 4 --out benchmarks/w4-10x.json
.venv\Scripts\python.exe -m yubi_bond bench --count 200000 --workers 8 --out benchmarks/w8-10x.json
```

The only non-reproducible field is `generated_at`. The `checksum` must match
`2022835.674706` for 20,000 bonds and `20229148.265581` for 200,000 bonds on any
machine, because it is a deterministic sum of priced dirty values over the
seeded book.

---

## 10. What is not measured

- Memory high-water mark per worker.
- CPU cycles or instruction counts.
- Network or database latency, because there is neither in the pricing path.
- Browser rendering performance, which is a separate concern from the engine.
- Cross-node scaling, which is not claimed.
- A production market-data feed, which is out of scope.

These omissions are deliberate: the committed reports support the claims in
`SUBMISSION.md`, and nothing more.
