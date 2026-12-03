"""CSV ingestion for the sample book and curve.

The loader is strict: an unknown column or a malformed value raises a typed
``IOValidationError`` carrying the offending row number. Silent coercion is a
correctness bug waiting to happen.
"""

from __future__ import annotations

import csv
import json
from collections.abc import Iterable
from datetime import date
from pathlib import Path
from typing import Any

from ..domain.curve import CurvePoint, YieldCurve, build_curve
from ..domain.errors import IOValidationError
from ..domain.termsheet import TermSheet

BOND_COLUMNS = {
    "isin",
    "name",
    "issuer",
    "rating",
    "currency",
    "face",
    "issue_date",
    "maturity_date",
    "coupon_rate",
    "frequency",
    "day_count",
    "business_day_convention",
    "calendar",
    "settlement_lag",
    "eom",
    "first_coupon_date",
}

_REQUIRED = {"isin", "issue_date", "maturity_date", "coupon_rate", "frequency"}


def _clean_row(row: dict[str, str]) -> dict[str, Any]:
    return {
        k: (v.strip() if isinstance(v, str) else v) for k, v in row.items() if v not in ("", None)
    }


def _as_bool(value: str) -> bool:
    return str(value).strip().lower() in {"1", "true", "yes", "y"}


def load_bonds(path: str | Path) -> list[TermSheet]:
    file_path = Path(path)
    if not file_path.exists():
        raise IOValidationError(f"bond file not found: {file_path}")

    bonds: list[TermSheet] = []
    with file_path.open("r", encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        if reader.fieldnames is None:
            raise IOValidationError(f"{file_path.name}: missing header row")
        unknown = set(reader.fieldnames) - BOND_COLUMNS
        if unknown:
            raise IOValidationError(f"{file_path.name}: unknown columns {sorted(unknown)}")
        missing = _REQUIRED - set(reader.fieldnames)
        if missing:
            raise IOValidationError(f"{file_path.name}: missing columns {sorted(missing)}")

        for line_number, raw in enumerate(reader, start=2):
            row = _clean_row(raw)
            if not row:
                continue
            if "eom" in row:
                row["eom"] = _as_bool(row["eom"])
            try:
                bonds.append(TermSheet.model_validate(row))
            except Exception as exc:  # pydantic ValidationError
                raise IOValidationError(
                    f"{file_path.name}: row {line_number} invalid: {exc}"
                ) from exc

    if not bonds:
        raise IOValidationError(f"{file_path.name}: no instruments found")
    return bonds


def load_curve(path: str | Path, *, kind: str = "zero", label: str = "curve") -> YieldCurve:
    file_path = Path(path)
    if not file_path.exists():
        raise IOValidationError(f"curve file not found: {file_path}")

    points: list[CurvePoint] = []
    with file_path.open("r", encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        if reader.fieldnames is None or not {"tenor", "rate"} <= set(reader.fieldnames):
            raise IOValidationError(f"{file_path.name}: expected columns 'tenor,rate'")
        for line_number, raw in enumerate(reader, start=2):
            try:
                points.append(CurvePoint(float(raw["tenor"]), float(raw["rate"])))
            except (TypeError, ValueError) as exc:
                raise IOValidationError(
                    f"{file_path.name}: row {line_number} invalid: {exc}"
                ) from exc
            if "kind" in (raw or {}) and raw["kind"]:
                kind = raw["kind"].strip().lower()
            if "label" in (raw or {}) and raw["label"]:
                label = raw["label"].strip()

    return build_curve(points, kind=kind, label=label)


def write_json(path: str | Path, payload: dict[str, Any] | list[dict[str, Any]]) -> Path:
    destination = Path(path)
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(payload, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return destination


def parse_date(value: str) -> date:
    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise IOValidationError(f"invalid ISO date {value!r}") from exc


def iter_batches(items: Iterable[Any], size: int) -> Iterable[list[Any]]:
    chunk: list[Any] = []
    for item in items:
        chunk.append(item)
        if len(chunk) == size:
            yield chunk
            chunk = []
    if chunk:
        yield chunk
