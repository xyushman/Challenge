# Committed Benchmark Reports

These reports are produced by `python -m yubi_bond bench` and committed so the
performance claims in `SUBMISSION.md` §6 can be audited without re-running the
workload.

## 20,000-bond book

| File | Workers | Warmup | Throughput | p50 | p95 | p99 | Wall |
|---|---:|---:|---:|---:|---:|---:|---:|
| `w1.json` | 1 | 200 | 4,226.4 bonds/s | 163.0 µs | 617.4 µs | 1,053.0 µs | 4.732 s |
| `w1-cold.json` | 1 | 0 | 4,227.6 bonds/s | 162.4 µs | 616.5 µs | 1,062.5 µs | 4.731 s |
| `w2.json` | 2 | 200 | 6,730.4 bonds/s | 173.0 µs | 676.0 µs | 1,177.5 µs | 2.972 s |
| `w4.json` | 4 | 200 | 9,818.9 bonds/s | 206.4 µs | 811.6 µs | 1,410.6 µs | 2.037 s |
| `w8.json` | 8 | 200 | 11,344.8 bonds/s | 271.0 µs | 1,189.3 µs | 1,969.4 µs | 1.763 s |

## 200,000-bond 10× book

| File | Workers | Throughput | p50 | p95 | p99 | Wall |
|---|---:|---:|---:|---:|---:|---:|
| `w4-10x.json` | 4 | 9,746.1 bonds/s | 234.0 µs | 1,019.4 µs | 1,788.9 µs | 20.521 s |
| `w8-10x.json` | 8 | 14,683.6 bonds/s | 288.4 µs | 1,279.2 µs | 2,231.8 µs | 13.621 s |

Environment for all reports: Windows 11, Python 3.12.16, 13th Gen Intel Core
i7-13650HX (14 cores / 20 logical processors), 23.7 GB RAM, deterministic
synthetic book, INR benchmark curve, settlement `2026-12-05`.

## Determinism

The checksum is a fixed-order sum of dirty prices over the seeded book:

- 20,000 bonds: `2022835.674706` for 1, 2, 4, and 8 workers.
- 200,000 bonds: `20229148.265581` for 4 and 8 workers.

Identical checksums across worker counts mean process boundaries and scheduling
do not affect the priced values.

## Schedule cache

`w1.json` reports `1,149` hits and `18,851` misses over the timed 20,000 bonds
(**5.75%** hit rate). `w1-cold.json` starts with an empty cache and reports
`950` hits and `19,050` misses (**4.75%**). The two runs have effectively
identical throughput (4,226.4 vs 4,227.6 bonds/s), so warm-up does not inflate
the result. The cache's value is repeated `schedule()` calls **within each
bond**, not reuse across a book of mostly distinct term sheets.

Regenerate with:

```sh
python -m yubi_bond bench --count 20000 --workers 1 --out benchmarks/w1.json
python -m yubi_bond bench --count 20000 --workers 1 --warmup 0 --out benchmarks/w1-cold.json
python -m yubi_bond bench --count 20000 --workers 2 --out benchmarks/w2.json
python -m yubi_bond bench --count 20000 --workers 4 --out benchmarks/w4.json
python -m yubi_bond bench --count 20000 --workers 8 --out benchmarks/w8.json
python -m yubi_bond bench --count 200000 --workers 4 --out benchmarks/w4-10x.json
python -m yubi_bond bench --count 200000 --workers 8 --out benchmarks/w8-10x.json
```

The only non-reproducible field is `generated_at`; latency and throughput will
vary with the machine, while `checksum` must not.
