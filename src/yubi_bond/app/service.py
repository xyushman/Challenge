"""Pricing use cases.

The service owns nothing numeric: it composes domain functions, aggregates a
book, and shapes results for adapters. Everything it returns is a frozen
dataclass so an HTTP handler cannot accidentally mutate a cached result.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date

from ..domain.curve import CurvePoint, YieldCurve, build_curve
from ..domain.elasticity import SpreadDemandCurve
from ..domain.pricing import PricingResult, dirty_price_from_yield, price_bond
from ..domain.risk import parallel_shift
from ..domain.termsheet import TermSheet


@dataclass(frozen=True, slots=True)
class BookRow:
    name: str
    issuer: str
    rating: str
    face: float
    market_value: float
    result: PricingResult

    def to_dict(self) -> dict[str, object]:
        payload = self.result.to_dict()
        payload.update(
            {
                "name": self.name,
                "issuer": self.issuer,
                "rating": self.rating,
                "face": round(self.face, 2),
                "market_value": round(self.market_value, 2),
            }
        )
        payload.pop("cashflows", None)
        return payload


@dataclass(frozen=True, slots=True)
class BookResult:
    as_of: date
    rows: tuple[BookRow, ...]
    market_value: float
    total_face: float
    weighted_ytm: float
    weighted_mod_duration: float
    total_dv01: float
    weighted_clean: float
    curve_label: str

    def to_dict(self) -> dict[str, object]:
        return {
            "as_of": self.as_of.isoformat(),
            "curve": self.curve_label,
            "count": len(self.rows),
            "market_value": round(self.market_value, 2),
            "total_face": round(self.total_face, 2),
            "weighted_ytm": round(self.weighted_ytm, 8),
            "weighted_mod_duration": round(self.weighted_mod_duration, 6),
            "total_dv01": round(self.total_dv01, 6),
            "weighted_clean": round(self.weighted_clean, 6),
            "rows": [row.to_dict() for row in self.rows],
        }


class PricingService:
    """Stateless pricing façade."""

    def price(
        self,
        termsheet: TermSheet,
        settlement: date,
        *,
        curve: YieldCurve | None = None,
        yield_rate: float | None = None,
        clean_price: float | None = None,
        spread: float = 0.0,
    ) -> PricingResult:
        return price_bond(
            termsheet,
            settlement,
            curve=curve,
            yield_rate=yield_rate,
            clean_price=clean_price,
            spread=spread,
        )

    def price_book(
        self,
        termsheets: Sequence[TermSheet],
        settlement: date,
        curve: YieldCurve,
    ) -> BookResult:
        rows: list[BookRow] = []
        for termsheet in termsheets:
            result = price_bond(termsheet, settlement, curve=curve)
            market_value = result.dirty_price / 100.0 * float(termsheet.face)
            rows.append(
                BookRow(
                    name=termsheet.name or termsheet.isin,
                    issuer=termsheet.issuer,
                    rating=termsheet.rating,
                    face=float(termsheet.face),
                    market_value=market_value,
                    result=result,
                )
            )

        total_mv = sum(row.market_value for row in rows)
        total_face = sum(row.face for row in rows)
        weight = (lambda row: row.market_value / total_mv) if total_mv else (lambda row: 0.0)
        return BookResult(
            as_of=settlement,
            rows=tuple(rows),
            market_value=total_mv,
            total_face=total_face,
            weighted_ytm=sum(weight(r) * r.result.yield_to_maturity for r in rows),
            weighted_mod_duration=sum(weight(r) * r.result.mod_duration for r in rows),
            total_dv01=sum(r.result.dv01 / 100.0 * r.face for r in rows),
            weighted_clean=sum(weight(r) * r.result.clean_price for r in rows),
            curve_label=curve.label,
        )

    def scenarios(
        self,
        termsheets: Sequence[TermSheet],
        settlement: date,
        curve: YieldCurve,
        shocks_bp: Iterable[float],
    ) -> dict[str, object]:
        """Reprice the book under a grid of parallel curve shocks."""
        base = self.price_book(termsheets, settlement, curve)
        columns: list[dict[str, object]] = []
        for shock in shocks_bp:
            shifted = parallel_shift(curve, shock)
            book = self.price_book(termsheets, settlement, shifted)
            columns.append(
                {
                    "shock_bp": shock,
                    "market_value": round(book.market_value, 2),
                    "delta": round(book.market_value - base.market_value, 2),
                    "delta_pct": round(
                        (book.market_value - base.market_value) / base.market_value * 100.0, 4
                    )
                    if base.market_value
                    else 0.0,
                    "weighted_ytm": round(book.weighted_ytm, 8),
                }
            )
        return {
            "as_of": settlement.isoformat(),
            "base_market_value": round(base.market_value, 2),
            "columns": columns,
            "rows": [row.to_dict() for row in base.rows],
        }

    def sensitivity(
        self,
        termsheet: TermSheet,
        settlement: date,
        *,
        curve: YieldCurve | None = None,
        yield_rate: float | None = None,
        points: int = 25,
        span: float = 0.03,
    ) -> list[dict[str, float]]:
        """Clean-price sensitivity around the current yield, for the console chart."""
        priced = self.price(termsheet, settlement, curve=curve, yield_rate=yield_rate)
        centre = priced.yield_to_maturity
        low = max(centre - span, -0.5)
        high = centre + span
        step = (high - low) / (points - 1)
        series: list[dict[str, float]] = []
        for index in range(points):
            y = low + index * step
            result = price_bond(termsheet, settlement, yield_rate=y)
            series.append({"yield": round(y, 8), "clean": round(result.clean_price, 6)})
        return series

    def invariants(
        self,
        termsheet: TermSheet,
        settlement: date,
        result: PricingResult,
    ) -> dict[str, float]:
        """Self-checks for a priced result: clean+accrued, YTM round-trip, DV01 parity."""
        clean_accrued_gap = abs(result.dirty_price - (result.clean_price + result.accrued))
        repriced_dirty = dirty_price_from_yield(termsheet, settlement, result.yield_to_maturity)
        roundtrip_dirty_gap = abs(repriced_dirty - result.dirty_price)
        bump = 1e-4
        up = dirty_price_from_yield(termsheet, settlement, result.yield_to_maturity + bump)
        down = dirty_price_from_yield(termsheet, settlement, result.yield_to_maturity - bump)
        numerical_dv01 = (down - up) / 2.0
        dv01_rel_err = abs(result.dv01 - numerical_dv01) / max(abs(result.dv01), 1e-9)
        return {
            "clean_accrued_gap": clean_accrued_gap,
            "roundtrip_dirty_gap": roundtrip_dirty_gap,
            "dv01_relative_error": dv01_rel_err,
        }

    def simulate_issuance(
        self,
        termsheet: TermSheet,
        settlement: date,
        curve: YieldCurve,
        *,
        target_size: float,
        reference_spread_bp: float,
        reference_demand: float,
        elasticity: float,
        model: str = "constant",
        spreads_bp: Iterable[float] | None = None,
    ) -> dict[str, object]:
        """Link deterministic bond pricing with primary-issuance spread demand."""
        book_curve = SpreadDemandCurve(
            reference_spread_bp=reference_spread_bp,
            reference_demand=reference_demand,
            elasticity=elasticity,
            model=model,
        )
        clearing_spread = book_curve.clearing_spread_bp(target_size)
        clearing_priced = price_bond(
            termsheet, settlement, curve=curve, spread=clearing_spread / 10_000.0
        )
        grid = (
            list(spreads_bp)
            if spreads_bp is not None
            else [25.0, 50.0, 75.0, 100.0, 125.0, 150.0, 200.0]
        )
        ladder: list[dict[str, float]] = []
        for s_bp in grid:
            priced = price_bond(termsheet, settlement, curve=curve, spread=s_bp / 10_000.0)
            demand = book_curve.demand_at(s_bp)
            allocated = min(demand, target_size)
            ladder.append(
                {
                    "spread_bp": round(s_bp, 2),
                    "clean_price": round(priced.clean_price, 4),
                    "dirty_price": round(priced.dirty_price, 4),
                    "yield": round(priced.yield_to_maturity, 8),
                    "demand": round(demand, 2),
                    "subscription_x": round(demand / target_size, 3),
                    "proceeds": round(priced.dirty_price / 100.0 * allocated, 2),
                    "dv01": round(priced.dv01, 6),
                }
            )
        return {
            "target_size": round(target_size, 2),
            "clearing_spread_bp": round(clearing_spread, 3),
            "clearing_clean_price": round(clearing_priced.clean_price, 4),
            "clearing_dirty_price": round(clearing_priced.dirty_price, 4),
            "clearing_yield": round(clearing_priced.yield_to_maturity, 8),
            "clearing_proceeds": round(clearing_priced.dirty_price / 100.0 * target_size, 2),
            "ladder": ladder,
        }


def curve_from_payload(
    points: Sequence[dict[str, float]],
    kind: str,
    label: str,
    *,
    interp: str = "linear_zero",
    par_frequency: int = 1,
) -> YieldCurve:
    return build_curve(
        [CurvePoint(float(p["tenor"]), float(p["rate"])) for p in points],
        kind=kind,
        label=label,
        interp=interp,
        par_frequency=par_frequency,
    )


service = PricingService()
