"""Command-line interface.

The single mandated entry point is ``make run``; this module is what that
command ultimately executes.
"""

from __future__ import annotations

import argparse
import json
import statistics
import sys
import time
from collections.abc import Sequence
from concurrent.futures import ProcessPoolExecutor
from datetime import date, datetime
from pathlib import Path
from typing import Any

from .. import __version__
from ..app.service import service
from ..app.synthetic import generate_book
from ..config import settings
from ..domain.errors import YubiBondError
from ..domain.pricing import price_bond
from ..domain.schedule import schedule_cache_info
from .io_csv import load_bonds, load_curve, parse_date, write_json


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="yubi-bond",
        description="Deterministic fixed-income pricing engine",
    )
    parser.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    sub = parser.add_subparsers(dest="command", required=True)

    price = sub.add_parser("price", help="price a CSV book end to end")
    price.add_argument("--bonds", required=True, help="path to bonds.csv")
    price.add_argument("--curve", required=True, help="path to curve.csv")
    price.add_argument("--curve-kind", default="zero", choices=["zero", "par"])
    price.add_argument("--settlement", default=None, help="ISO settlement date")
    price.add_argument("--out", default="out/results.json", help="output JSON path")

    serve = sub.add_parser("serve", help="run the pricing console")
    serve.add_argument("--host", default=settings.host)
    serve.add_argument("--port", type=int, default=settings.port)
    serve.add_argument("--reload", action="store_true")

    bench = sub.add_parser("bench", help="benchmark the pricing core")
    bench.add_argument("--count", type=int, default=10_000)
    bench.add_argument("--seed", type=int, default=20261203)
    bench.add_argument("--settlement", default="2026-12-05")
    bench.add_argument("--workers", type=int, default=1)
    bench.add_argument(
        "--warmup",
        type=int,
        default=200,
        help="instruments priced before timing to warm the schedule cache",
    )
    bench.add_argument("--out", default="benchmarks/results/latest.json")

    validate = sub.add_parser("validate", help="validate an input book and curve")
    validate.add_argument("--bonds", required=True)
    validate.add_argument("--curve", required=True)

    return parser


# ---------------------------------------------------------------------------
# Commands
# ---------------------------------------------------------------------------
def _cmd_price(args: argparse.Namespace) -> int:
    started = time.perf_counter()
    bonds = load_bonds(args.bonds)
    curve = load_curve(args.curve, kind=args.curve_kind, label=Path(args.curve).stem)
    settlement = parse_date(args.settlement) if args.settlement else bonds[0].settlement_date()
    book = service.price_book(bonds, settlement, curve)
    elapsed = time.perf_counter() - started

    payload = book.to_dict()
    payload["meta"] = {
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "elapsed_ms": round(elapsed * 1000, 3),
        "instruments": len(bonds),
        "throughput_per_s": round(len(bonds) / elapsed, 1) if elapsed else None,
        "engine_version": __version__,
    }
    destination = write_json(args.out, payload)

    print(f"Priced {len(bonds)} instruments in {elapsed * 1000:.1f} ms")
    print(f"  Market value   : {book.market_value:,.2f}")
    print(f"  Weighted YTM   : {book.weighted_ytm * 100:.4f}%")
    print(f"  Modified dur.  : {book.weighted_mod_duration:.4f}")
    print(f"  Portfolio DV01 : {book.total_dv01:,.4f}")
    print(f"  Output         : {destination}")
    return 0


def _cmd_serve(args: argparse.Namespace) -> int:
    import uvicorn

    uvicorn.run(
        "yubi_bond.adapters.api:app",
        host=args.host,
        port=args.port,
        reload=args.reload,
        log_level=settings.log_level,
    )
    return 0


