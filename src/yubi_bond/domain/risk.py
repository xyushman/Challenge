"""Risk analytics.

DV01 is computed two ways and cross-checked:

* analytic — ``dirty * modified_duration * 1e-4``
* numerical — reprice after a ±1bp bump of the yield-to-maturity

Because both measure sensitivity to the *same* variable (yield), agreement
between them is a real invariant and is asserted in the test suite. A separate
``curve_dv01`` measures a parallel bump of the zero curve; that is a different
risk and is deliberately not compared to the analytic yield DV01.
"""

from __future__ import annotations

from datetime import date

from .curve import CurvePoint, YieldCurve, build_curve
from .pricing import dirty_price_from_yield, dirty_price_on_curve, price_bond
from .termsheet import TermSheet


def parallel_shift(curve: YieldCurve, basis_points: float) -> YieldCurve:
    delta = basis_points / 10_000.0
    return build_curve(
        [CurvePoint(p.tenor, p.rate + delta) for p in curve.pillars],
        kind="zero",
        label=f"{curve.label}|{basis_points:+.1f}bp",
        interp=curve.interp,
    )


def key_rate_durations(
    termsheet: TermSheet,
    settlement: date,
    curve: YieldCurve,
    *,
    bump_bp: float = 1.0,
) -> dict[float, float]:
    """Positive DV01 contribution (per 100 face) of a bump at each pillar.

    A rise in rates lowers the price, so the contribution is ``base - bumped``.
    Summing the pillars reproduces :func:`curve_dv01` to first order.
    """
    base, _ = dirty_price_on_curve(termsheet, settlement, curve)
    result: dict[float, float] = {}
    for index, pillar in enumerate(curve.pillars):
        shifted = [
            CurvePoint(p.tenor, p.rate + (bump_bp / 10_000.0 if j == index else 0.0))
            for j, p in enumerate(curve.pillars)
        ]
        bumped, _ = dirty_price_on_curve(
            termsheet, settlement, build_curve(shifted, kind="zero", interp=curve.interp)
        )
        result[pillar.tenor] = base - bumped
    return result


def curve_dv01(termsheet: TermSheet, settlement: date, curve: YieldCurve) -> float:
    """DV01 per 100 face from a central difference on the zero curve."""
    up, _ = dirty_price_on_curve(termsheet, settlement, parallel_shift(curve, 1.0))
    down, _ = dirty_price_on_curve(termsheet, settlement, parallel_shift(curve, -1.0))
    return (down - up) / 2.0


def numerical_dv01(termsheet: TermSheet, settlement: date, curve: YieldCurve) -> float:
    """DV01 per 100 face from a central difference in yield-to-maturity."""
    yield_rate = price_bond(termsheet, settlement, curve=curve).yield_to_maturity
    bump = 1e-4
    up = dirty_price_from_yield(termsheet, settlement, yield_rate + bump)
    down = dirty_price_from_yield(termsheet, settlement, yield_rate - bump)
    return (down - up) / 2.0


def analytic_dv01(termsheet: TermSheet, settlement: date, curve: YieldCurve) -> float:
    priced = price_bond(termsheet, settlement, curve=curve)
    return priced.dv01


def dv01_table(termsheet: TermSheet, settlement: date, curve: YieldCurve) -> dict[str, float]:
    analytic = analytic_dv01(termsheet, settlement, curve)
    numerical = numerical_dv01(termsheet, settlement, curve)
    denominator = max(abs(analytic), 1e-9)
    return {
        "analytic": analytic,
        "numerical": numerical,
        "relative_error": abs(analytic - numerical) / denominator,
    }
