# Benchmarks and Performance Analysis

All numbers here come from the committed reports in `benchmarks/`. The reports
are produced by the same code path the API and CLI use; there is no benchmark
mock.

---

## 1. Executive summary

| Metric | 1 worker (warm cache) | 4 workers (warm cache) | Change |
|---|---:|---:|---:|
| Workload | 20,000 bonds | 20,000 bonds | — |
| Wall time | 8.0178 s | 2.2774 s | 3.52× faster |
| Throughput | 2,494.4 bonds/s | 8,782.0 bonds/s | 3.52× |
| p50 latency | 280.2 µs | 219.1 µs | −21.8% |
| p95 latency | 1,067.2 µs | 935.1 µs | −12.4% |
| p99 latency | 1,829.8 µs | 1,543.6 µs | −15.6% |
| Checksum | 2022835.674706 | 2022835.674706 | identical |

The cold, cache-empty single-worker run is intentionally slower:
**1,067.9 bonds/s**, p50 **677.3 µs**, p95 **2,548.7 µs**, p99 **4,142.8 µs**
(`benchmarks/latest.json`). The difference is schedule construction and cache
fill on first touch, not a different pricing path.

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
| Workload | 20,000 synthetic INR bonds, seed `20261203` |
| Curve | shipped INR benchmark, 10 pillars, `linear_zero` |
| Settlement | `2026-12-05` |
| Pricing mode | curve mode, no z-spread, full risk analytics |
| Worker model | `ProcessPoolExecutor`, one shard per worker |

The benchmark host is a laptop, not a tuned server. CPU frequency scaling and
background processes are not pinned or isolated, so absolute numbers are
indicative rather than a service-level guarantee. The checksum is the stable
part of the result.

---

## 3. Workload definition

`app/synthetic.py` generates a deterministic book:

- 20,000 instruments;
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

The mean is the arithmetic mean of per-bond times. It is higher than p50 because
the distribution has a long right tail from occasional OS scheduling and
process-pool handoff, not from a different pricing path.

The `latest.json` report is a first run with an empty schedule cache. The
`w1.json` and `w4.json` reports are warm-cache runs after the same workload has
been touched. Warm single-worker throughput is

$$
\frac{2{,}494.4}{1{,}067.9}=2.34\times
$$

the cold throughput, which is the practical value of the bounded schedule
cache on repeated conventions.

---

## 5. Multi-worker scaling

Measured speedup from one to four workers:

$$
S_4=\frac{T_1}{T_4}=\frac{8.0178}{2.2774}=3.52.
$$

Parallel efficiency:

$$
E_4=\frac{S_4}{4}=0.879.
$$

Using Amdahl's law,

$$
S(n)=\frac{1}{(1-p)+p/n},
$$

a measured $S_4=3.52$ implies a parallel fraction

$$
p=\frac{1-1/S_4}{1-1/4}=0.955.
$$

That is, roughly 95.5% of the wall time is parallelisable on this workload and
host; about 4.5% is serial or coordination overhead. The serial part includes
process start-up, workload partitioning, result collection, and the final
checksum reduction. This is an estimate from one host, not a universal
constant.

The four-worker run also lowers tail latency: p99 falls from 1,829.8 µs to
1,543.6 µs because the longest shard is shorter. The median improves less
because a single bond's work does not shrink; the gain is throughput.

Beyond four workers on this laptop, the 20 logical CPUs are shared with the OS
and the benchmark process, and per-process memory plus IPC begin to dominate.
No eight-worker report is committed, so no eight-worker claim is made.

---

## 6. Where the time goes

The implementation choices that matter most:

1. **Schedule built once per instrument.** `price_bond` constructs the schedule
   and cash-flow stream once and threads them through discounting, yield
   solving, and risk. Rebuilding them per stage was the dominant cost in an
   earlier version.
2. **Bounded schedule cache.** `TermSheet.schedule()` is cached at
   `maxsize=2048`. Real books repeat conventions and calendar patterns, so the
   cache converts repeated schedule construction into a dictionary lookup.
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
honest about that: 2.5k bonds/s single-threaded is good for an auditable Python
pricer, but it is not a vectorised C++ kernel.

---

## 7. Container performance

The hard gate is build plus run under 3 minutes. Two measurements are recorded:

| Run | Build | Container run | Total |
|---|---:|---:|---:|
| Clean clone (base image and pip downloads cold) | 40.7 s | 1.03 s | 41.7 s |
| Final `--no-cache` rebuild on the same host | 12.4 s | 0.96 s | 13.4 s |

Even the conservative clean-clone total is a **4.3× margin** under the
180-second limit. The image installs only hash-pinned runtime wheels, copies the
committed Vite bundle, and runs as a non-root user. There is no Node stage, no
compiler stage, and no network access at container run time.

The run prints the sample-book summary and writes `out/results.json`. The
12-instrument sample book is intentionally small; the 20,000-bond number is the
stress workload, not the one-command evaluation dataset.

---

## 8. Scaling limits

Let $N$ be instrument count, $w$ worker count, and $t_p$ the per-bond time. To
first order:

$$
T(N,w)\approx \frac{N\,t_p}{w}+T_{\text{serial}}(N,w).
$$

At the measured warm rate:

- **200,000 bonds, 4 workers:** $200{,}000/8{,}782\approx 22.8$ s of pricing,
  plus partitioning and result collection.
- **1,000,000 bonds, 4 workers:** $1{,}000{,}000/8{,}782\approx 113.9$ s.

The model stops being accurate when:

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
service without those changes. The local benchmark defines the boundary.

---

## 9. Reproduce

```bash
# Warm cache, one worker
.venv\Scripts\python.exe -m yubi_bond bench --count 20000 --workers 1 --out benchmarks/w1.json

# Warm cache, four workers
.venv\Scripts\python.exe -m yubi_bond bench --count 20000 --workers 4 --out benchmarks/w4.json

# Cold cache, one worker
.venv\Scripts\python.exe -m yubi_bond bench --count 20000 --workers 1 --out benchmarks/latest.json
```

The only non-reproducible field is `generated_at`. The `checksum` must match
`2022835.674706` on any machine, because it is a deterministic sum of priced
dirty values over the seeded book.

---

## 10. What is not measured

- Memory high-water mark per worker.
- CPU cycles or instruction counts.
- Network or database latency, because there is neither in the pricing path.
- Browser rendering performance, which is a separate concern from the engine.
- Eight-worker and cross-node scaling, which are not claimed.
- A production market-data feed, which is out of scope.

These omissions are deliberate: the committed report supports the claims in
`SUBMISSION.md`, and nothing more.
