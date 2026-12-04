"""FastAPI adapter and the pricing console."""

from __future__ import annotations

import logging
import re
import time
import uuid
from datetime import date
from functools import lru_cache
from pathlib import Path
from threading import Lock
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.middleware.gzip import GZipMiddleware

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
    IssuanceRequest,
    PriceRequest,
    ScenarioRequest,
    SettlementRequest,
)

WEB_DIR = Path(__file__).resolve().parent.parent / "web"
FRONTEND_DIST = settings.frontend_dist
_STARTED_AT = time.time()
_COUNTER_LOCK = Lock()
_COUNTER = {"priced": 0}
_LOGGER = logging.getLogger("yubi_bond.api")
_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
_CSP = (
    "default-src 'self'; "
    "base-uri 'self'; "
    "object-src 'none'; "
    "frame-ancestors 'none'; "
    "form-action 'self'; "
    # Swagger UI at /api/docs is loaded from jsDelivr and boots with an inline
    # script; the SPA itself only needs same-origin assets and inline styles.
    "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
    "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
    "img-src 'self' data: https://fastapi.tiangolo.com; "
    "font-src 'self' data:; "
    "connect-src 'self'"
)

app = FastAPI(
    title="Yubi Bond Engine",
    version=__version__,
    description="Deterministic, high-throughput fixed-income pricing.",
    docs_url="/api/docs",
    redoc_url=None,
    openapi_url="/api/openapi.json",
)

app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=6)

if settings.cors_origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins),
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "X-Request-ID"],
        expose_headers=["X-Request-ID"],
        max_age=86400,
    )


def _problem(
    status_code: int,
    code: str,
    message: str,
    request_id: str | None = None,
) -> JSONResponse:
    error: dict[str, object] = {"code": code, "message": message}
    if request_id:
        error["request_id"] = request_id
    return JSONResponse(status_code=status_code, content={"error": error})


def _finalize(
    response: Response,
    request_id: str,
    path: str,
    forwarded_proto: str,
) -> Response:
    """Attach the headers every response must carry, including early rejects."""
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault(
        "Permissions-Policy",
        "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
    )
    response.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
    response.headers.setdefault("Cross-Origin-Resource-Policy", "same-origin")
    response.headers.setdefault("X-Permitted-Cross-Domain-Policies", "none")
    response.headers.setdefault("Content-Security-Policy", _CSP)
    response.headers.setdefault("X-Request-ID", request_id)

    if forwarded_proto == "https":
        response.headers.setdefault(
            "Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload"
        )

    if path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    elif path.startswith("/assets/"):
        response.headers.setdefault("Cache-Control", "public, max-age=31536000, immutable")
    elif response.headers.get("content-type", "").startswith("text/html"):
        response.headers.setdefault("Cache-Control", "no-cache")
    else:
        response.headers.setdefault("Cache-Control", "public, max-age=3600")
    return response


@app.middleware("http")
async def _production_middleware(request: Request, call_next: Any) -> Response:
    incoming_id = request.headers.get("x-request-id", "")
    request_id = incoming_id if _REQUEST_ID_RE.fullmatch(incoming_id) else uuid.uuid4().hex
    request.state.request_id = request_id
    forwarded_proto = request.headers.get("x-forwarded-proto", request.url.scheme)

    content_length = request.headers.get("content-length")
    if content_length is not None:
        try:
            oversized = int(content_length) > settings.max_body_bytes
        except ValueError:
            oversized = True
        if oversized:
            return _finalize(
                _problem(
                    413,
                    "PAYLOAD_TOO_LARGE",
                    f"request body exceeds {settings.max_body_bytes} bytes",
                    request_id,
                ),
                request_id,
                request.url.path,
                forwarded_proto,
            )

    try:
        response = await call_next(request)
    except Exception:
        _LOGGER.exception(
            "unhandled error for %s %s",
            request.method,
            request.url.path,
            extra={"request_id": request_id},
        )
        return _finalize(
            _problem(500, "INTERNAL_ERROR", "internal server error", request_id),
            request_id,
            request.url.path,
            forwarded_proto,
        )

    return _finalize(response, request_id, request.url.path, forwarded_proto)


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


@app.exception_handler(Exception)
async def _unhandled_error(request: Request, exc: Exception) -> JSONResponse:
    request_id = getattr(request.state, "request_id", "")
    _LOGGER.exception(
        "unhandled error for %s %s",
        request.method,
        request.url.path,
        exc_info=exc,
        extra={"request_id": request_id},
    )
    return _problem(500, "INTERNAL_ERROR", "internal server error", request_id)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _resolve_curve(payload: Any) -> YieldCurve:
    if payload is None:
        return default_curve()
    return curve_from_payload(
        [p.model_dump() for p in payload.points],
        payload.kind,
        payload.label,
        interp=getattr(payload, "interp", "linear_zero"),
        par_frequency=getattr(payload, "par_frequency", 1),
    )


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


