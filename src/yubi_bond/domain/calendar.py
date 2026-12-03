"""Business-day calendars.

A calendar is an immutable set of holidays plus a weekend mask. Joint calendars
(a bond settling on both the issuer and settlement calendars) are supported via
``joint``.
"""

from __future__ import annotations

import calendar as _pycal
from dataclasses import dataclass
from datetime import date, timedelta

from .errors import CalendarError
from .types import BusinessDayConvention

# Monday == 0 ... Sunday == 6
SATURDAY = 5
SUNDAY = 6

_MONTH_LENGTHS = (31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)


def _days_in_month(year: int, month: int) -> int:
    """Fast month length; avoids ``calendar.monthrange`` in the schedule hot path."""
    if month == 2 and _pycal.isleap(year):
        return 29
    return _MONTH_LENGTHS[month - 1]


def is_last_day_of_month(value: date) -> bool:
    return value.day == _days_in_month(value.year, value.month)


def _years(*pairs: tuple[int, int, int]) -> set[date]:
    """Expand ``(month, day, year)`` triples to dates."""
    return {date(y, m, d) for m, d, y in pairs}


# Illustrative sovereign calendars. Production deployments load these from a
# data service; they are bounded, pure data here so the build stays hermetic.
_IN_HOLIDAYS: set[date] = set().union(
    _years(
        (1, 26, 2024),
        (3, 25, 2024),
        (3, 29, 2024),
        (4, 11, 2024),
        (4, 17, 2024),
        (5, 1, 2024),
        (6, 17, 2024),
        (7, 17, 2024),
        (8, 15, 2024),
        (10, 2, 2024),
        (10, 31, 2024),
        (11, 1, 2024),
        (12, 25, 2024),
        (1, 26, 2025),
        (2, 26, 2025),
        (3, 14, 2025),
        (3, 31, 2025),
        (4, 10, 2025),
        (4, 14, 2025),
        (4, 18, 2025),
        (5, 1, 2025),
        (8, 15, 2025),
        (10, 2, 2025),
        (10, 20, 2025),
        (10, 21, 2025),
        (12, 25, 2025),
        (1, 26, 2026),
        (3, 4, 2026),
        (3, 20, 2026),
        (4, 3, 2026),
        (4, 14, 2026),
        (5, 1, 2026),
        (8, 15, 2026),
        (10, 2, 2026),
        (11, 8, 2026),
        (12, 25, 2026),
        (1, 26, 2027),
        (3, 22, 2027),
        (4, 2, 2027),
        (4, 14, 2027),
        (5, 1, 2027),
        (8, 15, 2027),
        (10, 2, 2027),
        (12, 25, 2027),
    )
)

_US_HOLIDAYS: set[date] = set().union(
    _years(
        (1, 1, 2025),
        (1, 20, 2025),
        (2, 17, 2025),
        (5, 26, 2025),
        (6, 19, 2025),
        (7, 4, 2025),
        (9, 1, 2025),
        (11, 27, 2025),
        (12, 25, 2025),
        (1, 1, 2026),
        (1, 19, 2026),
        (2, 16, 2026),
        (5, 25, 2026),
        (6, 19, 2026),
        (7, 3, 2026),
        (9, 7, 2026),
        (11, 26, 2026),
        (12, 25, 2026),
    )
)

_UK_HOLIDAYS: set[date] = set().union(
    _years(
        (1, 1, 2025),
        (4, 18, 2025),
        (4, 21, 2025),
        (5, 5, 2025),
        (5, 26, 2025),
        (8, 25, 2025),
        (12, 25, 2025),
        (12, 26, 2025),
        (1, 1, 2026),
        (4, 3, 2026),
        (4, 6, 2026),
        (5, 4, 2026),
        (5, 25, 2026),
        (8, 31, 2026),
        (12, 25, 2026),
        (12, 28, 2026),
    )
)


@dataclass(frozen=True, slots=True)
class Calendar:
    name: str
    holidays: frozenset[date]
    weekend_days: frozenset[int] = frozenset({SATURDAY, SUNDAY})

    # -- queries -----------------------------------------------------------
    def is_weekend(self, value: date) -> bool:
        return value.weekday() in self.weekend_days

    def is_business_day(self, value: date) -> bool:
        return not self.is_weekend(value) and value not in self.holidays

    def business_days_between(self, start: date, end: date) -> int:
        """Count business days in ``[start, end)``."""
        if start > end:
            raise CalendarError("business_days_between requires start <= end")
        count = 0
        cursor = start
        while cursor < end:
            if self.is_business_day(cursor):
                count += 1
            cursor += timedelta(days=1)
        return count

    # -- arithmetic --------------------------------------------------------
    def advance(self, value: date, convention: BusinessDayConvention) -> date:
        if convention is BusinessDayConvention.UNADJUSTED:
            return value
        if convention is BusinessDayConvention.FOLLOWING:
            return self._roll_forward(value)
        if convention is BusinessDayConvention.PRECEDING:
            return self._roll_backward(value)
        if convention is BusinessDayConvention.MODIFIED_FOLLOWING:
            rolled = self._roll_forward(value)
            return self._roll_backward(value) if rolled.month != value.month else rolled
        if convention is BusinessDayConvention.MODIFIED_PRECEDING:
            rolled = self._roll_backward(value)
            return self._roll_forward(value) if rolled.month != value.month else rolled
        raise CalendarError(f"unsupported convention {convention!r}")

    def _roll_forward(self, value: date) -> date:
        cursor = value
        for _ in range(32):
            if self.is_business_day(cursor):
                return cursor
            cursor += timedelta(days=1)
        raise CalendarError(f"unable to roll forward from {value} on {self.name}")

    def _roll_backward(self, value: date) -> date:
        cursor = value
        for _ in range(32):
            if self.is_business_day(cursor):
                return cursor
            cursor -= timedelta(days=1)
        raise CalendarError(f"unable to roll backward from {value} on {self.name}")

    def joint(self, other: Calendar) -> Calendar:
        """A calendar that is closed when either input calendar is closed."""
        return Calendar(
            name=f"{self.name}+{other.name}",
            holidays=self.holidays | other.holidays,
            weekend_days=self.weekend_days | other.weekend_days,
        )


_REGISTRY: dict[str, Calendar] = {
    "IN": Calendar("IN", frozenset(_IN_HOLIDAYS)),
    "US": Calendar("US", frozenset(_US_HOLIDAYS)),
    "UK": Calendar("UK", frozenset(_UK_HOLIDAYS)),
    # "NONE" means no holiday list; Saturday and Sunday still close the market.
    # Use BusinessDayConvention.UNADJUSTED when no rolling is wanted at all.
    "NONE": Calendar("NONE", frozenset()),
}


def available_calendars() -> tuple[str, ...]:
    """Names of every registered calendar, sorted for display."""
    return tuple(sorted(_REGISTRY))


def get_calendar(name: str) -> Calendar:
    key = name.upper()
    if key not in _REGISTRY:
        raise CalendarError(f"unknown calendar {name!r}; available: {', '.join(sorted(_REGISTRY))}")
    return _REGISTRY[key]


def register_calendar(value: Calendar) -> None:
    _REGISTRY[value.name.upper()] = value


def add_months(value: date, months: int, *, eom: bool = False) -> date:
    """Shift by whole months, clamping the day and optionally pinning to EOM."""
    total = value.month - 1 + months
    year = value.year + total // 12
    month = total % 12 + 1
    last = _days_in_month(year, month)
    day = last if eom and is_last_day_of_month(value) else min(value.day, last)
    return date(year, month, day)
