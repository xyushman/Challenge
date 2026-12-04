"""Yield-curve construction and discounting.

Two input modes are supported:

* ``zero`` — pillar zero rates are used directly.
* ``par``  — par yields are bootstrapped sequentially into a zero curve at a
  configurable ``par_frequency`` (default 1/yr; pass 2 for semi-annual G-Secs).

Two interpolation modes are supported (with flat zero-rate extrapolation beyond
the end pillars):

* ``linear_zero`` — linear interpolation on continuously compounded zero rates.
* ``log_df``      — linear interpolation on ``-ln DF(t) = z(t) * t``, yielding
  piecewise-constant instantaneous forward rates between pillars.

Discount factors are ``exp(-z * t)`` with ``t`` in ACT/365F years.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal

from .errors import CurveError

CurveInterp = Literal["linear_zero", "log_df"]
_VALID_INTERP = {"linear_zero", "log_df"}
_VALID_PAR_FREQS = {1, 2, 4, 12}


def _validate_interp(interp: str) -> CurveInterp:
    normalised = interp.strip().lower()
    if normalised not in _VALID_INTERP:
        raise CurveError(
            f"unsupported curve interpolation {interp!r}; expected 'linear_zero' or 'log_df'"
        )
    return normalised  # type: ignore[return-value]


def _interpolate_segment(
    t0: float, z0: float, t1: float, z1: float, tenor: float, interp: str
) -> float:
    span = t1 - t0
    if span == 0:
        return z0
    weight = (tenor - t0) / span
    if interp == "log_df" and tenor > 0:
        return ((1.0 - weight) * (z0 * t0) + weight * (z1 * t1)) / tenor
    return z0 + weight * (z1 - z0)


@dataclass(frozen=True, slots=True)
class CurvePoint:
    tenor: float
    rate: float


@dataclass(frozen=True, slots=True)
class YieldCurve:
    """An immutable zero curve."""

    pillars: tuple[CurvePoint, ...]
    label: str = "curve"
    interp: str = "linear_zero"

    def __post_init__(self) -> None:
        _validate_interp(self.interp)
        if len(self.pillars) < 2:
            raise CurveError("a curve requires at least two pillars")
        tenors = [p.tenor for p in self.pillars]
        if tenors[0] < 0:
            raise CurveError("tenors must be non-negative")
        if any(b <= a for a, b in zip(tenors, tenors[1:], strict=False)):
            raise CurveError("pillars must be strictly increasing in tenor")

    # -- evaluation --------------------------------------------------------
    def zero_rate(self, tenor: float) -> float:
        if tenor <= 0 or tenor <= self.pillars[0].tenor:
            # Flat before the first pillar: extrapolating the first segment
            # backwards can produce negative short rates on a steep curve.
            return self.pillars[0].rate
        if tenor >= self.pillars[-1].tenor:
            return self.pillars[-1].rate
        for left, right in zip(self.pillars, self.pillars[1:], strict=False):
            if left.tenor <= tenor <= right.tenor:
                return _interpolate_segment(
                    left.tenor, left.rate, right.tenor, right.rate, tenor, self.interp
                )
        raise CurveError("tenor could not be located on the curve")  # pragma: no cover

    def discount(self, tenor: float) -> float:
        return math.exp(-self.zero_rate(tenor) * max(tenor, 0.0))

    def forward_rate(self, start: float, end: float) -> float:
        if end <= start:
            raise CurveError("forward_rate requires end > start")
        return (self.zero_rate(end) * end - self.zero_rate(start) * start) / (end - start)

    def forward_curve(self, tenors: Sequence[float] | None = None) -> list[dict[str, float]]:
        """Implied period forward rates across pillar or supplied tenors."""
        grid = list(tenors) if tenors is not None else [p.tenor for p in self.pillars]
        if not grid:
            return []
        points: list[dict[str, float]] = []
        prev_t = 0.0
        for tenor in sorted({t for t in grid if t > 0}):
            fwd = self.zero_rate(tenor) if prev_t == 0.0 else self.forward_rate(prev_t, tenor)
            points.append(
                {
                    "start": round(prev_t, 6),
                    "end": round(tenor, 6),
                    "zero_rate": round(self.zero_rate(tenor), 8),
                    "forward_rate": round(fwd, 8),
                }
            )
            prev_t = tenor
        return points


def _interp_pairs(
    pairs: list[tuple[float, float]], tenor: float, interp: str = "linear_zero"
) -> float:
    if tenor <= pairs[0][0]:
        return pairs[0][1]
    if tenor >= pairs[-1][0]:
        return pairs[-1][1]
    for (t0, z0), (t1, z1) in zip(pairs, pairs[1:], strict=False):
        if t0 <= tenor <= t1:
            return _interpolate_segment(t0, z0, t1, z1, tenor, interp)
    return pairs[-1][1]  # pragma: no cover


def build_curve(
    points: list[CurvePoint],
    kind: str = "zero",
    label: str = "curve",
    *,
    interp: str = "linear_zero",
    par_frequency: int = 1,
) -> YieldCurve:
    """Build a zero curve from either zero rates or par yields."""
    if not points:
        raise CurveError("curve requires at least one pillar")
    normalised_interp = _validate_interp(interp)
    if par_frequency not in _VALID_PAR_FREQS:
        raise CurveError(f"par_frequency must be one of {sorted(_VALID_PAR_FREQS)}")
    ordered = sorted(points, key=lambda p: p.tenor)
    normalised = kind.strip().lower()
    if normalised == "zero":
        return YieldCurve(tuple(ordered), label, normalised_interp)
    if normalised != "par":
        raise CurveError(f"unsupported curve kind {kind!r}; expected 'zero' or 'par'")

    # -- par bootstrap -----------------------------------------------------
    dt = 1.0 / par_frequency
    built: list[tuple[float, float]] = [(0.0, 0.0)]
    for point in ordered:
        tenor = point.tenor
        par = point.rate
        if tenor <= 0:
            raise CurveError("par pillars must have positive tenor")
        pv_coupons = 0.0
        k = 1
        while True:
            t = k * dt
            if t >= tenor - 1e-9:
                break
            z = _interp_pairs(built, t, normalised_interp)
            pv_coupons += (par * dt) * math.exp(-z * t)
            k += 1
        final_accrual = min(tenor, dt)
        df = (1.0 - pv_coupons) / (1.0 + par * final_accrual)
        if not math.isfinite(df) or df <= 0:
            raise CurveError(f"par bootstrap produced a non-positive discount factor at {tenor}")
        zero = -math.log(df) / tenor
        built.append((tenor, zero))

    pillars = tuple(CurvePoint(t, z) for t, z in built[1:])
    return YieldCurve(pillars, label, normalised_interp)


def flat_curve(rate: float, label: str = "flat", interp: str = "linear_zero") -> YieldCurve:
    return YieldCurve((CurvePoint(0.0, rate), CurvePoint(30.0, rate)), label, interp)
