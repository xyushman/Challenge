"""The pricing core: yield <-> price, settlement, and valuation on a curve.

Conventions implemented here
----------------------------
* Yield mode uses the street convention: a cash flow falling on the *k*-th
  coupon boundary after settlement is discounted by ``(1 + y/f) ** (w + k)``,
  where ``w`` is the fraction of the current coupon period still to run.
  Exponents are derived from the **schedule**, not from the position of a cash
  flow in the list — otherwise a zero-coupon or amortising bond (which has
  fewer flows than coupon periods) discounts at the wrong tenor.
* Curve mode discounts each dated cash flow by ``DF(t)`` with ``t`` measured in
  ACT/365F years from settlement.
* Valuation dates are the unadjusted accrual dates. Business-day conventions
  move *payment* dates, which are exposed on the cash-flow table but do not
  shift the analytics grid. This is stated in the README so the choice is
  auditable rather than implicit.
"""

from __future__ import annotations

import math
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date as Date

from .cashflow import CashFlow, accrued_interest, build_cashflows
from .curve import YieldCurve
from .daycount import year_fraction
from .errors import ConvergenceError, ValidationError
from .schedule import CouponPeriod
from .termsheet import TermSheet


@dataclass(frozen=True, slots=True)
class CashFlowView:
    date: Date
    payment_date: Date
    coupon: float
    principal: float
    total: float
    discount_factor: float
    present_value: float


@dataclass(frozen=True, slots=True)
class PricingResult:
    isin: str
    settlement: Date
    currency: str
    clean_price: float
    dirty_price: float
    accrued: float
    yield_to_maturity: float
    mac_duration: float
    mod_duration: float
    convexity: float
    dv01: float
    cashflows: tuple[CashFlowView, ...] = ()
    warnings: tuple[str, ...] = ()
    curve_label: str = ""

    def to_dict(self) -> dict[str, object]:
        return {
            "isin": self.isin,
            "settlement": self.settlement.isoformat(),
            "currency": self.currency,
            "clean_price": round(self.clean_price, 6),
            "dirty_price": round(self.dirty_price, 6),
            "accrued": round(self.accrued, 6),
            "yield": round(self.yield_to_maturity, 8),
            "mac_duration": round(self.mac_duration, 6),
            "mod_duration": round(self.mod_duration, 6),
            "convexity": round(self.convexity, 6),
            "dv01": round(self.dv01, 8),
            "cashflows": [
                {
                    "date": cf.date.isoformat(),
                    "payment_date": cf.payment_date.isoformat(),
                    "coupon": round(cf.coupon, 6),
                    "principal": round(cf.principal, 6),
                    "total": round(cf.total, 6),
                    "discount_factor": round(cf.discount_factor, 8),
                    "present_value": round(cf.present_value, 6),
                }
                for cf in self.cashflows
            ],
            "warnings": list(self.warnings),
            "curve": self.curve_label,
        }


# ---------------------------------------------------------------------------
# Solver — Newton accelerated, bisection safeguarded
# ---------------------------------------------------------------------------
def solve_bracketed(
    func: Callable[[float], float],
    derivative: Callable[[float], float],
    low: float,
    high: float,
    *,
    initial: float | None = None,
    tolerance: float = 1e-10,
    max_iterations: int = 100,
) -> float:
    """Solve ``func(x) = 0`` on ``[low, high]`` with a guaranteed bracket."""
    f_low = func(low)
    f_high = func(high)
    if f_low == 0:
        return low
    if f_high == 0:
        return high
    if f_low * f_high > 0:
        raise ConvergenceError(
            f"root is not bracketed on [{low}, {high}]: "
            f"f(low)={f_low:.6g}, f(high)={f_high:.6g}"
        )

    x = initial if initial is not None and low < initial < high else 0.5 * (low + high)
    for _ in range(max_iterations):
        f_x = func(x)
        if abs(f_x) < tolerance:
            return x
        if f_x * f_low < 0:
            high = x
            f_high = f_x
        else:
            low = x
            f_low = f_x

        slope = derivative(x)
        candidate = x - f_x / slope if slope != 0.0 and math.isfinite(slope) else None
        if candidate is None or not (low < candidate < high):
            candidate = 0.5 * (low + high)
        if abs(candidate - x) < tolerance:
            return candidate
        x = candidate

    raise ConvergenceError("yield solver failed to converge")


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _remaining(
    termsheet: TermSheet,
    settlement: Date,
    flows: tuple[CashFlow, ...] | None = None,
) -> list[CashFlow]:
    stream = flows if flows is not None else build_cashflows(termsheet)
    return [cf for cf in stream if cf.date > settlement]


