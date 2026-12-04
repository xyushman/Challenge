"""Risk analytics: parallel shifts, key-rate contributions, and DV01 parity."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest

from yubi_bond.domain.curve import CurvePoint, build_curve, flat_curve
from yubi_bond.domain.risk import (
    analytic_dv01,
    curve_dv01,
    dv01_table,
    key_rate_durations,
    numerical_dv01,
    parallel_shift,
)
from yubi_bond.domain.termsheet import TermSheet

SETTLEMENT = date(2026, 12, 5)


def _bond(**overrides: object) -> TermSheet:
    payload: dict[str, object] = {
        "isin": "INE0RISK0001",
        "issue_date": date(2024, 5, 15),
        "maturity_date": date(2034, 5, 15),
        "coupon_rate": Decimal("0.0718"),
        "frequency": 2,
        "day_count": "ACT/365F",
        "business_day_convention": "unadjusted",
        "calendar": "NONE",
    }
    payload.update(overrides)
    return TermSheet(**payload)


def test_parallel_shift_moves_every_pillar() -> None:
    curve = flat_curve(0.07)
    shifted = parallel_shift(curve, 25.0)
    assert [p.tenor for p in shifted.pillars] == [p.tenor for p in curve.pillars]
    assert all(
        right.rate == pytest.approx(left.rate + 0.0025)
        for left, right in zip(curve.pillars, shifted.pillars, strict=False)
    )
    assert shifted.label == f"{curve.label}|+25.0bp"
    assert shifted.interp == curve.interp


def test_key_rate_durations_cover_every_pillar() -> None:
    curve = build_curve(
        [CurvePoint(0.0, 0.06), CurvePoint(5.0, 0.068), CurvePoint(10.0, 0.072)],
        kind="zero",
        label="keyrate",
    )
    contributions = key_rate_durations(_bond(), SETTLEMENT, curve)
    assert set(contributions) == {0.0, 5.0, 10.0}
    assert sum(contributions.values()) == pytest.approx(
        curve_dv01(_bond(), SETTLEMENT, curve), abs=5e-3
    )


def test_curve_dv01_is_positive_and_matches_analytic_order_of_magnitude() -> None:
    curve = flat_curve(0.07)
    curve_risk = curve_dv01(_bond(), SETTLEMENT, curve)
    analytic = analytic_dv01(_bond(), SETTLEMENT, curve)
    assert curve_risk > 0.0
    assert curve_risk == pytest.approx(analytic, rel=0.05)


def test_numerical_dv01_agrees_with_analytic() -> None:
    curve = flat_curve(0.07)
    assert numerical_dv01(_bond(), SETTLEMENT, curve) == pytest.approx(
        analytic_dv01(_bond(), SETTLEMENT, curve), rel=1e-5
    )


def test_dv01_table_reports_a_small_cross_check_error() -> None:
    table = dv01_table(_bond(), SETTLEMENT, flat_curve(0.07))
    assert set(table) == {"analytic", "numerical", "relative_error"}
    assert table["analytic"] > 0.0
    assert table["relative_error"] < 1e-5


def test_zero_coupon_bond_has_positive_curve_dv01() -> None:
    bond = _bond(coupon_rate=Decimal("0"), maturity_date=date(2031, 5, 15))
    assert curve_dv01(bond, SETTLEMENT, flat_curve(0.07)) > 0.0
