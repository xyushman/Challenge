"""Core value types.

Design notes
------------
* Dates are ``datetime.date`` — deliberately timezone-naive. A bond schedule has
  no notion of an instant, only a calendar day, and tz handling is the single
  most common source of off-by-one-day pricing bugs.
* Money carries its currency and quantizes with ``ROUND_HALF_EVEN`` (banker's
  rounding), the convention used by clearing houses for coupon settlement.
* Rates are ``Decimal`` at the boundary and ``Fraction`` inside day-count math
  so accrual arithmetic is exact before a single rounding step is applied.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import ROUND_HALF_EVEN, Decimal
from enum import IntEnum, StrEnum

# ISO-4217 minor units for the currencies the engine supports by default.
CURRENCY_DECIMALS: dict[str, int] = {
    "INR": 2,
    "USD": 2,
    "EUR": 2,
    "GBP": 2,
    "JPY": 0,
    "CHF": 2,
    "SGD": 2,
    "AED": 2,
}


class Frequency(IntEnum):
    """Coupon frequency in payments per year."""

    ANNUAL = 1
    SEMIANNUAL = 2
    QUARTERLY = 4
    MONTHLY = 12

    @property
    def months(self) -> int:
        return 12 // int(self)

    @property
    def periods_per_year(self) -> int:
        return int(self)


class BusinessDayConvention(StrEnum):
    FOLLOWING = "following"
    MODIFIED_FOLLOWING = "modified_following"
    PRECEDING = "preceding"
    MODIFIED_PRECEDING = "modified_preceding"
    UNADJUSTED = "unadjusted"


class DayCount(StrEnum):
    ACT_365F = "ACT/365F"
    ACT_360 = "ACT/360"
    ACT_ACT_ISDA = "ACT/ACT ISDA"
    ACT_ACT_ICMA = "ACT/ACT ICMA"
    THIRTY_360_US = "30/360 US"
    THIRTY_E_360 = "30E/360"
    THIRTY_E_360_ISDA = "30E/360 ISDA"
    NL_365 = "NL/365"
    ONE_ONE = "1/1"


class PriceMode(StrEnum):
    """How a quote should be interpreted."""

    CLEAN = "clean"
    DIRTY = "dirty"


def currency_decimals(currency: str) -> int:
    key = currency.upper()
    if key not in CURRENCY_DECIMALS:
        raise ValueError(f"unsupported currency {currency!r}")
    return CURRENCY_DECIMALS[key]


@dataclass(frozen=True, slots=True)
class Money:
    """An exact monetary amount in a single currency."""

    amount: Decimal
    currency: str = "INR"

    def __post_init__(self) -> None:
        if not isinstance(self.amount, Decimal):
            object.__setattr__(self, "amount", Decimal(str(self.amount)))  # type: ignore[unreachable]
        if self.currency.upper() != self.currency:
            object.__setattr__(self, "currency", self.currency.upper())
        currency_decimals(self.currency)  # validate eagerly

    @property
    def quantum(self) -> Decimal:
        return Decimal(1).scaleb(-currency_decimals(self.currency))

    def quantize(self) -> Money:
        return Money(self.amount.quantize(self.quantum, rounding=ROUND_HALF_EVEN), self.currency)

    def _check(self, other: Money) -> None:
        if self.currency != other.currency:
            raise ValueError(f"currency mismatch: {self.currency} vs {other.currency}")

    def __add__(self, other: Money) -> Money:
        self._check(other)
        return Money(self.amount + other.amount, self.currency)

    def __sub__(self, other: Money) -> Money:
        self._check(other)
        return Money(self.amount - other.amount, self.currency)

    def __mul__(self, factor: Decimal | int | str) -> Money:
        return Money(self.amount * Decimal(str(factor)), self.currency)

    def __neg__(self) -> Money:
        return Money(-self.amount, self.currency)

    def __float__(self) -> float:
        return float(self.amount)

    def __str__(self) -> str:
        return f"{self.amount} {self.currency}"