def _percentile(values: Sequence[float], fraction: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    index = min(len(ordered) - 1, max(0, int(round(fraction * (len(ordered) - 1)))))
    return ordered[index]


def _bench_chunk(task: tuple[list[Any], date, Any]) -> tuple[list[float], float]:
    chunk, settlement, curve = task
    timings: list[float] = []
    total = 0.0
    for bond in chunk:
        tick = time.perf_counter()
        result = price_bond(bond, settlement, curve=curve)
        timings.append((time.perf_counter() - tick) * 1e6)
        total += result.dirty_price
    return timings, total


def _cmd_bench(args: argparse.Namespace) -> int:
    from ..config import default_curve

    curve = default_curve()
    settlement = parse_date(args.settlement)
    bonds = generate_book(args.count, seed=args.seed, as_of=settlement)
    workers = max(1, int(args.workers))

    warmup = max(0, min(int(args.warmup), len(bonds)))
    for bond in bonds[:warmup]:  # warm the interpreter and the schedule cache
        price_bond(bond, settlement, curve=curve)

    cache_before = schedule_cache_info()
    timings: list[float] = []
    wall_start = time.perf_counter()
    total_value = 0.0
    if workers == 1:
        timings, total_value = _bench_chunk((bonds, settlement, curve))
    else:
        stride = max(1, (len(bonds) + workers - 1) // workers)
        chunks = [(bonds[i : i + stride], settlement, curve) for i in range(0, len(bonds), stride)]
        with ProcessPoolExecutor(max_workers=workers) as pool:
            for chunk_timings, chunk_total in pool.map(_bench_chunk, chunks):
                timings.extend(chunk_timings)
                total_value += chunk_total
    wall = time.perf_counter() - wall_start
    cache_after = schedule_cache_info()

    cache_report: dict[str, Any] | None
    if workers == 1:
        hits = cache_after.hits - cache_before.hits
        misses = cache_after.misses - cache_before.misses
        requests = hits + misses
        cache_report = {
            "hits": hits,
            "misses": misses,
            "requests": requests,
            "hit_rate_pct": round(100.0 * hits / requests, 2) if requests else 0.0,
        }
    else:
        cache_report = None

    report: dict[str, Any] = {
        "engine_version": __version__,
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "environment": {
            "python": sys.version.split()[0],
            "platform": sys.platform,
            "workers": workers,
        },
        "workload": {
            "instruments": len(bonds),
            "settlement": settlement.isoformat(),
            "curve": curve.label,
        },
        "warmup": warmup,
        "cache": cache_report,
        "latency_us": {
            "p50": round(_percentile(timings, 0.50), 3),
            "p90": round(_percentile(timings, 0.90), 3),
            "p95": round(_percentile(timings, 0.95), 3),
            "p99": round(_percentile(timings, 0.99), 3),
            "mean": round(statistics.fmean(timings), 3),
            "max": round(max(timings), 3),
        },
        "throughput_per_s": round(len(bonds) / wall, 1),
        "wall_s": round(wall, 4),
        "checksum": round(total_value, 6),
    }
    destination = write_json(args.out, report)

    print(f"Engine {__version__} — {len(bonds):,} instruments")
    print(
        f"  p50 {report['latency_us']['p50']:.1f} us   p95 {report['latency_us']['p95']:.1f} us   "
        f"p99 {report['latency_us']['p99']:.1f} us"
    )
    print(f"  Throughput {report['throughput_per_s']:,.1f} bonds/s  ({wall:.3f}s wall)")
    print(f"  Report     {destination}")
    return 0


def _cmd_validate(args: argparse.Namespace) -> int:
    bonds = load_bonds(args.bonds)
    curve = load_curve(args.curve)
    print(f"OK — {len(bonds)} instruments, {len(curve.pillars)} curve pillars")
    return 0


COMMANDS = {
    "price": _cmd_price,
    "serve": _cmd_serve,
    "bench": _cmd_bench,
    "validate": _cmd_validate,
}


def main(argv: Sequence[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)
    try:
        return int(COMMANDS[args.command](args))
    except YubiBondError as exc:
        print(json.dumps({"error": exc.to_dict()}), file=sys.stderr)
        return 2
    except KeyboardInterrupt:  # pragma: no cover
        return 130


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
