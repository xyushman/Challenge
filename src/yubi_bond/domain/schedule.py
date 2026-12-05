"""Coupon schedule construction.

The schedule is the foundation the pricer stands on, so the rules are explicit:

* Coupon *accrual* dates are unadjusted; only *payment* dates are rolled by the
  business-day convention. Mixing the two is the classic source of one-day
  pricing errors.
* The grid is anchored on the maturity date, which guarantees the final coupon
  is never an accidental stub.
* A long stub is a single coupon payment whose accrual period spans several
  quasi-coupon periods. ``quasi_periods`` exposes those boundaries so
  ACT/ACT ICMA can integrate over them.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from functools import lru_cache
from typing import NamedTuple

from .calendar import Calendar, add_months, is_last_day_of_month
from .errors import ValidationError
from .types import BusinessDayConvention, Frequency

QuasiPeriod = tuple[date, date]


@dataclass(frozen=True, slots=True)
class CouponPeriod:
    accrual_start: date
    accrual_end: date
    payment_date: date
    is_stub: bool
    quasi_periods: tuple[QuasiPeriod, ...]

    @property
    def days(self) -> int:
        return (self.accrual_end - self.accrual_start).days


def _month_span(start: date, end: date) -> int:
    """Approximate whole-month distance, used only for stub classification."""
    return (end.year - start.year) * 12 + (end.month - start.month)


def _quasi_chain(start: date, end: date, step: int, eom: bool) -> tuple[QuasiPeriod, ...]:
    """Split ``[start, end]`` into nominal sub-periods measured back from ``end``."""
    if step <= 0:
        raise ValidationError("schedule step must be positive")
    mids: list[date] = []
    k = 1
    while True:
        candidate = add_months(end, -k * step, eom=eom)
        if candidate <= start:
            break
        mids.append(candidate)
        k += 1
    if k > 240:  # pragma: no cover - defensive bound for pathological inputs
        raise ValidationError("schedule generation exceeded 240 quasi-periods")
    mids.reverse()
    chain = [start, *mids, end]
    return tuple(zip(chain, chain[1:], strict=False))


def generate_schedule(
    *,
    issue_date: date,
    maturity_date: date,
    frequency: Frequency | int,
    calendar: Calendar,
    business_day_convention: BusinessDayConvention,
    eom: bool = False,
    first_coupon_date: date | None = None,
) -> tuple[CouponPeriod, ...]:
    """Build the coupon schedule for a vanilla or stub bond (bounded LRU cached)."""
    return _generate_schedule_cached(
        issue_date,
        maturity_date,
        int(frequency),
        calendar,
        business_day_convention,
        eom,
        first_coupon_date,
    )


@lru_cache(maxsize=2048)
def _generate_schedule_cached(
    issue_date: date,
    maturity_date: date,
    frequency_int: int,
    calendar: Calendar,
    business_day_convention: BusinessDayConvention,
    eom: bool,
    first_coupon_date: date | None,
) -> tuple[CouponPeriod, ...]:
    if issue_date >= maturity_date:
        raise ValidationError("issue_date must precede maturity_date")

    freq = Frequency(frequency_int)
    step = freq.months
    eom_rule = eom and is_last_day_of_month(maturity_date)

    # ---- coupon date grid -------------------------------------------------
    if first_coupon_date is None:
        grid: list[date] = []
        k = 0
        while True:
            cursor = add_months(maturity_date, -k * step, eom=eom_rule)
            grid.append(cursor)
            if cursor <= issue_date:
                break
            k += 1
            if k > 2400:  # pragma: no cover - defensive bound
                raise ValidationError("coupon grid exceeded 2400 periods")
        grid.reverse()
        if grid[0] == issue_date:
            dates = grid
        else:
            dates = [issue_date, *[d for d in grid if d > issue_date]]
    else:
        if not (issue_date < first_coupon_date < maturity_date):
            raise ValidationError("first_coupon_date must fall strictly between issue and maturity")
        dates = [issue_date]
        k = 0
        while True:
            cursor = add_months(first_coupon_date, k * step, eom=eom_rule)
            if cursor >= maturity_date:
                break
            if cursor > dates[-1]:
                dates.append(cursor)
            k += 1
            if k > 2400:  # pragma: no cover
                raise ValidationError("coupon grid exceeded 2400 periods")
        dates.append(maturity_date)

    # de-duplicate while preserving order
    ordered: list[date] = []
    for candidate in dates:
        if not ordered or candidate > ordered[-1]:
            ordered.append(candidate)
    if len(ordered) < 2:
        raise ValidationError("schedule must contain at least one coupon period")

    # ---- periods ----------------------------------------------------------
    periods: list[CouponPeriod] = []
    for start, end in zip(ordered, ordered[1:], strict=False):
        nominal_end = add_months(start, step, eom=eom_rule)
        if end == nominal_end:
            quasi: tuple[QuasiPeriod, ...] = ((start, end),)
            is_stub = False
        elif end < nominal_end:
            # A short stub accrues over part of a full nominal period, so the
            # quasi-period must be the *nominal* period ending on the coupon
            # date — not the stub itself, which would wrongly yield a full
            # coupon.
            quasi = ((add_months(end, -step, eom=eom_rule), end),)
            is_stub = True
        else:
            quasi = _quasi_chain(start, end, step, eom_rule)
            is_stub = True

        periods.append(
            CouponPeriod(
                accrual_start=start,
                accrual_end=end,
                payment_date=calendar.advance(end, business_day_convention),
                is_stub=is_stub,
                quasi_periods=quasi,
            )
        )

    _validate(periods, issue_date, maturity_date)
    return tuple(periods)


def _validate(periods: Sequence[CouponPeriod], issue: date, maturity: date) -> None:
    if periods[0].accrual_start != issue:
        raise ValidationError("schedule must start on the issue date")
    if periods[-1].accrual_end != maturity:
        raise ValidationError("schedule must end on the maturity date")
    for left, right in zip(periods, periods[1:], strict=False):
        if left.accrual_end != right.accrual_start:
            raise ValidationError("schedule contains a date gap")
        if left.payment_date > right.payment_date:
            raise ValidationError("payment dates must be non-decreasing")


def coupon_count(issue: date, maturity: date, frequency: Frequency | int) -> int:
    freq = Frequency(int(frequency))
    return max(1, round(_month_span(issue, maturity) / freq.months))


class ScheduleCacheInfo(NamedTuple):
    """Snapshot of the bounded schedule cache counters."""

    hits: int
    misses: int
    maxsize: int | None
    currsize: int


def schedule_cache_info() -> ScheduleCacheInfo:
    """Return the public schedule-cache counters used by the benchmark harness."""
    info = _generate_schedule_cached.cache_info()
    return ScheduleCacheInfo(info.hits, info.misses, info.maxsize, info.currsize)
