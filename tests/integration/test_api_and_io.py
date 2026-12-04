"""End-to-end checks across the HTTP, CLI, and CSV adapters.

The same book must produce the same numbers no matter which entry point is used.
This is the test that catches adapter drift: a serialisation rounding change or
a different default curve would show up as a mismatch here.
"""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from yubi_bond.adapters.api import app
from yubi_bond.adapters.cli import main
from yubi_bond.adapters.io_csv import load_bonds, load_curve
from yubi_bond.app.service import service

ROOT = Path(__file__).resolve().parents[2]
SAMPLE = ROOT / "sample"
AS_OF = "2026-12-05"


@pytest.fixture(scope="module")
def client() -> TestClient:
    return TestClient(app)


def _sample_book():
    bonds = load_bonds(SAMPLE / "bonds.csv")
    curve = load_curve(SAMPLE / "curve.csv", label="INR Benchmark")
    return bonds, curve


def _bond_payload(**overrides: object) -> dict[str, object]:
    payload: dict[str, object] = {
        "isin": "INE0API00001",
        "issue_date": "2024-01-01",
        "maturity_date": "2034-01-01",
        "coupon_rate": "0.07",
        "frequency": 2,
        "day_count": "ACT/365F",
        "business_day_convention": "unadjusted",
        "calendar": "NONE",
    }
    payload.update(overrides)
    return payload


# ---------------------------------------------------------------------------
# API surface
# ---------------------------------------------------------------------------
def test_health(client: TestClient) -> None:
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_meta_lists_the_supported_conventions(client: TestClient) -> None:
    payload = client.get("/api/meta").json()
    assert "ACT/ACT ICMA" in payload["day_counts"]
    assert payload["calendars"]
    assert payload["curve"]["points"]


def test_price_defaults_to_the_benchmark_curve(client: TestClient) -> None:
    response = client.post("/api/price", json={"bond": _bond_payload()})
    assert response.status_code == 200
    payload = response.json()
    assert payload["curve"] == "INR Benchmark"
    assert payload["clean_price"] > 0.0
    assert payload["cashflows"]
    assert payload["sensitivity"]


def test_quote_takes_precedence_over_the_curve(client: TestClient) -> None:
    payload = client.post(
        "/api/price",
        json={
            "bond": _bond_payload(),
            "settlement": "2024-01-01",
            "yield_rate": 0.07,
        },
    ).json()
    assert payload["curve"] == ""
    assert payload["clean_price"] == pytest.approx(100.0, abs=1e-6)


def test_price_from_a_clean_quote_round_trips(client: TestClient) -> None:
    base = client.post("/api/price", json={"bond": _bond_payload(), "yield_rate": 0.081}).json()
    recovered = client.post(
        "/api/price",
        json={"bond": _bond_payload(), "clean_price": base["clean_price"]},
    ).json()
    assert recovered["yield"] == pytest.approx(0.081, abs=1e-8)


