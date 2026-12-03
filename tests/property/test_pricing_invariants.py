"""Metamorphic and invariant properties of the pricing core.

These are the properties that must hold for *every* valid instrument, not just
the sample book. Hypothesis explores the convention grid (frequency, day count,
tenor, settlement, coupon) and the assertions stay independent of the pricing
formula so a regression cannot satisfy them by construction.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal

import pytest
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

from yubi_bond.domain.cashflow import build_cashflows
from yubi_bond.domain.curve import flat_curve
from yubi_bond.domain.pricing import (
    coupon_exponents,
    price_bond,
    yield_from_clean,
)
from yubi_bond.domain.risk import dv01_table
from yubi_bond.domain.termsheet import TermSheet

ISSUE = date(2018, 1, 15)

_DAY_COUNTS = [
    "ACT/365F",
    "ACT/360",
    "30/360 US",
    "30E/360",
    "ACT/ACT ISDA",
    "ACT/ACT ICMA",
]


@st.composite
def instruments(draw: st.DrawFn) -> tuple[TermSheet, date]:
    years = draw(st.integers(min_value=2, max_value=20))
    maturity = date(ISSUE.year + years, ISSUE.month, ISSUE.day)
    frequency = draw(st.sampled_from([1, 2, 4]))
    coupon = draw(
        st.sampled_from(
            [
                Decimal("0"),
                Decimal("0.0425"),
                Decimal("0.0718"),
                Decimal("0.115"),
            ]
        )
    )
    day_count = draw(st.sampled_from(_DAY_COUNTS))
    offset = draw(st.integers(min_value=0, max_value=(maturity - ISSUE).days - 1))
    settlement = ISSUE + timedelta(days=offset)
    termsheet = TermSheet(
        isin="INE0PROP0001",
        issue_date=ISSUE,
        maturity_date=maturity,
        coupon_rate=coupon,
        frequency=frequency,
        day_count=day_count,
        business_day_convention="unadjusted",
        calendar="NONE",
    )
    return termsheet, settlement


_SETTINGS = settings(
    max_examples=80,
    deadline=None,
    suppress_health_check=[HealthCheck.too_slow],
)


@_SETTINGS
@given(case=instruments(), yield_rate=st.floats(0.0005, 0.25))
def test_yield_survives_a_clean_price_round_trip(
    case: tuple[TermSheet, date], yield_rate: float
) -> None:
    termsheet, settlement = case
    priced = price_bond(termsheet, settlement, yield_rate=yield_rate)
    recovered = yield_from_clean(termsheet, settlement, priced.clean_price)
    assert recovered == pytest.approx(yield_rate, abs=1e-8)


@_SETTINGS
@given(case=instruments(), yield_rate=st.floats(0.0005, 0.25))
def test_clean_price_is_dirty_minus_accrued_and_accrual_is_bounded(
    case: tuple[TermSheet, date], yield_rate: float
) -> None:
    termsheet, settlement = case
    priced = price_bond(termsheet, settlement, yield_rate=yield_rate)
    assert priced.clean_price == pytest.approx(priced.dirty_price - priced.accrued, abs=1e-10)
    # Accrued can never be negative, and a single period cannot accrue more
    # than one full year of coupon even for a long stub.
    upper = float(termsheet.face * termsheet.coupon_rate) * 1.02 + 1e-9
    assert 0.0 <= priced.accrued <= upper
    assert priced.dirty_price >= 0.0


@_SETTINGS
@given(case=instruments(), yield_rate=st.floats(0.0005, 0.20))
def test_price_is_strictly_decreasing_in_yield(
    case: tuple[TermSheet, date], yield_rate: float
) -> None:
    termsheet, settlement = case
    low = price_bond(termsheet, settlement, yield_rate=yield_rate)
    high = price_bond(termsheet, settlement, yield_rate=yield_rate + 1e-3)
    assert low.clean_price > high.clean_price


@_SETTINGS
@given(case=instruments())
def test_coupon_exponents_form_a_unit_ladder(
    case: tuple[TermSheet, date],
) -> None:
    termsheet, settlement = case
    exponents = coupon_exponents(termsheet, settlement)
    assert exponents
    ordered = [exponents[key] for key in sorted(exponents)]
    assert ordered[0] > 0.0
    for left, right in zip(ordered, ordered[1:], strict=False):
        assert right - left == pytest.approx(1.0, abs=1e-12)


@_SETTINGS
@given(case=instruments())
def test_every_cash_flow_is_positive_and_principal_reconciles(
    case: tuple[TermSheet, date],
) -> None:
    termsheet, _ = case
    flows = build_cashflows(termsheet)
    assert flows
    assert all(flow.total >= 0 for flow in flows)
    assert flows[-1].date == termsheet.maturity_date
    assert sum(flow.principal for flow in flows) == termsheet.face


@_SETTINGS
@given(case=instruments(), yield_rate=st.floats(0.001, 0.15))
def test_analytic_and_numerical_dv01_agree(case: tuple[TermSheet, date], yield_rate: float) -> None:
    termsheet, settlement = case
    curve = flat_curve(yield_rate)
    table = dv01_table(termsheet, settlement, curve)
    assert table["analytic"] > 0.0
    assert table["relative_error"] < 1e-5


@_SETTINGS
@given(case=instruments())
def test_sensitivity_grid_is_monotone(case: tuple[TermSheet, date]) -> None:
    from yubi_bond.app.service import service

    termsheet, settlement = case
    series = service.sensitivity(termsheet, settlement, yield_rate=0.08, points=12, span=0.02)
    clean = [point["clean"] for point in series]
    assert clean == sorted(clean, reverse=True)
