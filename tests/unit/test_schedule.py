"""Schedule construction: counts, stubs, EOM and quasi-periods."""

from __future__ import annotations

from datetime import date

from yubi_bond.domain.calendar import get_calendar
from yubi_bond.domain.schedule import generate_schedule
from yubi_bond.domain.types import BusinessDayConvention, Frequency


def _schedule(**overrides: object):
    params: dict[str, object] = {
        "issue_date": date(2024, 5, 15),
        "maturity_date": date(2034, 5, 15),
        "frequency": Frequency.SEMIANNUAL,
        "calendar": get_calendar("NONE"),
        "business_day_convention": BusinessDayConvention.UNADJUSTED,
        "eom": False,
        "first_coupon_date": None,
    }
    params.update(overrides)
    return generate_schedule(**params)  # type: ignore[arg-type]


def test_regular_semiannual_schedule_has_twenty_periods() -> None:
    periods = _schedule()
    assert len(periods) == 20
    assert periods[0].accrual_start == date(2024, 5, 15)
    assert periods[-1].accrual_end == date(2034, 5, 15)
    assert not any(p.is_stub for p in periods)


def test_schedule_is_contiguous_and_ordered() -> None:
    periods = _schedule()
    for left, right in zip(periods, periods[1:], strict=False):
        assert left.accrual_end == right.accrual_start
        assert left.payment_date <= right.payment_date


def test_short_front_stub() -> None:
    periods = _schedule(issue_date=date(2024, 1, 10))
    assert periods[0].is_stub
    assert periods[0].accrual_start == date(2024, 1, 10)
    assert periods[1].accrual_start == date(2024, 5, 15)
    assert not periods[1].is_stub


def test_long_front_stub_has_two_quasi_periods() -> None:
    periods = _schedule(
        issue_date=date(2024, 1, 15),
        maturity_date=date(2026, 1, 15),
        first_coupon_date=date(2024, 12, 15),
    )
    assert periods[0].is_stub
    assert len(periods[0].quasi_periods) == 2
    assert periods[0].quasi_periods[0][0] == date(2024, 1, 15)
    assert periods[0].quasi_periods[-1][1] == date(2024, 12, 15)


def test_eom_rule_pins_coupon_dates() -> None:
    periods = _schedule(
        issue_date=date(2024, 1, 31),
        maturity_date=date(2034, 1, 31),
        eom=True,
    )
    assert all(p.accrual_end.day in {28, 29, 30, 31} for p in periods)
    assert periods[-1].accrual_end == date(2034, 1, 31)
    assert not any(p.is_stub for p in periods)


def test_annual_frequency_produces_yearly_coupons() -> None:
    periods = _schedule(frequency=Frequency.ANNUAL)
    assert len(periods) == 10
    assert periods[1].accrual_end.year - periods[1].accrual_start.year == 1
