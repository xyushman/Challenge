"""FastAPI adapter and the pricing console."""

from __future__ import annotations

import time
from datetime import date
from functools import lru_cache
from pathlib import Path
from threading import Lock
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from .. import __version__
from ..app.service import curve_from_payload, service
from ..config import default_curve, settings
from ..domain.calendar import available_calendars, get_calendar
from ..domain.curve import YieldCurve
from ..domain.daycount import SUPPORTED_CONVENTIONS
from ..domain.elasticity import DemandCurve, price_impact
from ..domain.errors import YubiBondError
from ..domain.termsheet import TermSheet
from ..domain.termsheet import settlement_date as resolve_settlement
from ..domain.types import BusinessDayConvention, Frequency
from .io_csv import load_bonds, load_curve
from .schemas import (
    BatchRequest,
    CurveSchema,
    DemandRequest,
    PriceRequest,
    ScenarioRequest,
    SettlementRequest,
)

WEB_DIR = Path(__file__).resolve().parent.parent / "web"
FRONTEND_DIST = Path(__file__).resolve().parents[3] / "frontend" / "dist"
_STARTED_AT = time.time()
_COUNTER_LOCK = Lock()
_COUNTER = {"priced": 0}

app = FastAPI(
    title="Yubi Bond Engine",
    version=__version__,
    description="Deterministic, high-throughput fixed-income pricing.",
    docs_url="/api/docs",
    redoc_url=None,
    openapi_url="/api/openapi.json",
)

if (FRONTEND_DIST / "assets").exists():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")
if WEB_DIR.exists():
    app.mount("/static", StaticFiles(directory=WEB_DIR), name="static")


@app.middleware("http")
async def _security_headers(request: Request, call_next: Any) -> Response:
    response: Response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    return response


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


def _settlement(
    explicit: date | None, termsheet: TermSheet, trade_date: date | None = None
) -> date:
    if explicit is not None:
        return explicit
    if trade_date is not None:
        return resolve_settlement(
            trade_date, termsheet.settlement_lag, termsheet.cal, termsheet.bdc
        )
    return termsheet.settlement_date()


def _book_settlement(request: BatchRequest) -> date:
    if request.settlement is not None:
        return request.settlement
    if request.trade_date is not None and request.bonds:
        return resolve_settlement(
            request.trade_date,
            request.bonds[0].settlement_lag,
            request.bonds[0].cal,
            request.bonds[0].bdc,
        )
    return date.today()


def _record_priced(count: int) -> None:
    with _COUNTER_LOCK:
        _COUNTER["priced"] += count


@lru_cache(maxsize=4)
def _sample_book() -> tuple[list[TermSheet], YieldCurve]:
    assert settings.sample_dir is not None
    bonds = load_bonds(settings.sample_dir / "bonds.csv")
    curve = load_curve(settings.sample_dir / "curve.csv", kind="zero", label="INR Benchmark")
    return bonds, curve


# ---------------------------------------------------------------------------
# Meta
# ---------------------------------------------------------------------------
@app.post("/api/settlement", response_model=None)
def settlement(request: SettlementRequest) -> dict[str, object] | Response:
    cal = get_calendar(request.calendar)
    try:
        bdc = BusinessDayConvention(request.business_day_convention)
    except ValueError:
        return JSONResponse(
            status_code=422,
            content={
                "error": {
                    "code": "CONVENTION_ERROR",
                    "message": f"unknown business day convention '{request.business_day_convention}'",
                }
            },
        )
    settled = resolve_settlement(request.trade_date, request.settlement_lag, cal, bdc)
    return {
        "trade_date": request.trade_date.isoformat(),
        "settlement_date": settled.isoformat(),
        "calendar": cal.name,
        "business_day_convention": bdc.value,
        "settlement_lag": request.settlement_lag,
    }


@app.get("/api/health")
def health() -> dict[str, object]:
    with _COUNTER_LOCK:
        priced = _COUNTER["priced"]
    return {
        "status": "ok",
        "version": __version__,
        "uptime_s": round(time.time() - _STARTED_AT, 1),
        "priced": priced,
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
    settlement = _settlement(request.settlement, request.bond, request.trade_date)
    result = service.price(
        request.bond,
        settlement,
        curve=curve,
        yield_rate=request.yield_rate,
        clean_price=request.clean_price,
        spread=request.spread,
    )
    _record_priced(1)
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


@app.post("/api/curve")
def preview_curve(request: CurveSchema) -> dict[str, object]:
    curve = _resolve_curve(request)
    return {
        "label": curve.label,
        "kind": request.kind,
        "points": [{"tenor": p.tenor, "rate": round(p.rate, 8)} for p in curve.pillars],
    }


@app.post("/api/batch")
def batch(request: BatchRequest) -> dict[str, object]:
    curve = _resolve_curve(request.curve)
    settlement = _book_settlement(request)
    book = service.price_book(request.bonds, settlement, curve)
    _record_priced(len(request.bonds))
    return book.to_dict()


@app.post("/api/scenarios")
def scenarios(request: ScenarioRequest) -> dict[str, object]:
    curve = _resolve_curve(request.curve)
    settlement = _book_settlement(request)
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
@app.get("/api/demo/instruments")
def demo_instruments() -> dict[str, object]:
    bonds, _ = _sample_book()
    return {
        "as_of": "2026-12-05",
        "count": len(bonds),
        "bonds": [b.model_dump(mode="json") for b in bonds],
    }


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
# Static console (React build when present, otherwise vanilla fallback)
# ---------------------------------------------------------------------------
def _spa_index() -> Path:
    dist_index = FRONTEND_DIST / "index.html"
    return dist_index if dist_index.exists() else WEB_DIR / "index.html"


@app.get("/", include_in_schema=False)
@app.get("/dashboard", include_in_schema=False)
@app.get("/console", include_in_schema=False)
@app.get("/portfolio", include_in_schema=False)
@app.get("/scenarios", include_in_schema=False)
def index() -> FileResponse:
    return FileResponse(_spa_index())


@app.get("/favicon.svg", include_in_schema=False)
def favicon() -> FileResponse:
    dist_fav = FRONTEND_DIST / "favicon.svg"
    return FileResponse(dist_fav if dist_fav.exists() else WEB_DIR / "favicon.svg")