def period_remaining_fraction(
    termsheet: TermSheet,
    settlement: Date,
    schedule: tuple[CouponPeriod, ...] | None = None,
) -> float:
    """Fraction of the current coupon period still to run, in nominal periods.

    The street convention measures ``w`` in **coupon periods**, not in years:
    days remaining divided by days in the period. Expressing it through the
    quasi-period chain keeps the result correct for short and long stubs, where
    the current payment spans less (or more) than one nominal period.
    """
    for period in schedule if schedule is not None else termsheet.schedule():
        if period.accrual_start <= settlement < period.accrual_end:
            remaining = 0.0
            for quasi_start, quasi_end in period.quasi_periods:
                span = (quasi_end - quasi_start).days
                if span <= 0:  # pragma: no cover - schedule rejects this
                    continue
                covered_start = max(settlement, quasi_start)
                if covered_start >= quasi_end:
                    continue
                remaining += (quasi_end - covered_start).days / span
            return max(remaining, 1e-9)
    return 1.0


def coupon_exponents(
    termsheet: TermSheet,
    settlement: Date,
    schedule: tuple[CouponPeriod, ...] | None = None,
) -> dict[Date, float]:
    """Map each future coupon date to its discount exponent in coupon periods."""
    schedule = schedule if schedule is not None else termsheet.schedule()
    index_of_settlement: int | None = None
    for index, period in enumerate(schedule):
        if period.accrual_start <= settlement < period.accrual_end:
            index_of_settlement = index
            break
    if index_of_settlement is None:
        return {}

    w = period_remaining_fraction(termsheet, settlement, schedule)
    exponents: dict[Date, float] = {}
    for index in range(index_of_settlement, len(schedule)):
        period = schedule[index]
        exponents[period.accrual_end] = w + (index - index_of_settlement)
    return exponents


def _exponent_for(
    exponents: dict[Date, float], termsheet: TermSheet, settlement: Date, target: Date
) -> float:
    if target in exponents:
        return exponents[target]
    # Off-schedule flow (e.g. an amortisation on a non-coupon date): approximate
    # with the actual year fraction so the result stays monotone and finite.
    years = float(year_fraction("ACT/365F", settlement, target))
    return years * termsheet.frequency


def dirty_price_from_yield(
    termsheet: TermSheet,
    settlement: Date,
    yield_rate: float,
    *,
    flows: tuple[CashFlow, ...] | None = None,
    schedule: tuple[CouponPeriod, ...] | None = None,
) -> float:
    """Dirty price per ``face`` units for an annualised yield."""
    remaining = _remaining(termsheet, settlement, flows)
    if not remaining:
        return 0.0
    frequency = termsheet.frequency
    base = 1.0 + yield_rate / frequency
    if base <= 0:
        raise ValidationError("yield is below the lower bound implied by frequency")

    exponents = coupon_exponents(termsheet, settlement, schedule)
    total = 0.0
    for flow in remaining:
        exponent = _exponent_for(exponents, termsheet, settlement, flow.date)
        total += float(flow.total) / base**exponent
    return total


def clean_price_from_yield(
    termsheet: TermSheet,
    settlement: Date,
    yield_rate: float,
    *,
    flows: tuple[CashFlow, ...] | None = None,
    schedule: tuple[CouponPeriod, ...] | None = None,
) -> float:
    return dirty_price_from_yield(
        termsheet, settlement, yield_rate, flows=flows, schedule=schedule
    ) - float(accrued_interest(termsheet, settlement, schedule))


