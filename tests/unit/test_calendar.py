"""Business-day calendar arithmetic."""

from __future__ import annotations

from datetime import date

from yubi_bond.domain.calendar import add_months, get_calendar
from yubi_bond.domain.types import BusinessDayConvention


def test_following_rolls_weekend_forward() -> None:
    cal = get_calendar("NONE")
    # 2024-06-01 is a Saturday.
    assert cal.advance(date(2024, 6, 1), BusinessDayConvention.FOLLOWING) == date(2024, 6, 3)


def test_preceding_rolls_weekend_backward() -> None:
    cal = get_calendar("NONE")
    assert cal.advance(date(2024, 6, 1), BusinessDayConvention.PRECEDING) == date(2024, 5, 31)


def test_modified_following_stays_in_month() -> None:
    cal = get_calendar("NONE")
    # 2024-06-30 is a Sunday; following would cross into July.
    assert cal.advance(date(2024, 6, 30), BusinessDayConvention.MODIFIED_FOLLOWING) == date(
        2024, 6, 28
    )


def test_unadjusted_is_identity() -> None:
    cal = get_calendar("NONE")
    value = date(2024, 6, 1)
    assert cal.advance(value, BusinessDayConvention.UNADJUSTED) == value


def test_advance_is_idempotent() -> None:
    cal = get_calendar("IN")
    value = date(2026, 1, 26)
    rolled = cal.advance(value, BusinessDayConvention.FOLLOWING)
    assert cal.advance(rolled, BusinessDayConvention.FOLLOWING) == rolled


def test_add_months_clamps_day() -> None:
    assert add_months(date(2024, 1, 31), 1) == date(2024, 2, 29)


def test_add_months_eom_pins_to_month_end() -> None:
    assert add_months(date(2024, 2, 29), 1, eom=True) == date(2024, 3, 31)


def test_business_days_between_counts_half_open_interval() -> None:
    cal = get_calendar("NONE")
    # Monday 2024-06-03 to Monday 2024-06-10 -> 5 business days in [start, end)
    assert cal.business_days_between(date(2024, 6, 3), date(2024, 6, 10)) == 5
