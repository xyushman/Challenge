"""Business-day calendar arithmetic."""

from __future__ import annotations

from datetime import date
from typing import cast

import pytest

from yubi_bond.domain.calendar import (
    Calendar,
    add_months,
    available_calendars,
    get_calendar,
    is_last_day_of_month,
    register_calendar,
)
from yubi_bond.domain.errors import CalendarError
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


def test_business_days_between_rejects_a_reversed_interval() -> None:
    with pytest.raises(CalendarError, match="start <= end"):
        get_calendar("NONE").business_days_between(date(2024, 6, 10), date(2024, 6, 3))


def test_modified_preceding_stays_in_month_or_rolls_forward() -> None:
    cal = get_calendar("NONE")
    # 2024-06-01 is Saturday; preceding is Friday 2024-05-31, outside June.
    assert cal.advance(date(2024, 6, 1), BusinessDayConvention.MODIFIED_PRECEDING) == date(
        2024, 6, 3
    )
    # A Saturday that can roll back inside the same month stays there.
    assert cal.advance(date(2024, 6, 15), BusinessDayConvention.MODIFIED_PRECEDING) == date(
        2024, 6, 14
    )


def test_unsupported_convention_is_rejected() -> None:
    with pytest.raises(CalendarError, match="unsupported convention"):
        get_calendar("NONE").advance(date(2024, 6, 3), cast(BusinessDayConvention, "bogus"))


def test_closed_calendar_reports_an_exhausted_roll() -> None:
    closed = Calendar("CLOSED", frozenset(), frozenset(range(7)))
    with pytest.raises(CalendarError, match="unable to roll forward"):
        closed.advance(date(2024, 6, 3), BusinessDayConvention.FOLLOWING)
    with pytest.raises(CalendarError, match="unable to roll backward"):
        closed.advance(date(2024, 6, 3), BusinessDayConvention.PRECEDING)


def test_joint_calendar_closes_on_either_market() -> None:
    joint = get_calendar("IN").joint(get_calendar("US"))
    assert joint.name == "IN+US"
    in_holiday = date(2026, 1, 26)
    assert in_holiday in joint.holidays
    assert not joint.is_business_day(in_holiday)


def test_calendar_registry_can_be_extended() -> None:
    holiday = date(2035, 1, 1)
    register_calendar(Calendar("ZZ", frozenset({holiday})))
    registered = get_calendar("zz")
    assert registered.name == "ZZ"
    assert not registered.is_business_day(holiday)
    assert "ZZ" in available_calendars()


def test_weekend_and_business_day_queries() -> None:
    cal = get_calendar("NONE")
    assert cal.is_weekend(date(2024, 6, 1))
    assert not cal.is_weekend(date(2024, 6, 3))
    assert cal.is_business_day(date(2024, 6, 3))
    assert not cal.is_business_day(date(2024, 6, 1))


def test_add_months_supports_negative_offsets() -> None:
    assert add_months(date(2024, 3, 31), -1) == date(2024, 2, 29)


def test_is_last_day_of_month() -> None:
    assert is_last_day_of_month(date(2024, 2, 29))
    assert not is_last_day_of_month(date(2024, 2, 28))