def yield_from_dirty(
    termsheet: TermSheet,
    settlement: Date,
    dirty_price: float,
    *,
    flows: tuple[CashFlow, ...] | None = None,
    schedule: tuple[CouponPeriod, ...] | None = None,
) -> float:
    frequency = termsheet.frequency
    exponents = coupon_exponents(termsheet, settlement, schedule)
    remaining = _remaining(termsheet, settlement, flows)

    def objective(y: float) -> float:
        base = 1.0 + y / frequency
        total = 0.0
        for flow in remaining:
            exponent = _exponent_for(exponents, termsheet, settlement, flow.date)
            total += float(flow.total) / base**exponent
        return total - dirty_price

    def derivative(y: float) -> float:
        base = 1.0 + y / frequency
        total = 0.0
        for flow in remaining:
            exponent = _exponent_for(exponents, termsheet, settlement, flow.date)
            total += -exponent / frequency * float(flow.total) / base ** (exponent + 1)
        return total

    return solve_bracketed(
        objective,
        derivative,
        -0.99,
        10.0,
        initial=min(max(float(termsheet.coupon_rate), -0.5), 0.5),
    )


def yield_from_clean(
    termsheet: TermSheet,
    settlement: Date,
    clean_price: float,
    *,
    flows: tuple[CashFlow, ...] | None = None,
    schedule: tuple[CouponPeriod, ...] | None = None,
) -> float:
    dirty = clean_price + float(accrued_interest(termsheet, settlement, schedule))
    return yield_from_dirty(termsheet, settlement, dirty, flows=flows, schedule=schedule)


# ---------------------------------------------------------------------------
# Curve mode
# ---------------------------------------------------------------------------
def _curve_time(settlement: Date, target: Date) -> float:
    # ACT/365F, inlined because this is the curve-mode inner loop.
    return (target - settlement).days / 365.0


def dirty_price_on_curve(
    termsheet: TermSheet,
    settlement: Date,
    curve: YieldCurve,
    *,
    spread: float = 0.0,
    flows: tuple[CashFlow, ...] | None = None,
) -> tuple[float, list[CashFlowView]]:
    remaining = _remaining(termsheet, settlement, flows)
    total = 0.0
    views: list[CashFlowView] = []
    for flow in remaining:
        t = _curve_time(settlement, flow.date)
        df = curve.discount(t)
        if spread:
            df *= pow(2.718281828459045, -spread * t)
        pv = float(flow.total) * df
        total += pv
        views.append(
            CashFlowView(
                date=flow.date,
                payment_date=flow.payment_date,
                coupon=float(flow.coupon),
                principal=float(flow.principal),
                total=float(flow.total),
                discount_factor=df,
                present_value=pv,
            )
        )
    return total, views


def discount_factor_view(
    termsheet: TermSheet,
    settlement: Date,
    curve: YieldCurve,
    *,
    spread: float = 0.0,
    flows: tuple[CashFlow, ...] | None = None,
) -> tuple[CashFlowView, ...]:
    _, views = dirty_price_on_curve(termsheet, settlement, curve, spread=spread, flows=flows)
    return tuple(views)


