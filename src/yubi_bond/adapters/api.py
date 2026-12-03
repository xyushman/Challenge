"""FastAPI adapter and the pricing console."""

from __future__ import annotations

import time
from datetime import date
from functools import lru_cache
from pathlib import Path
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .. import __version__
from ..app.service import curve_from_payload, service
from ..config import default_curve, settings
from ..domain.calendar import available_calendars
from ..domain.curve import YieldCurve
from ..domain.daycount import SUPPORTED_CONVENTIONS
from ..domain.elasticity import DemandCurve, price_impact
from ..domain.errors import YubiBondError
from ..domain.termsheet import TermSheet
from ..domain.types import BusinessDayConvention, Frequency
from .io_csv import load_bonds, load_curve
from .schemas import (
    BatchRequest,
    DemandRequest,
    PriceRequest,
    ScenarioRequest,
)

WEB_DIR = Path(__file__).resolve().parent.parent / "web"
_STARTED_AT = time.time()
_COUNTER = {"priced": 0}

app = FastAPI(
    title="Yubi Bond Engine",
    version=__version__,
    description="Deterministic, high-throughput fixed-income pricing.",
    docs_url="/api/docs",
    redoc_url=None,
    openapi_url="/api/openapi.json",
)

if WEB_DIR.exists():
    app.mount("/static", StaticFiles(directory=WEB_DIR), name="static")


# ---------------------------------------------------------------------------
# Error contract
# ---------------------------------------------------------------------------
@app.exception_handler(YubiBondError)
async def _domain_error(_: Request, exc: YubiBondError) -> JSONResponse:
    return JSONResponse(status_code=422, content={"error": exc.to_dict()})


@app.exception_handler(RequestValidationError)
async def _validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(
        status_code=422,
        content={
            "error": {
                "code": "REQUEST_VALIDATION",
                "message": "request payload failed validation",
                "detail": exc.errors(),
            }
        },
    )


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _resolve_curve(payload: Any) -> YieldCurve:
    if payload is None:
        return default_curve()
    return curve_from_payload([p.model_dump() for p in payload.points], payload.kind, payload.label)


def _settlement(explicit: date | None, termsheet: TermSheet) -> date:
    return explicit or termsheet.settlement_date()


@lru_cache(maxsize=4)
def _sample_book() -> tuple[list[TermSheet], YieldCurve]:
    assert settings.sample_dir is not None
    bonds = load_bonds(settings.sample_dir / "bonds.csv")
    curve = load_curve(settings.sample_dir / "curve.csv", kind="zero", label="INR Benchmark")
    return bonds, curve


# ---------------------------------------------------------------------------
# Meta
# ---------------------------------------------------------------------------
@app.get("/api/health")
def health() -> dict[str, object]:
    return {
        "status": "ok",
        "version": __version__,
        "uptime_s": round(time.time() - _STARTED_AT, 1),
        "priced": _COUNTER["priced"],
    }


@app.get("/api/meta")
def meta() -> dict[str, object]:
    curve = default_curve()
    return {
        "version": __version__,
        "today": date.today().isoformat(),
        "day_counts": list(SUPPORTED_CONVENTIONS),
        "calendars": list(available_calendars()),
        "business_day_conventions": [c.value for c in BusinessDayConvention],
        "frequencies": [{"value": int(f), "label": f"{int(f)}x / yr"} for f in Frequency],
        "curve": {
            "label": curve.label,
            "points": [{"tenor": p.tenor, "rate": p.rate} for p in curve.pillars],
        },
    }


# ---------------------------------------------------------------------------
# Pricing
# ---------------------------------------------------------------------------
@app.post("/api/price")
def price(request: PriceRequest) -> dict[str, object]:
    # A quote takes precedence over the curve for the valuation itself, but the
    # benchmark curve is still the default when the caller supplies neither.
    use_curve = request.yield_rate is None and request.clean_price is None
    curve = _resolve_curve(request.curve) if use_curve else None
    settlement = _settlement(request.settlement, request.bond)
    result = service.price(
        request.bond,
        settlement,
        curve=curve,
        yield_rate=request.yield_rate,
        clean_price=request.clean_price,
        spread=request.spread,
    )
    _COUNTER["priced"] += 1
    payload = result.to_dict()
    payload["instrument"] = request.bond.model_dump(mode="json")
    if request.include_sensitivity:
        payload["sensitivity"] = service.sensitivity(
            request.bond,
            settlement,
            curve=curve,
            yield_rate=result.yield_to_maturity,
        )
    return payload


@app.post("/api/batch")
def batch(request: BatchRequest) -> dict[str, object]:
    curve = _resolve_curve(request.curve)
    settlement = request.settlement or date.today()
    book = service.price_book(request.bonds, settlement, curve)
    _COUNTER["priced"] += len(request.bonds)
    return book.to_dict()


@app.post("/api/scenarios")
def scenarios(request: ScenarioRequest) -> dict[str, object]:
    curve = _resolve_curve(request.curve)
    settlement = request.settlement or date.today()
    return service.scenarios(request.bonds, settlement, curve, request.shocks_bp)


@app.post("/api/demand")
def demand(request: DemandRequest) -> dict[str, object]:
    curve = DemandCurve(
        reference_price=request.reference_price,
        reference_quantity=request.reference_quantity,
        elasticity=request.elasticity,
        model=request.model,
    )
    price = request.price or request.reference_price
    return {
        "model": request.model,
        "current": {
            "price": price,
            "quantity": curve.quantity_at(price),
            "revenue": curve.revenue_at(price),
        },
        "optimal_price": curve.revenue_maximising_price(),
        "impact": price_impact(curve, current_price=price, quantity=curve.quantity_at(price)),
        "curve": [
            {"price": p.price, "quantity": p.quantity, "revenue": p.revenue} for p in curve.curve()
        ],
    }


# ---------------------------------------------------------------------------
# Sample book
# ---------------------------------------------------------------------------
@app.get("/api/demo")
def demo(as_of: date | None = None) -> dict[str, object]:
    bonds, curve = _sample_book()
    settlement = as_of or date(2026, 12, 5)
    book = service.price_book(bonds, settlement, curve)
    payload = book.to_dict()
    payload["curve_points"] = [{"tenor": p.tenor, "rate": p.rate} for p in curve.pillars]
    return payload


@app.get("/api/demo/scenarios")
def demo_scenarios(as_of: date | None = None) -> dict[str, object]:
    bonds, curve = _sample_book()
    settlement = as_of or date(2026, 12, 5)
    result = service.scenarios(
        bonds, settlement, curve, [-100.0, -50.0, -25.0, 0.0, 25.0, 50.0, 100.0]
    )
    result["curve_points"] = [{"tenor": p.tenor, "rate": p.rate} for p in curve.pillars]
    return result


# ---------------------------------------------------------------------------
# Static console
# ---------------------------------------------------------------------------
@app.get("/", include_in_schema=False)
def index() -> FileResponse:
    return FileResponse(WEB_DIR / "index.html")


@app.get("/favicon.svg", include_in_schema=False)
def favicon() -> FileResponse:
    return FileResponse(WEB_DIR / "favicon.svg")
