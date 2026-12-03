"""Coupon and principal cash-flow construction.

Coupon sizing policy
--------------------
A regular coupon is exactly ``face * rate / frequency``. A stub coupon is scaled
by the ratio of the accrual period to the nominal period, computed in the bond's
own day-count convention. This is the only place a stub factor is applied, and
it is derived from the quasi-period chain the schedule exposes — never hardcoded.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date as Date
from decimal import Decimal
from fractions import Fraction

from .daycount import year_fraction
from .schedule import CouponPeriod
from .termsheet import TermSheet


@dataclass(frozen=True, slots=True)
class CashFlow:
    """A dated cash flow, expressed per ``face`` units of the instrument."""

    date: Date
    payment_date: Date
    coupon: Decimal
    principal: Decimal
    period_index: int

    @property
    def total(self) -> Decimal:
        return self.coupon + self.principal

    @property
    def is_principal(self) -> bool:
        return self.principal > 0


def stub_factor(period: CouponPeriod, convention: str, frequency: int) -> Fraction:
    """Scale a coupon by how much of a nominal period the accrual actually covers."""
    if not period.is_stub:
        return Fraction(1)
    total = Fraction(0)
    for q_start, q_end in period.quasi_periods:
        lo = max(period.accrual_start, q_start)
        hi = min(period.accrual_end, q_end)
        if lo >= hi:
            continue
        numerator = year_fraction(
            convention, lo, hi, frequency=frequency, quasi_periods=((q_start, q_end),)
        )
        denominator = year_fraction(
            convention, q_start, q_end, frequency=frequency, quasi_periods=((q_start, q_end),)
        )
        if denominator == 0:
            continue
        total += Fraction(numerator) / Fraction(denominator)
    return total


def _to_decimal(value: Fraction) -> Decimal:
    return Decimal(value.numerator) / Decimal(value.denominator)


def build_cashflows(
    termsheet: TermSheet, schedule: tuple[CouponPeriod, ...] | None = None
) -> tuple[CashFlow, ...]:
    """Return the full dated cash-flow stream for an instrument."""
    schedule = schedule if schedule is not None else termsheet.schedule()
    coupons: dict[Date, Decimal] = {}
    payment_dates: dict[Date, Date] = {}
    indices: dict[Date, int] = {}

    for index, period in enumerate(schedule):
        date_key = period.accrual_end
        if termsheet.coupon_rate > 0:
            factor = stub_factor(period, termsheet.day_count, termsheet.frequency)
            amount = (
                termsheet.face
                * termsheet.coupon_rate
                / Decimal(termsheet.frequency)
                * _to_decimal(factor)
            )
            coupons[date_key] = coupons.get(date_key, Decimal(0)) + amount
        payment_dates[date_key] = period.payment_date
        indices[date_key] = index

    principals: dict[Date, Decimal] = {}
    if termsheet.amortization:
        for entry in termsheet.amortization:
            amount = termsheet.face * entry.factor
            principals[entry.date] = principals.get(entry.date, Decimal(0)) + amount
    else:
        principals[termsheet.maturity_date] = termsheet.face

    all_dates = sorted(set(coupons) | set(principals))
    flows: list[CashFlow] = []
    for index, value in enumerate(all_dates):
        payment = payment_dates.get(value)
        if payment is None:
            payment = termsheet.cal.advance(value, termsheet.bdc)
        flows.append(
            CashFlow(
                date=value,
                payment_date=payment,
                coupon=coupons.get(value, Decimal(0)),
                principal=principals.get(value, Decimal(0)),
                period_index=indices.get(value, index),
            )
        )
    return tuple(flows)


def accrued_interest(
    termsheet: TermSheet,
    settlement: Date,
    schedule: tuple[CouponPeriod, ...] | None = None,
) -> Decimal:
    """Accrued coupon from the last coupon date to settlement."""
    if termsheet.coupon_rate == 0:
        return Decimal(0)
    schedule = schedule if schedule is not None else termsheet.schedule()
    for period in schedule:
        if period.accrual_start <= settlement <= period.accrual_end:
            fraction = year_fraction(
                termsheet.day_count,
                period.accrual_start,
                settlement,
                frequency=termsheet.frequency,
                quasi_periods=period.quasi_periods,
            )
            return termsheet.face * termsheet.coupon_rate * _to_decimal(Fraction(fraction))
    return Decimal(0)
