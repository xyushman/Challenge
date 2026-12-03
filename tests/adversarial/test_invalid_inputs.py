"""Adversarial inputs must fail loudly and precisely.

The engine is allowed to reject a payload; it is never allowed to silently
coerce one, return NaN, or raise a bare ``ValueError`` from the domain.
"""

from __future__ import annotations

import math
from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from pydantic import ValidationError as PydanticValidationError

from yubi_bond.adapters.cli import main
from yubi_bond.adapters.io_csv import load_bonds, load_curve
from yubi_bond.domain.curve import CurvePoint, build_curve
from yubi_bond.domain.errors import (
    ConvergenceError,
    CurveError,
    IOValidationError,
    ValidationError,
    YubiBondError,
)
from yubi_bond.domain.pricing import price_bond, solve_bracketed
from yubi_bond.domain.termsheet import TermSheet


def _bond(**overrides: object) -> TermSheet:
    payload: dict[str, object] = {
        "isin": "INE0ADV00001",
        "issue_date": date(2024, 1, 1),
        "maturity_date": date(2034, 1, 1),
        "coupon_rate": Decimal("0.07"),
        "frequency": 2,
        "day_count": "ACT/365F",
        "business_day_convention": "unadjusted",
        "calendar": "NONE",
    }
    payload.update(overrides)
    return TermSheet(**payload)


# ---------------------------------------------------------------------------
# Term-sheet validation
# ---------------------------------------------------------------------------
@pytest.mark.parametrize(
    "overrides",
    [
        {"issue_date": date(2034, 1, 1), "maturity_date": date(2034, 1, 1)},
        {"coupon_rate": Decimal("1.0")},
        {"coupon_rate": Decimal("-0.01")},
        {"frequency": 3},
        {"day_count": "ACT/999"},
        {"business_day_convention": "sideways"},
        {"calendar": "MARS"},
        {"face": Decimal("0")},
        {"first_coupon_date": date(2035, 1, 1)},
    ],
)
def test_invalid_term_sheets_are_rejected(overrides: dict[str, object]) -> None:
    with pytest.raises(PydanticValidationError):
        _bond(**overrides)


def test_amortisation_must_sum_to_one() -> None:
    with pytest.raises(PydanticValidationError):
        _bond(
            amortization=(
                {"date": date(2030, 1, 1), "factor": Decimal("0.5")},
                {"date": date(2034, 1, 1), "factor": Decimal("0.25")},
            )
        )


def test_amortisation_must_be_ordered() -> None:
    with pytest.raises(PydanticValidationError):
        _bond(
            amortization=(
                {"date": date(2032, 1, 1), "factor": Decimal("0.5")},
                {"date": date(2030, 1, 1), "factor": Decimal("0.5")},
            )
        )


# ---------------------------------------------------------------------------
# Pricing preconditions
# ---------------------------------------------------------------------------
def test_settlement_before_issue_is_rejected() -> None:
    with pytest.raises(ValidationError, match="issue date"):
        price_bond(_bond(), date(2023, 12, 31), yield_rate=0.07)


@pytest.mark.parametrize("settlement", [date(2034, 1, 1), date(2035, 1, 1)])
def test_settlement_on_or_after_maturity_is_rejected(settlement: date) -> None:
    with pytest.raises(ValidationError, match="maturity"):
        price_bond(_bond(), settlement, yield_rate=0.07)


@pytest.mark.parametrize("bad", [math.nan, math.inf, -math.inf])
def test_non_finite_prices_are_rejected(bad: float) -> None:
    with pytest.raises(ValidationError, match="finite"):
        price_bond(_bond(), date(2026, 1, 1), yield_rate=bad)


def test_price_requires_a_source_of_value() -> None:
    with pytest.raises(ValidationError, match="must be supplied"):
        price_bond(_bond(), date(2026, 1, 1))


def test_yield_below_the_compounding_bound_is_rejected() -> None:
    with pytest.raises(ValidationError):
        price_bond(_bond(), date(2026, 1, 1), yield_rate=-2.0)


def test_solver_rejects_an_unbracketed_root() -> None:
    with pytest.raises(ConvergenceError):
        solve_bracketed(lambda x: x + 10.0, lambda x: 1.0, 0.0, 1.0)


# ---------------------------------------------------------------------------
# Curve construction
# ---------------------------------------------------------------------------
@pytest.mark.parametrize(
    "points",
    [
        [],
        [CurvePoint(1.0, 0.07)],
        [CurvePoint(1.0, 0.07), CurvePoint(1.0, 0.08)],
    ],
)
def test_degenerate_zero_curves_are_rejected(points: list[CurvePoint]) -> None:
    with pytest.raises(CurveError):
        build_curve(points, kind="zero")


