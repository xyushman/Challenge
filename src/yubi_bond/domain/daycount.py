"""Day-count conventions.

Every fraction is computed as an exact :class:`fractions.Fraction`; callers only
convert to ``Decimal``/``float`` at the money boundary. This eliminates drift in
stub arithmetic, where naive float accumulation can move a coupon by a cent.

ACT/ACT ICMA is the only convention that needs context: the quasi-coupon period
boundaries that the schedule exposes for long stubs.
"""

from __future__ import annotations

import calendar as _pycal
from collections.abc import Callable, Iterable
from datetime import date
from fractions import Fraction

from .errors import ConventionError
from .types import DayCount

QuasiPeriod = tuple[date, date]


def _days(start: date, end: date) -> int:
    return (end - start).days


def _is_last_day_of_month(value: date) -> bool:
    return value.day == _pycal.monthrange(value.year, value.month)[1]


def _is_last_day_of_feb(value: date) -> bool:
    return value.month == 2 and _is_last_day_of_month(value)


# ---------------------------------------------------------------------------
# Actual conventions
# ---------------------------------------------------------------------------
def act_365f(start: date, end: date) -> Fraction:
    return Fraction(_days(start, end), 365)


def act_360(start: date, end: date) -> Fraction:
    return Fraction(_days(start, end), 360)


def act_act_isda(start: date, end: date) -> Fraction:
    """Split the accrual period at calendar-year boundaries."""
    if start == end:
        return Fraction(0)
    if start > end:
        return -act_act_isda(end, start)
    total = Fraction(0)
    for year in range(start.year, end.year + 1):
        window_start = max(start, date(year, 1, 1))
        window_end = min(end, date(year + 1, 1, 1))
        if window_start >= window_end:
            continue
        base = 366 if _pycal.isleap(year) else 365
        total += Fraction(_days(window_start, window_end), base)
    return total


def act_act_icma(
    start: date,
    end: date,
    frequency: int,
    quasi_periods: Iterable[QuasiPeriod],
) -> Fraction:
    """ICMA / ISMA actual-actual.

    Each quasi-coupon period contributes the fraction of itself that the accrual
    period covers, scaled by ``1 / frequency``.
    """
    if frequency <= 0:
        raise ConventionError("ACT/ACT ICMA requires a positive frequency")
    periods = list(quasi_periods)
    if not periods:
        raise ConventionError("ACT/ACT ICMA requires quasi-coupon period boundaries")

    total = Fraction(0)
    for q_start, q_end in periods:
        lo = max(start, q_start)
        hi = min(end, q_end)
        if lo >= hi:
            continue
        span = _days(q_start, q_end)
        if span <= 0:
            raise ConventionError("quasi-coupon period has non-positive length")
        total += Fraction(_days(lo, hi), span)
    return total / frequency


def nl_365(start: date, end: date) -> Fraction:
    """Actual days excluding 29 February."""
    if start == end:
        return Fraction(0)
    if start > end:
        return -nl_365(end, start)
    days = 0
    cursor = start
    while cursor < end:
        cursor_next = cursor.fromordinal(cursor.toordinal() + 1)
        if not (
            cursor_next.month == 2 and cursor_next.day == 29 and _pycal.isleap(cursor_next.year)
        ):
            days += 1
        cursor = cursor_next
    return Fraction(days, 365)


# ---------------------------------------------------------------------------
# 30/360 family
# ---------------------------------------------------------------------------
def thirty_360_us(start: date, end: date) -> Fraction:
    """US bond basis (SIFMA 30/360)."""
    d1, d2 = start.day, end.day
    if _is_last_day_of_feb(start) and _is_last_day_of_feb(end):
        d2 = 30
    if _is_last_day_of_feb(start):
        d1 = 30
    if d1 == 31:
        d1 = 30
    if d2 == 31 and d1 == 30:
        d2 = 30
    return Fraction(
        360 * (end.year - start.year) + 30 * (end.month - start.month) + (d2 - d1),
        360,
    )


def thirty_e_360(start: date, end: date) -> Fraction:
    """Eurobond basis: both 31st days collapse to the 30th."""
    d1 = 30 if start.day == 31 else start.day
    d2 = 30 if end.day == 31 else end.day
    return Fraction(
        360 * (end.year - start.year) + 30 * (end.month - start.month) + (d2 - d1),
        360,
    )


def thirty_e_360_isda(start: date, end: date) -> Fraction:
    """ISDA: last day of *any* month collapses to the 30th."""
    d1 = 30 if _is_last_day_of_month(start) else start.day
    d2 = 30 if _is_last_day_of_month(end) else end.day
    return Fraction(
        360 * (end.year - start.year) + 30 * (end.month - start.month) + (d2 - d1),
        360,
    )


def one_one(start: date, end: date) -> Fraction:
    return Fraction(1)


# ---------------------------------------------------------------------------
# Dispatch
# ---------------------------------------------------------------------------
_ACTUAL: dict[DayCount, Callable[[date, date], Fraction]] = {
    DayCount.ACT_365F: act_365f,
    DayCount.ACT_360: act_360,
    DayCount.ACT_ACT_ISDA: act_act_isda,
    DayCount.THIRTY_360_US: thirty_360_us,
    DayCount.THIRTY_E_360: thirty_e_360,
    DayCount.THIRTY_E_360_ISDA: thirty_e_360_isda,
    DayCount.NL_365: nl_365,
    DayCount.ONE_ONE: one_one,
}

SUPPORTED_CONVENTIONS: tuple[str, ...] = tuple(sorted({c.value for c in DayCount}))


def resolve(convention: str | DayCount) -> DayCount:
    if isinstance(convention, DayCount):
        return convention
    for candidate in DayCount:
        if candidate.value.lower() == str(convention).strip().lower():
            return candidate
    raise ConventionError(
        f"unknown day-count convention {convention!r}; "
        f"supported: {', '.join(SUPPORTED_CONVENTIONS)}"
    )


def year_fraction(
    convention: str | DayCount,
    start: date,
    end: date,
    *,
    frequency: int | None = None,
    quasi_periods: Iterable[QuasiPeriod] | None = None,
) -> Fraction:
    """Signed year fraction between two dates under ``convention``."""
    resolved = resolve(convention)
    if resolved is DayCount.ACT_ACT_ICMA:
        if frequency is None or quasi_periods is None:
            raise ConventionError("ACT/ACT ICMA requires frequency and quasi_periods context")
        return act_act_icma(start, end, frequency, quasi_periods)
    return _ACTUAL[resolved](start, end)
