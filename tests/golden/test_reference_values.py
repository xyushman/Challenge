"""Closed-form reference values.

Each expected number below is derived from an independent formula (par identity,
the zero-coupon discount definition, or the ACT/365F accrual identity) rather
than copied from engine output. The par-curve case checks the whole chain:
bootstrap -> discount -> price.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest

from yubi_bond.domain.curve import CurvePoint, build_curve
from yubi_bond.domain.pricing import price_bond
from yubi_bond.domain.termsheet import TermSheet


def _bond(**overrides: object) -> TermSheet:
    payload: dict[str, object] = {
        "isin": "INE0GOLD0001",
        "issue_date": date(2025, 1, 1),
        "maturity_date": date(2030, 1, 1),
        "coupon_rate": Decimal("0.07"),
        "frequency": 1,
        "day_count": "ACT/365F",
        "business_day_convention": "unadjusted",
        "calendar": "NONE",
    }
    payload.update(overrides)
    return TermSheet(**payload)


def test_par_bond_prices_at_par_on_a_coupon_date() -> None:
    priced = price_bond(_bond(), date(2025, 1, 1), yield_rate=0.07)
    assert priced.clean_price == pytest.approx(100.0, abs=1e-9)
    assert priced.accrued == pytest.approx(0.0, abs=1e-12)
    assert priced.yield_to_maturity == pytest.approx(0.07, abs=1e-12)


def test_zero_coupon_matches_the_closed_form() -> None:
    bond = _bond(
        maturity_date=date(2030, 1, 1),
        coupon_rate=Decimal("0"),
        frequency=2,
        day_count="ACT/365F",
    )
    priced = price_bond(bond, date(2025, 1, 1), yield_rate=0.07)
    # 5 years, semi-annual compounding: 10 full periods, no accrual.
    expected = 100.0 / (1.0 + 0.07 / 2.0) ** 10
    assert priced.clean_price == pytest.approx(expected, rel=1e-12)
    assert priced.dirty_price == pytest.approx(expected, rel=1e-12)


def test_accrued_interest_matches_act_365f() -> None:
    bond = _bond(
        issue_date=date(2021, 1, 1),
        maturity_date=date(2026, 1, 1),
        coupon_rate=Decimal("0.08"),
        frequency=1,
        day_count="ACT/365F",
    )
    settlement = date(2021, 7, 2)
    priced = price_bond(bond, settlement, yield_rate=0.08)
    days = (settlement - date(2021, 1, 1)).days
    expected_accrued = 8.0 * days / 365.0
    assert priced.accrued == pytest.approx(expected_accrued, abs=1e-12)


def test_par_curve_bootstraps_to_a_par_priced_bond() -> None:
    # 2025 -> 2027 contains no 29 February, so ACT/365F years are exactly 1 and 2.
    curve = build_curve([CurvePoint(1.0, 0.06), CurvePoint(2.0, 0.065)], kind="par", label="par")
    bond = _bond(
        maturity_date=date(2027, 1, 1),
        coupon_rate=Decimal("0.065"),
        frequency=1,
    )
    priced = price_bond(bond, date(2025, 1, 1), curve=curve)
    assert priced.clean_price == pytest.approx(100.0, abs=1e-9)


def test_flat_zero_curve_discount_is_exponential() -> None:
    curve = build_curve([CurvePoint(0.0, 0.0718), CurvePoint(30.0, 0.0718)], kind="zero")
    for tenor in (0.0, 0.5, 1.0, 7.25, 30.0, 55.0):
        assert curve.discount(tenor) == pytest.approx(
            pow(2.718281828459045, -0.0718 * tenor), rel=1e-12
        )


def test_curve_and_yield_agree_on_a_zero_coupon_flow() -> None:
    bond = _bond(coupon_rate=Decimal("0"), maturity_date=date(2027, 1, 1))
    curve = build_curve([CurvePoint(0.0, 0.05), CurvePoint(10.0, 0.05)], kind="zero")
    on_curve = price_bond(bond, date(2025, 1, 1), curve=curve)
    expected = 100.0 * pow(2.718281828459045, -0.05 * 2.0)
    assert on_curve.clean_price == pytest.approx(expected, rel=1e-9)


def test_amortising_principal_sums_to_face() -> None:
    from yubi_bond.domain.cashflow import build_cashflows

    bond = _bond(
        maturity_date=date(2028, 1, 1),
        amortization=(
            {"date": date(2026, 1, 1), "factor": Decimal("0.4")},
            {"date": date(2027, 1, 1), "factor": Decimal("0.3")},
            {"date": date(2028, 1, 1), "factor": Decimal("0.3")},
        ),
    )
    flows = build_cashflows(bond)
    assert sum(flow.principal for flow in flows) == bond.face
    priced = price_bond(bond, date(2025, 1, 1), yield_rate=0.07)
    assert priced.clean_price > 0.0


def test_semiannual_par_curve_bootstraps_to_par() -> None:
    curve = build_curve(
        [
            CurvePoint(0.5, 0.062),
            CurvePoint(1.0, 0.064),
            CurvePoint(1.5, 0.066),
            CurvePoint(2.0, 0.068),
        ],
        kind="par",
        label="INR-SA",
        par_frequency=2,
    )
    pv_2y = sum((0.068 / 2.0) * curve.discount(t) for t in (0.5, 1.0, 1.5)) + (
        1.0 + 0.068 / 2.0
    ) * curve.discount(2.0)
    assert pv_2y == pytest.approx(1.0, abs=1e-12)
    flat_sa = build_curve(
        [
            CurvePoint(0.5, 0.068),
            CurvePoint(1.0, 0.068),
            CurvePoint(1.5, 0.068),
            CurvePoint(2.0, 0.068),
        ],
        kind="par",
        label="INR-SA-FLAT",
        par_frequency=2,
    )
    bond = _bond(maturity_date=date(2027, 1, 1), coupon_rate=Decimal("0.068"), frequency=2)
    priced = price_bond(bond, date(2025, 1, 1), curve=flat_sa)
    assert priced.clean_price == pytest.approx(100.0, abs=5e-3)


def test_log_df_interpolation_has_constant_forward_within_segment() -> None:
    curve = build_curve(
        [CurvePoint(1.0, 0.06), CurvePoint(3.0, 0.075)],
        kind="zero",
        label="logdf",
        interp="log_df",
    )
    f1 = curve.forward_rate(1.1, 1.8)
    f2 = curve.forward_rate(1.8, 2.7)
    assert f1 == pytest.approx(f2, rel=1e-12)


def _worker_price(item: tuple[TermSheet, date, list[CurvePoint]]) -> tuple[str, float, float]:
    bond, settlement, points = item
    res = price_bond(bond, settlement, curve=build_curve(points, kind="zero"))
    return res.isin, res.dirty_price, res.yield_to_maturity


def test_determinism_under_parallel_workers() -> None:
    from concurrent.futures import ProcessPoolExecutor

    from yubi_bond.app.synthetic import generate_book
    from yubi_bond.config import DEFAULT_PILLARS

    settlement = date(2026, 12, 5)
    bonds = generate_book(40, seed=42, as_of=settlement)
    tasks = [(b, settlement, list(DEFAULT_PILLARS)) for b in bonds]
    sequential = [_worker_price(t) for t in tasks]
    with ProcessPoolExecutor(max_workers=2) as pool:
        parallel = list(pool.map(_worker_price, tasks))
    assert parallel == sequential
