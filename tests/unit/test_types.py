"""Core value types: enums, currency metadata, and exact money arithmetic."""

from __future__ import annotations

from decimal import Decimal

import pytest

from yubi_bond.domain.types import (
    BusinessDayConvention,
    DayCount,
    Frequency,
    Money,
    PriceMode,
    currency_decimals,
)


def test_frequency_helpers() -> None:
    assert Frequency.ANNUAL.months == 12
    assert Frequency.QUARTERLY.months == 3
    assert Frequency.MONTHLY.periods_per_year == 12


def test_currency_decimals_known_and_unknown() -> None:
    assert currency_decimals("inr") == 2
    assert currency_decimals("jpy") == 0
    with pytest.raises(ValueError, match="unsupported currency"):
        currency_decimals("XYZ")


def test_enum_values_are_stable() -> None:
    assert PriceMode.CLEAN.value == "clean"
    assert DayCount.ACT_365F.value == "ACT/365F"
    assert BusinessDayConvention.MODIFIED_FOLLOWING.value == "modified_following"


def test_money_normalises_currency_and_coerces_amounts() -> None:
    money = Money("12.5", "usd")  # type: ignore[arg-type]
    assert money.currency == "USD"
    assert money.amount == Decimal("12.5")


@pytest.mark.parametrize(("currency", "quantum"), [("USD", Decimal("0.01")), ("JPY", Decimal("1"))])
def test_money_quantum(currency: str, quantum: Decimal) -> None:
    assert Money(Decimal("1"), currency).quantum == quantum


def test_money_quantize_uses_bankers_rounding() -> None:
    assert Money(Decimal("1.005"), "USD").quantize().amount == Decimal("1.00")
    assert Money(Decimal("1.015"), "USD").quantize().amount == Decimal("1.02")
    assert Money(Decimal("150.5"), "JPY").quantize().amount == Decimal("150")


def test_money_arithmetic() -> None:
    a = Money(Decimal("10.00"), "USD")
    b = Money(Decimal("2.50"), "USD")
    assert (a + b).amount == Decimal("12.50")
    assert (a - b).amount == Decimal("7.50")
    assert (a * 2).amount == Decimal("20.00")
    assert (a * "0.5").amount == Decimal("5.00")
    assert (-a).amount == Decimal("-10.00")


def test_money_cross_currency_operations_are_rejected() -> None:
    with pytest.raises(ValueError, match="currency mismatch"):
        Money(Decimal("1"), "USD") + Money(Decimal("1"), "EUR")


def test_money_protocol_helpers() -> None:
    money = Money(Decimal("3.25"), "GBP")
    assert float(money) == 3.25
    assert str(money) == "3.25 GBP"


def test_money_rejects_unknown_currency() -> None:
    with pytest.raises(ValueError, match="unsupported currency"):
        Money(Decimal("1"), "XYZ")