def test_unsorted_pillars_are_sorted_not_rejected() -> None:
    curve = build_curve([CurvePoint(5.0, 0.07), CurvePoint(1.0, 0.06), CurvePoint(2.0, 0.065)])
    assert [pillar.tenor for pillar in curve.pillars] == [1.0, 2.0, 5.0]


def test_unknown_curve_kind_is_rejected() -> None:
    with pytest.raises(CurveError, match="unsupported"):
        build_curve([CurvePoint(1.0, 0.07), CurvePoint(2.0, 0.07)], kind="cubic")


def test_par_curve_requires_positive_pillars() -> None:
    with pytest.raises(CurveError):
        build_curve([CurvePoint(0.0, 0.07), CurvePoint(1.0, 0.07)], kind="par")


def test_forward_rate_requires_a_positive_window() -> None:
    curve = build_curve([CurvePoint(0.0, 0.07), CurvePoint(5.0, 0.07)])
    with pytest.raises(CurveError):
        curve.forward_rate(2.0, 2.0)


# ---------------------------------------------------------------------------
# CSV ingestion
# ---------------------------------------------------------------------------
_VALID_HEADER = (
    "isin,issue_date,maturity_date,coupon_rate,frequency,day_count,"
    "business_day_convention,calendar\n"
)


def _write(tmp_path: Path, name: str, text: str) -> Path:
    path = tmp_path / name
    path.write_text(text, encoding="utf-8")
    return path


def test_unknown_bond_column_is_rejected(tmp_path: Path) -> None:
    path = _write(
        tmp_path,
        "bonds.csv",
        _VALID_HEADER.rstrip("\n")
        + ",oops\n"
        + "INE0ADV1,2024-01-01,2034-01-01,0.07,2,ACT/365F,unadjusted,NONE,1\n",
    )
    with pytest.raises(IOValidationError, match="unknown columns"):
        load_bonds(path)


def test_missing_required_column_is_rejected(tmp_path: Path) -> None:
    path = _write(tmp_path, "bonds.csv", "isin,issue_date\nINE0ADV1,2024-01-01\n")
    with pytest.raises(IOValidationError, match="missing columns"):
        load_bonds(path)


def test_malformed_bond_row_reports_the_line_number(tmp_path: Path) -> None:
    path = _write(
        tmp_path,
        "bonds.csv",
        _VALID_HEADER + "INE0ADV1,not-a-date,2034-01-01,0.07,2,ACT/365F,unadjusted,NONE\n",
    )
    with pytest.raises(IOValidationError, match="row 2"):
        load_bonds(path)


def test_empty_bond_book_is_rejected(tmp_path: Path) -> None:
    path = _write(tmp_path, "bonds.csv", _VALID_HEADER)
    with pytest.raises(IOValidationError, match="no instruments"):
        load_bonds(path)


def test_missing_files_are_reported_as_io_errors(tmp_path: Path) -> None:
    with pytest.raises(IOValidationError, match="not found"):
        load_bonds(tmp_path / "nope.csv")
    with pytest.raises(IOValidationError, match="not found"):
        load_curve(tmp_path / "nope.csv")


def test_curve_file_requires_tenor_and_rate(tmp_path: Path) -> None:
    path = _write(tmp_path, "curve.csv", "tenor,yield\n1,0.07\n")
    with pytest.raises(IOValidationError, match="tenor,rate"):
        load_curve(path)


def test_curve_file_rejects_non_numeric_rates(tmp_path: Path) -> None:
    path = _write(tmp_path, "curve.csv", "tenor,rate\n1,oops\n2,0.07\n")
    with pytest.raises(IOValidationError, match="row 2"):
        load_curve(path)


# ---------------------------------------------------------------------------
# CLI error contract
# ---------------------------------------------------------------------------
def test_cli_returns_two_and_json_error_for_a_bad_file(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    missing = tmp_path / "missing.csv"
    code = main(
        [
            "price",
            "--bonds",
            str(missing),
            "--curve",
            str(missing),
            "--out",
            str(tmp_path / "out.json"),
        ]
    )
    assert code == 2
    error = capsys.readouterr().err
    assert '"code": "IO_VALIDATION_ERROR"' in error


def test_cli_validates_the_sample_book() -> None:
    root = Path(__file__).resolve().parents[2]
    assert (
        main(
            [
                "validate",
                "--bonds",
                str(root / "sample" / "bonds.csv"),
                "--curve",
                str(root / "sample" / "curve.csv"),
            ]
        )
        == 0
    )


def test_all_engine_failures_share_the_base_type() -> None:
    for exc_type in (
        ValidationError,
        CurveError,
        ConvergenceError,
        IOValidationError,
    ):
        assert issubclass(exc_type, YubiBondError)
