"""The shipped sample book must reproduce the committed golden result."""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path

from yubi_bond.adapters.io_csv import load_bonds, load_curve
from yubi_bond.app.service import service

ROOT = Path(__file__).resolve().parents[2]
SAMPLE = ROOT / "sample"
SETTLEMENT = date(2026, 12, 5)


def test_sample_expected_matches_a_fresh_pricing_run() -> None:
    bonds = load_bonds(SAMPLE / "bonds.csv")
    curve = load_curve(SAMPLE / "curve.csv", kind="zero", label="INR Benchmark")
    expected = json.loads((SAMPLE / "expected.json").read_text(encoding="utf-8"))
    actual = service.price_book(bonds, SETTLEMENT, curve).to_dict()
    assert actual == expected