def test_domain_errors_use_the_typed_error_contract(client: TestClient) -> None:
    response = client.post(
        "/api/price",
        json={"bond": _bond_payload(), "settlement": "2023-01-01"},
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


def test_unknown_request_fields_are_rejected(client: TestClient) -> None:
    response = client.post("/api/price", json={"bond": _bond_payload(), "surprise": True})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "REQUEST_VALIDATION"


def test_batch_and_scenarios(client: TestClient) -> None:
    bonds = [_bond_payload(), _bond_payload(isin="INE0API00002", coupon_rate="0.08")]
    batch = client.post("/api/batch", json={"bonds": bonds, "settlement": AS_OF}).json()
    assert batch["count"] == 2

    scenarios = client.post(
        "/api/scenarios",
        json={"bonds": bonds, "settlement": AS_OF, "shocks_bp": [-50, 0, 50]},
    ).json()
    assert [column["shock_bp"] for column in scenarios["columns"]] == [-50.0, 0, 50]
    zero = next(c for c in scenarios["columns"] if c["shock_bp"] == 0)
    assert zero["delta"] == 0.0


def test_demand_console_has_an_interior_optimum_for_linear_demand(
    client: TestClient,
) -> None:
    payload = client.post(
        "/api/demand",
        json={
            "reference_price": 100.0,
            "reference_quantity": 1_000.0,
            "elasticity": 1.5,
            "model": "linear",
        },
    ).json()
    # Q = a - bP with b = e*Q0/P0 and a = Q0 + b*P0 => P* = a / (2b).
    slope = 1.5 * 1_000.0 / 100.0
    intercept = 1_000.0 + slope * 100.0
    assert payload["optimal_price"] == pytest.approx(intercept / (2.0 * slope))
    assert payload["curve"]


def test_constant_elasticity_revenue_falls_when_elastic(client: TestClient) -> None:
    payload = client.post(
        "/api/demand",
        json={
            "reference_price": 100.0,
            "reference_quantity": 1_000.0,
            "elasticity": 1.5,
            "model": "constant",
        },
    ).json()
    # Revenue is monotone, so the best quote in the displayed window is the low edge.
    assert payload["optimal_price"] == pytest.approx(50.0)
    revenues = [point["revenue"] for point in sorted(payload["curve"], key=lambda p: p["price"])]
    assert revenues == sorted(revenues, reverse=True)


def test_console_is_served(client: TestClient) -> None:
    response = client.get("/")
    assert response.status_code == 200
    assert "text/html" in response.headers["content-type"]
    assert "Yubi" in response.text
    assert response.headers["x-content-type-options"] == "nosniff"


@pytest.mark.parametrize("path", ["/dashboard", "/portfolio", "/scenarios", "/console"])
def test_client_side_routes_serve_the_console(client: TestClient, path: str) -> None:
    response = client.get(path, headers={"Accept": "text/html"})
    assert response.status_code == 200
    assert "text/html" in response.headers["content-type"]


def test_api_responses_are_not_cached(client: TestClient) -> None:
    response = client.get("/api/health")
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-request-id"]


def test_request_id_is_echoed_only_when_well_formed(client: TestClient) -> None:
    accepted = client.get("/api/health", headers={"X-Request-ID": "checkout-42"})
    assert accepted.headers["x-request-id"] == "checkout-42"

    rejected = client.get("/api/health", headers={"X-Request-ID": "bad id; drop table"})
    assert rejected.headers["x-request-id"] != "bad id; drop table"
    assert len(rejected.headers["x-request-id"]) == 32


def test_https_requests_get_hsts(client: TestClient) -> None:
    response = client.get("/api/health", headers={"X-Forwarded-Proto": "https"})
    assert "max-age=" in response.headers["strict-transport-security"]


def test_unknown_api_paths_stay_json(client: TestClient) -> None:
    response = client.get("/api/does-not-exist")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "NOT_FOUND"
    assert "text/html" not in response.headers["content-type"]


def test_oversized_bodies_are_rejected_before_parsing(client: TestClient) -> None:
    response = client.post(
        "/api/price",
        content=b"x" * 5_000_001,
        headers={"content-type": "application/json"},
    )
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "PAYLOAD_TOO_LARGE"


def test_settlement_and_curve_and_demo_instruments(client: TestClient) -> None:
    settled = client.post(
        "/api/settlement",
        json={
            "trade_date": "2026-12-04",
            "calendar": "IN",
            "settlement_lag": 1,
            "business_day_convention": "modified_following",
        },
    )
    assert settled.status_code == 200
    assert settled.json()["settlement_date"] == "2026-12-07"

    bad_bdc = client.post(
        "/api/settlement",
        json={"trade_date": "2026-12-04", "business_day_convention": "invalid_bdc"},
    )
    assert bad_bdc.status_code == 422
    assert bad_bdc.json()["error"]["code"] == "CONVENTION_ERROR"

    bootstrapped = client.post(
        "/api/curve",
        json={
            "kind": "par",
            "label": "Par Test",
            "interp": "log_df",
            "par_frequency": 2,
            "points": [{"tenor": 0.5, "rate": 0.06}, {"tenor": 1.0, "rate": 0.065}],
        },
    )
    assert bootstrapped.status_code == 200
    boot_body = bootstrapped.json()
    assert len(boot_body["points"]) == 2
    assert boot_body["interp"] == "log_df"
    assert len(boot_body["forwards"]) == 2

    instruments = client.get("/api/demo/instruments")
    assert instruments.status_code == 200
    assert instruments.json()["count"] == 12
    first_bond = instruments.json()["bonds"][0]

    priced = client.post(
        "/api/price",
        json={"bond": first_bond, "settlement": AS_OF, "include_sensitivity": True},
    )
    assert priced.status_code == 200
    inv = priced.json()["invariants"]
    assert inv["clean_accrued_gap"] < 1e-10
    assert inv["roundtrip_dirty_gap"] < 1e-8
    assert inv["dv01_relative_error"] < 1e-6

    issuance = client.post(
        "/api/issuance",
        json={
            "bond": first_bond,
            "settlement": AS_OF,
            "target_size": 1000,
            "reference_spread_bp": 75,
            "reference_demand": 1250,
            "elasticity": 1.4,
            "model": "constant",
        },
    )
    assert issuance.status_code == 200
    iss_body = issuance.json()
    assert iss_body["clearing_spread_bp"] < 75.0
    demands = [row["demand"] for row in iss_body["ladder"]]
    assert demands == sorted(demands)


# ---------------------------------------------------------------------------
# Cross-adapter parity
# ---------------------------------------------------------------------------
def test_demo_matches_direct_pricing(client: TestClient) -> None:
    bonds, curve = _sample_book()
    direct = service.price_book(bonds, date(2026, 12, 5), curve)
    demo = client.get("/api/demo", params={"as_of": AS_OF}).json()

    assert demo["count"] == len(bonds) == 12
    assert demo["market_value"] == pytest.approx(direct.market_value, abs=0.01)
    for api_row, domain_row in zip(demo["rows"], direct.rows, strict=True):
        assert api_row["isin"] == domain_row.result.isin
        assert api_row["clean_price"] == pytest.approx(domain_row.result.clean_price, abs=1e-6)


def test_cli_output_matches_direct_pricing(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    destination = tmp_path / "results.json"
    code = main(
        [
            "price",
            "--bonds",
            str(SAMPLE / "bonds.csv"),
            "--curve",
            str(SAMPLE / "curve.csv"),
            "--settlement",
            AS_OF,
            "--out",
            str(destination),
        ]
    )
    assert code == 0
    capsys.readouterr()

    payload = json.loads(destination.read_text(encoding="utf-8"))
    bonds, curve = _sample_book()
    direct = service.price_book(bonds, date(2026, 12, 5), curve)
    assert payload["count"] == len(bonds)
    assert payload["market_value"] == pytest.approx(direct.market_value, abs=0.01)
    assert payload["meta"]["instruments"] == len(bonds)
    assert payload["meta"]["engine_version"]