def _demo_settlement() -> date:
    """Today rolled forward on the domestic calendar.

    The sample endpoints used to pin ``2026-12-05``; that made the showcase
    stale the day after the challenge window. Rolling the wall clock through
    the same business-day logic the pricer uses keeps the demo honest without
    hardcoding a date in three places.
    """
    return resolve_settlement(date.today(), 0, get_calendar("IN"), BusinessDayConvention.FOLLOWING)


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
    return _demo_settlement()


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
        "curve_interps": ["linear_zero", "log_df"],
        "curve": {
            "label": curve.label,
            "interp": curve.interp,
            "points": [{"tenor": p.tenor, "rate": p.rate} for p in curve.pillars],
            "forwards": curve.forward_curve(),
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
    payload["invariants"] = service.invariants(request.bond, settlement, result)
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
        "interp": curve.interp,
        "par_frequency": request.par_frequency,
        "points": [{"tenor": p.tenor, "rate": round(p.rate, 8)} for p in curve.pillars],
        "forwards": curve.forward_curve(),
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


@app.post("/api/issuance")
def simulate_issuance(request: IssuanceRequest) -> dict[str, object]:
    curve = _resolve_curve(request.curve)
    settlement = _settlement(request.settlement, request.bond, request.trade_date)
    return service.simulate_issuance(
        request.bond,
        settlement,
        curve,
        target_size=request.target_size,
        reference_spread_bp=request.reference_spread_bp,
        reference_demand=request.reference_demand,
        elasticity=request.elasticity,
        model=request.model,
        spreads_bp=request.spreads_bp,
    )


# ---------------------------------------------------------------------------
# Sample book
# ---------------------------------------------------------------------------
@app.get("/api/demo/instruments")
def demo_instruments() -> dict[str, object]:
    bonds, _ = _sample_book()
    return {
        "as_of": _demo_settlement().isoformat(),
        "count": len(bonds),
        "bonds": [b.model_dump(mode="json") for b in bonds],
    }


@app.get("/api/demo")
def demo(as_of: date | None = None) -> dict[str, object]:
    bonds, curve = _sample_book()
    settlement = as_of or _demo_settlement()
    book = service.price_book(bonds, settlement, curve)
    payload = book.to_dict()
    payload["curve_points"] = [{"tenor": p.tenor, "rate": p.rate} for p in curve.pillars]
    return payload


@app.get("/api/demo/scenarios")
def demo_scenarios(as_of: date | None = None) -> dict[str, object]:
    bonds, curve = _sample_book()
    settlement = as_of or _demo_settlement()
    result = service.scenarios(
        bonds, settlement, curve, [-100.0, -50.0, -25.0, 0.0, 25.0, 50.0, 100.0]
    )
    result["curve_points"] = [{"tenor": p.tenor, "rate": p.rate} for p in curve.pillars]
    return result


# ---------------------------------------------------------------------------
# Static console (React build when present, otherwise vanilla fallback)
# ---------------------------------------------------------------------------
@app.api_route(
    "/api/{path:path}",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    include_in_schema=False,
)
def api_not_found(path: str) -> JSONResponse:
    """Keep unknown API paths inside the typed JSON error contract.

    Without this route, ``app.frontend`` may answer a browser navigation to an
    unknown ``/api/...`` path with ``index.html``, which makes an API typo look
    like a successful page load.
    """
    return _problem(404, "NOT_FOUND", f"no API route matches '/api/{path}'")


def _wire_frontend() -> None:
    if (FRONTEND_DIST / "index.html").is_file():
        app.frontend("/", directory=FRONTEND_DIST, fallback="index.html")
        return

    if WEB_DIR.exists():
        app.mount("/static", StaticFiles(directory=WEB_DIR), name="static")

    @app.get("/", include_in_schema=False)
    @app.get("/dashboard", include_in_schema=False)
    @app.get("/console", include_in_schema=False)
    @app.get("/portfolio", include_in_schema=False)
    @app.get("/scenarios", include_in_schema=False)
    def index() -> FileResponse:
        return FileResponse(WEB_DIR / "index.html")

    @app.get("/favicon.svg", include_in_schema=False)
    def favicon() -> FileResponse:
        return FileResponse(WEB_DIR / "favicon.svg")


_wire_frontend()