# ---------------------------------------------------------------------------
# Public entry point
# ---------------------------------------------------------------------------
def price_bond(
    termsheet: TermSheet,
    settlement: Date,
    *,
    curve: YieldCurve | None = None,
    yield_rate: float | None = None,
    clean_price: float | None = None,
    spread: float = 0.0,
) -> PricingResult:
    """Price a bond from a curve, a yield, or a market clean price."""
    if settlement < termsheet.issue_date:
        raise ValidationError("settlement cannot precede the issue date")
    if settlement >= termsheet.maturity_date:
        raise ValidationError("settlement must precede maturity")
    for label, value in (
        ("yield_rate", yield_rate),
        ("clean_price", clean_price),
        ("spread", spread),
    ):
        if value is not None and not math.isfinite(value):
            raise ValidationError(f"{label} must be a finite number")

    warnings: list[str] = []
    if termsheet.coupon_rate == 0:
        warnings.append("zero-coupon instrument: no intermediate coupons")

    # Build the schedule and cash-flow stream once, then thread them through
    # every valuation stage. Rebuilding them per call was the dominant cost in
    # the benchmark (nine schedule constructions per instrument).
    schedule = termsheet.schedule()
    flows = build_cashflows(termsheet, schedule)
    accrued = float(accrued_interest(termsheet, settlement, schedule))

    curve_views: list[CashFlowView] = []
    if yield_rate is not None:
        dirty = dirty_price_from_yield(
            termsheet, settlement, yield_rate, flows=flows, schedule=schedule
        )
        ytm = yield_rate
    elif clean_price is not None:
        dirty = clean_price + accrued
        ytm = yield_from_dirty(termsheet, settlement, dirty, flows=flows, schedule=schedule)
    elif curve is not None:
        dirty, curve_views = dirty_price_on_curve(
            termsheet, settlement, curve, spread=spread, flows=flows
        )
        ytm = yield_from_dirty(termsheet, settlement, dirty, flows=flows, schedule=schedule)
    else:
        raise ValidationError("one of curve, yield_rate, or clean_price must be supplied")

    clean = dirty - accrued
    risk = _risk_measures(termsheet, settlement, ytm, flows=flows, schedule=schedule)

    if curve is not None:
        views = tuple(curve_views)
        label = curve.label
    else:
        views = tuple(_view_for_yield(termsheet, settlement, ytm, flows=flows, schedule=schedule))
        label = ""

    return PricingResult(
        isin=termsheet.isin,
        settlement=settlement,
        currency=termsheet.currency,
        clean_price=clean,
        dirty_price=dirty,
        accrued=accrued,
        yield_to_maturity=ytm,
        mac_duration=risk["mac"],
        mod_duration=risk["mod"],
        convexity=risk["convexity"],
        dv01=risk["dv01"],
        cashflows=views,
        warnings=tuple(warnings),
        curve_label=label,
    )


def _risk_measures(
    termsheet: TermSheet,
    settlement: Date,
    yield_rate: float,
    *,
    flows: tuple[CashFlow, ...] | None = None,
    schedule: tuple[CouponPeriod, ...] | None = None,
) -> dict[str, float]:
    remaining = _remaining(termsheet, settlement, flows)
    frequency = termsheet.frequency
    base = 1.0 + yield_rate / frequency
    exponents = coupon_exponents(termsheet, settlement, schedule)
    dirty = 0.0
    weighted_time = 0.0
    weighted_convex = 0.0
    for flow in remaining:
        exponent = _exponent_for(exponents, termsheet, settlement, flow.date)
        t = exponent / frequency
        pv = float(flow.total) / base**exponent
        dirty += pv
        weighted_time += pv * t
        weighted_convex += pv * t * (t + 1.0 / frequency)
    if dirty == 0:  # pragma: no cover - guarded by settlement < maturity
        return {"mac": 0.0, "mod": 0.0, "convexity": 0.0, "dv01": 0.0}
    mac = weighted_time / dirty
    mod = mac / base
    convexity = weighted_convex / dirty / (base**2)
    return {"mac": mac, "mod": mod, "convexity": convexity, "dv01": dirty * mod * 1e-4}


def _view_for_yield(
    termsheet: TermSheet,
    settlement: Date,
    yield_rate: float,
    *,
    flows: tuple[CashFlow, ...] | None = None,
    schedule: tuple[CouponPeriod, ...] | None = None,
) -> list[CashFlowView]:
    remaining = _remaining(termsheet, settlement, flows)
    frequency = termsheet.frequency
    base = 1.0 + yield_rate / frequency
    exponents = coupon_exponents(termsheet, settlement, schedule)
    views: list[CashFlowView] = []
    for flow in remaining:
        exponent = _exponent_for(exponents, termsheet, settlement, flow.date)
        df = 1.0 / base**exponent
        views.append(
            CashFlowView(
                date=flow.date,
                payment_date=flow.payment_date,
                coupon=float(flow.coupon),
                principal=float(flow.principal),
                total=float(flow.total),
                discount_factor=df,
                present_value=float(flow.total) * df,
            )
        )
    return views
