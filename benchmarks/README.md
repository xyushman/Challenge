# Committed Benchmark Reports

These reports are produced by `python -m yubi_bond bench` and committed so the
performance claims in `SUBMISSION.md` §6 can be reproduced and audited without
re-running the workload.

| File | Workload | Workers | Throughput | p50 | p95 | p99 |
|---|---|---|---|---|---|---|
| `w1.json` | 20,000 synthetic INR bonds | 1 | 2,355.6 bonds/s | 295.0 µs | 1,117.6 µs | 1,909.8 µs |
| `w4.json` | 20,000 synthetic INR bonds | 4 | 7,860.1 bonds/s | 261.1 µs | 1,079.8 µs | 1,707.2 µs |
| `latest.json` | 20,000 synthetic INR bonds (cold, no warm cache) | 1 | 1,067.9 bonds/s | 677.3 µs | 2,548.7 µs | 4,142.8 µs |

Environment for all three: Windows 11, Python 3.12.16, deterministic synthetic
book, INR benchmark curve, settlement `2026-12-05`. The checksum
`2022835.674706` is identical across worker counts, which is the
determinism-under-parallelism check.

Regenerate with:

```sh
python -m yubi_bond bench --count 20000 --workers 1 --out benchmarks/w1.json
python -m yubi_bond bench --count 20000 --workers 4 --out benchmarks/w4.json
```

The only non-reproducible field is `generated_at`; latency and throughput will
vary with the machine, while `checksum` must not.
