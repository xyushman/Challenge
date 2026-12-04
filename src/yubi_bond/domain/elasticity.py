"""Price elasticity of demand overlay.

This module is deliberately isolated from the pricing core. Elasticity is a
*market* question — how quantity responds to price — not a term-sheet
convention, so it consumes a price and returns demand/revenue estimates. The
deterministic pricer never imports it in the other direction.

Two models are provided:

* ``constant_elasticity`` — ``Q = Q0 * (P / P0) ** -e``, the log-linear demand
  curve. With ``e > 1`` revenue falls monotonically as price rises.
* ``linear_demand`` — ``Q = a - b * P``, which has an interior revenue maximum
  at ``P* = a / (2b)``.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from .errors import ValidationError


@dataclass(frozen=True, slots=True)
class DemandPoint:
    price: float
    quantity: float
    revenue: float


@dataclass(frozen=True, slots=True)
class DemandCurve:
    """A demand curve anchored at a reference (price, quantity)."""

    reference_price: float
    reference_quantity: float
    elasticity: float
    model: str = "constant"

    def __post_init__(self) -> None:
        if self.reference_price <= 0:
            raise ValidationError("reference_price must be positive")
        if self.reference_quantity <= 0:
            raise ValidationError("reference_quantity must be positive")
        if self.elasticity <= 0:
            raise ValidationError("elasticity must be positive")
        if self.model not in {"constant", "linear"}:
            raise ValidationError("model must be 'constant' or 'linear'")

    # -- constant elasticity ----------------------------------------------
    def quantity_at(self, price: float) -> float:
        if price <= 0:
            return 0.0
        if self.model == "constant":
            return float(
                self.reference_quantity * (price / self.reference_price) ** (-self.elasticity)
            )
        # linear: slope chosen so the reference point has the stated elasticity
        slope = self.elasticity * self.reference_quantity / self.reference_price
        intercept = self.reference_quantity + slope * self.reference_price
        return max(0.0, intercept - slope * price)

    def revenue_at(self, price: float) -> float:
        return price * self.quantity_at(price)

    def point_at(self, price: float) -> DemandPoint:
        quantity = self.quantity_at(price)
        return DemandPoint(price=price, quantity=quantity, revenue=price * quantity)

    def revenue_maximising_price(self) -> float:
        """Price that maximises revenue on the displayed search window.

        Linear demand has a closed-form interior optimum. Constant-elasticity
        demand is monotone in price — revenue falls for ``e > 1`` and rises for
        ``e < 1`` — so the best quote inside the evaluated window is an edge.
        Returning that edge is honest about the domain; ``e == 1`` leaves
        revenue unchanged, so the reference price is returned.
        """
        if self.model == "linear":
            slope = self.elasticity * self.reference_quantity / self.reference_price
            intercept = self.reference_quantity + slope * self.reference_price
            return intercept / (2.0 * slope)
        low = max(self.reference_price * 0.5, 1e-6)
        high = self.reference_price * 1.5
        if self.elasticity == 1.0:
            return self.reference_price
        return max((low, high), key=self.revenue_at)

    def curve(
        self, *, low: float | None = None, high: float | None = None, points: int = 40
    ) -> list[DemandPoint]:
        low = low if low is not None else self.reference_price * 0.5
        high = high if high is not None else self.reference_price * 1.5
        low = max(low, 1e-6)
        if high <= low:
            raise ValidationError("high must exceed low")
        step = (high - low) / (points - 1)
        return [self.point_at(low + i * step) for i in range(points)]

    def implied_yield_move_bp(self, new_price: float) -> float:
        """Approximate yield impact of a price move, using modified duration 1."""
        if self.reference_price <= 0:
            return 0.0
        return (new_price / self.reference_price - 1.0) * 100.0


@dataclass(frozen=True, slots=True)
class SpreadDemandCurve:
    """Institutional book-building demand curve as a function of spread pickup (bps).

    In primary corporate bond issuance, wider spread over the sovereign curve
    increases investor order-book demand (``dQ / dSpread > 0``). Keeping this
    separate lets the application layer pair it with ``price_bond`` to solve
    the minimum clearing spread for a target issuance size without touching the
    deterministic pricing core.
    """

    reference_spread_bp: float
    reference_demand: float
    elasticity: float
    model: str = "constant"

    def __post_init__(self) -> None:
        if self.reference_spread_bp <= 0:
            raise ValidationError("reference_spread_bp must be positive")
        if self.reference_demand <= 0:
            raise ValidationError("reference_demand must be positive")
        if self.elasticity <= 0:
            raise ValidationError("elasticity must be positive")
        if self.model not in {"constant", "linear"}:
            raise ValidationError("model must be 'constant' or 'linear'")

    def demand_at(self, spread_bp: float) -> float:
        if spread_bp <= 0:
            return 0.0
        ratio = spread_bp / self.reference_spread_bp
        if self.model == "constant":
            return float(self.reference_demand * (ratio**self.elasticity))
        return max(
            0.0,
            self.reference_demand * (1.0 + self.elasticity * (ratio - 1.0)),
        )

    def clearing_spread_bp(self, target_size: float) -> float:
        """Minimum credit spread (bps) at which order-book demand covers ``target_size``."""
        if target_size <= 0:
            raise ValidationError("target_size must be positive")
        if self.model == "constant":
            return float(
                self.reference_spread_bp
                * (target_size / self.reference_demand) ** (1.0 / self.elasticity)
            )
        rel = (target_size / self.reference_demand - 1.0) / self.elasticity + 1.0
        return max(1e-6, float(self.reference_spread_bp * rel))


def price_impact(
    demand: DemandCurve,
    *,
    current_price: float,
    quantity: float,
) -> dict[str, float]:
    """Marginal revenue and demand response at the current quote."""
    epsilon = max(current_price * 1e-4, 1e-9)
    price_up = current_price + epsilon
    price_down = current_price - epsilon
    q_up = demand.quantity_at(price_up)
    q_down = demand.quantity_at(price_down)
    dq_dp = (q_up - q_down) / (2 * epsilon)
    marginal_revenue = quantity + current_price * dq_dp
    return {
        "marginal_revenue": marginal_revenue,
        "demand_slope": dq_dp,
        "arc_elasticity": abs(dq_dp) * current_price / max(quantity, 1e-9),
        "optimal_price": demand.revenue_maximising_price(),
        "log_slope": math.log(max(q_up, 1e-12)) - math.log(max(q_down, 1e-12)),
    }
