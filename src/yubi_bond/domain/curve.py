"""Yield-curve construction and discounting.

Two input modes are supported:

* ``zero`` — pillar zero rates are used directly.
* ``par``  — par yields are bootstrapped sequentially into a zero curve.

Interpolation is linear on zero rates with flat forward extrapolation beyond the
final pillar. Discount factors are ``exp(-z * t)`` with ``t`` in ACT/365F years.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from .errors import CurveError


@dataclass(frozen=True, slots=True)
class CurvePoint:
    tenor: float
    rate: float


@dataclass(frozen=True, slots=True)
class YieldCurve:
    """An immutable zero curve."""

    pillars: tuple[CurvePoint, ...]
    label: str = "curve"

    def __post_init__(self) -> None:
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
                return self._lerp(left, right, tenor)
        raise CurveError("tenor could not be located on the curve")  # pragma: no cover

    @staticmethod
    def _lerp(left: CurvePoint, right: CurvePoint, tenor: float) -> float:
        span = right.tenor - left.tenor
        if span == 0:
            return left.rate
        weight = (tenor - left.tenor) / span
        return left.rate + weight * (right.rate - left.rate)

    def discount(self, tenor: float) -> float:
        return math.exp(-self.zero_rate(tenor) * max(tenor, 0.0))

    def forward_rate(self, start: float, end: float) -> float:
        if end <= start:
            raise CurveError("forward_rate requires end > start")
        return (self.zero_rate(end) * end - self.zero_rate(start) * start) / (end - start)


def _interp_pairs(pairs: list[tuple[float, float]], tenor: float) -> float:
    if tenor <= pairs[0][0]:
        return pairs[0][1]
    if tenor >= pairs[-1][0]:
        return pairs[-1][1]
    for (t0, z0), (t1, z1) in zip(pairs, pairs[1:], strict=False):
        if t0 <= tenor <= t1:
            if t1 == t0:
                return z0
            w = (tenor - t0) / (t1 - t0)
            return z0 + w * (z1 - z0)
    return pairs[-1][1]  # pragma: no cover


def build_curve(points: list[CurvePoint], kind: str = "zero", label: str = "curve") -> YieldCurve:
    """Build a zero curve from either zero rates or par yields."""
    if not points:
        raise CurveError("curve requires at least one pillar")
    ordered = sorted(points, key=lambda p: p.tenor)
    normalised = kind.strip().lower()
    if normalised == "zero":
        return YieldCurve(tuple(ordered), label)
    if normalised != "par":
        raise CurveError(f"unsupported curve kind {kind!r}; expected 'zero' or 'par'")

    # -- par bootstrap (annual coupon assumption, documented in README) -----
    built: list[tuple[float, float]] = [(0.0, 0.0)]
    for point in ordered:
        tenor = point.tenor
        par = point.rate
        if tenor <= 0:
            raise CurveError("par pillars must have positive tenor")
        coupon_times = [float(k) for k in range(1, int(math.ceil(tenor)))]
        pv_coupons = 0.0
        for t in coupon_times:
            if t >= tenor:
                break
            z = _interp_pairs(built, t)
            pv_coupons += par * math.exp(-z * t)
        df = (1.0 - pv_coupons) / (1.0 + par)
        if not math.isfinite(df) or df <= 0:
            raise CurveError(f"par bootstrap produced a non-positive discount factor at {tenor}")
        zero = -math.log(df) / tenor
        built.append((tenor, zero))

    pillars = tuple(CurvePoint(t, z) for t, z in built[1:])
    return YieldCurve(pillars, label)


def flat_curve(rate: float, label: str = "flat") -> YieldCurve:
    return YieldCurve((CurvePoint(0.0, rate), CurvePoint(30.0, rate)), label)
