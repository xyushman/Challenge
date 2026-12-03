"""Shared fixtures and instrument builders."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest

from yubi_bond.domain.curve import CurvePoint, YieldCurve, build_curve
from yubi_bond.domain.termsheet import TermSheet


def make_bond(**overrides: object) -> TermSheet:
    base: dict[str, object] = {
        "isin": "INE0TEST0001",
        "name": "Test Bond",
        "issuer": "Test Issuer",
        "rating": "AAA",
        "currency": "INR",
        "face": Decimal("100"),
        "issue_date": date(2024, 5, 15),
        "maturity_date": date(2034, 5, 15),
        "coupon_rate": Decimal("0.0718"),
        "frequency": 2,
        "day_count": "ACT/ACT ICMA",
        "business_day_convention": "modified_following",
        "calendar": "NONE",
        "settlement_lag": 1,
        "eom": False,
    }
    base.update(overrides)
    return TermSheet(**base)


@pytest.fixture
def bond() -> TermSheet:
    return make_bond()


@pytest.fixture
def flat_curve() -> YieldCurve:
    return build_curve(
        [CurvePoint(0.0, 0.0718), CurvePoint(30.0, 0.0718)], kind="zero", label="flat"
    )
