"""Price-elasticity overlay: both demand models, revenue, and clearing spreads."""

from __future__ import annotations

import pytest

from yubi_bond.domain.elasticity import DemandCurve, SpreadDemandCurve, price_impact
from yubi_bond.domain.errors import ValidationError


def _curve(**overrides: object) -> DemandCurve:
    payload: dict[str, object] = {
        "reference_price": 100.0,
        "reference_quantity": 1_000.0,
        "elasticity": 2.0,
        "model": "constant",
    }
    payload.update(overrides)
    return DemandCurve(**payload)  # type: ignore[arg-type]


def test_demand_curve_validates_its_anchor() -> None:
    with pytest.raises(ValidationError, match="reference_price"):
        _curve(reference_price=0.0)
    with pytest.raises(ValidationError, match="reference_quantity"):
        _curve(reference_quantity=-1.0)
    with pytest.raises(ValidationError, match="elasticity"):
        _curve(elasticity=0.0)
    with pytest.raises(ValidationError, match="model"):
        _curve(model="quadratic")


def test_constant_elasticity_quantity_matches_the_power_law() -> None:
    curve = _curve()
    assert curve.quantity_at(50.0) == pytest.approx(4_000.0)
    assert curve.quantity_at(200.0) == pytest.approx(250.0)
    assert curve.quantity_at(0.0) == 0.0


def test_linear_quantity_is_floored_at_zero() -> None:
    curve = _curve(model="linear")
    assert curve.quantity_at(100.0) == pytest.approx(1_000.0)
    assert curve.quantity_at(200.0) == 0.0


def test_revenue_and_point_are_consistent() -> None:
    curve = _curve()
    point = curve.point_at(50.0)
    assert point.price == 50.0
    assert point.quantity == curve.quantity_at(50.0)
    assert point.revenue == curve.revenue_at(50.0)
    assert point.revenue == pytest.approx(200_000.0)


def test_linear_revenue_has_the_closed_form_optimum() -> None:
    curve = _curve(model="linear")
    # slope = e * Q0 / P0 = 20, intercept = 3000, optimum = 3000 / 40.
    assert curve.revenue_maximising_price() == pytest.approx(75.0)


def test_constant_elasticity_optimum_is_an_edge() -> None:
    assert _curve(elasticity=2.0).revenue_maximising_price() == pytest.approx(50.0)
    assert _curve(elasticity=0.5).revenue_maximising_price() == pytest.approx(150.0)
    assert _curve(elasticity=1.0).revenue_maximising_price() == pytest.approx(100.0)


def test_curve_defaults_and_custom_window() -> None:
    curve = _curve()
    default = curve.curve()
    assert len(default) == 40
    assert default[0].price == pytest.approx(50.0)
    assert default[-1].price == pytest.approx(150.0)

    custom = curve.curve(low=90.0, high=110.0, points=3)
    assert [point.price for point in custom] == pytest.approx([90.0, 100.0, 110.0])
    assert curve.curve(low=-5.0, high=105.0, points=2)[0].price == pytest.approx(1e-6)


def test_curve_rejects_an_inverted_window() -> None:
    with pytest.raises(ValidationError, match="high must exceed low"):
        _curve().curve(low=100.0, high=100.0)


def test_implied_yield_move_is_measured_from_the_reference_price() -> None:
    assert _curve().implied_yield_move_bp(110.0) == pytest.approx(10.0)
    assert _curve().implied_yield_move_bp(90.0) == pytest.approx(-10.0)


def _spread_curve(**overrides: object) -> SpreadDemandCurve:
    payload: dict[str, object] = {
        "reference_spread_bp": 100.0,
        "reference_demand": 1_000.0,
        "elasticity": 2.0,
        "model": "constant",
    }
    payload.update(overrides)
    return SpreadDemandCurve(**payload)  # type: ignore[arg-type]


def test_spread_curve_validates_its_anchor() -> None:
    with pytest.raises(ValidationError, match="reference_spread_bp"):
        _spread_curve(reference_spread_bp=0.0)
    with pytest.raises(ValidationError, match="reference_demand"):
        _spread_curve(reference_demand=0.0)
    with pytest.raises(ValidationError, match="elasticity"):
        _spread_curve(elasticity=-1.0)
    with pytest.raises(ValidationError, match="model"):
        _spread_curve(model="cubic")


def test_spread_demand_for_both_models() -> None:
    constant = _spread_curve()
    assert constant.demand_at(0.0) == 0.0
    assert constant.demand_at(100.0) == pytest.approx(1_000.0)
    assert constant.demand_at(200.0) == pytest.approx(4_000.0)

    linear = _spread_curve(model="linear")
    assert linear.demand_at(50.0) == 0.0
    assert linear.demand_at(150.0) == pytest.approx(2_000.0)


def test_clearing_spread_for_both_models() -> None:
    constant = _spread_curve()
    assert constant.clearing_spread_bp(1_000.0) == pytest.approx(100.0)
    assert constant.clearing_spread_bp(4_000.0) == pytest.approx(200.0)

    linear = _spread_curve(model="linear")
    assert linear.clearing_spread_bp(1_000.0) == pytest.approx(100.0)
    assert linear.clearing_spread_bp(2_000.0) == pytest.approx(150.0)
    assert linear.clearing_spread_bp(10_000.0) == pytest.approx(100.0 * 5.5)


def test_clearing_spread_rejects_a_non_positive_size() -> None:
    with pytest.raises(ValidationError, match="target_size must be positive"):
        _spread_curve().clearing_spread_bp(0.0)


def test_price_impact_reports_marginal_revenue_and_slope() -> None:
    impact = price_impact(_curve(), current_price=100.0, quantity=1_000.0)
    assert set(impact) == {
        "marginal_revenue",
        "demand_slope",
        "arc_elasticity",
        "optimal_price",
        "log_slope",
    }
    assert impact["demand_slope"] < 0.0
    assert impact["arc_elasticity"] > 0.0
    assert impact["optimal_price"] == pytest.approx(50.0)
