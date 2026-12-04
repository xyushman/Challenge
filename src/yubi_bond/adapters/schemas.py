"""Request/response schemas for the HTTP adapter.

Pydantic lives here, at the edge, not in the domain — so the core stays free of
serialisation concerns and can be exercised without a web server.
"""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from ..domain.termsheet import TermSheet


class CurvePointSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tenor: float = Field(gt=0, le=60, description="Years to the pillar")
    rate: float = Field(ge=-0.5, le=1.0, description="Annualised rate, decimal (0.07 = 7%)")


class CurveSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    points: list[CurvePointSchema] = Field(min_length=2)
    kind: Literal["zero", "par"] = "zero"
    label: str = "Custom Curve"
    interp: Literal["linear_zero", "log_df"] = "linear_zero"
    par_frequency: Literal[1, 2, 4, 12] = 1


class PriceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bond: TermSheet
    settlement: date | None = None
    trade_date: date | None = None
    curve: CurveSchema | None = None
    yield_rate: float | None = Field(default=None, ge=-0.99, le=5.0)
    clean_price: float | None = Field(default=None, gt=0, le=1000)
    spread: float = Field(default=0.0, ge=-0.5, le=0.5)
    include_sensitivity: bool = True


class BatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bonds: list[TermSheet] = Field(min_length=1, max_length=5000)
    settlement: date | None = None
    trade_date: date | None = None
    curve: CurveSchema | None = None


class ScenarioRequest(BatchRequest):
    shocks_bp: list[float] = Field(
        default=[-100.0, -50.0, -25.0, 0.0, 25.0, 50.0, 100.0],
        min_length=1,
        max_length=21,
    )


class DemandRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reference_price: float = Field(gt=0)
    reference_quantity: float = Field(gt=0)
    elasticity: float = Field(gt=0, le=20)
    model: Literal["constant", "linear"] = "constant"
    price: float | None = Field(default=None, gt=0)


class IssuanceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bond: TermSheet
    settlement: date | None = None
    trade_date: date | None = None
    curve: CurveSchema | None = None
    target_size: float = Field(default=1000.0, gt=0)
    reference_spread_bp: float = Field(default=75.0, gt=0, le=2000)
    reference_demand: float = Field(default=1250.0, gt=0)
    elasticity: float = Field(default=1.4, gt=0, le=20)
    model: Literal["constant", "linear"] = "constant"
    spreads_bp: list[float] | None = Field(default=None, min_length=2, max_length=25)


class SettlementRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    trade_date: date
    calendar: str = "IN"
    settlement_lag: int = Field(default=1, ge=0, le=10)
    business_day_convention: str = "modified_following"
