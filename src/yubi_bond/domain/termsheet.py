"""Instrument definition and validation.

``TermSheet`` is the single source of truth for an instrument. It is frozen, so
a priced bond is an immutable value: the service layer can cache on identity
without worrying about mutation.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .calendar import Calendar, get_calendar
from .daycount import resolve as resolve_day_count
from .errors import CalendarError, ConventionError
from .schedule import CouponPeriod, generate_schedule
from .types import BusinessDayConvention, DayCount, Frequency


class AmortizationEntry(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    date: date
    factor: Decimal = Field(gt=0, le=1)


def settlement_date(
    trade_date: date,
    lag: int,
    cal: Calendar,
    convention: BusinessDayConvention,
) -> date:
    """Roll ``trade_date`` forward by ``lag`` business days on ``cal``.

    ``lag == 0`` means "spot": the trade date is rolled by the business-day
    convention. For ``lag > 0`` each subsequent business day counts once. This
    function is shared by ``TermSheet`` and the HTTP settlement endpoint so the
    console and the pricing core cannot drift apart.
    """
    if lag == 0:
        return cal.advance(trade_date, convention)
    cursor = trade_date
    remaining = lag
    while remaining > 0:
        cursor += timedelta(days=1)
        if cal.is_business_day(cursor):
            remaining -= 1
    return cursor


class TermSheet(BaseModel):
    """A fixed-income instrument."""

    model_config = ConfigDict(frozen=True, extra="forbid", str_strip_whitespace=True)

    isin: str = Field(min_length=2, max_length=32)
    name: str = ""
    issuer: str = ""
    rating: str = ""
    currency: str = "INR"
    face: Decimal = Field(default=Decimal(100), gt=0)
    issue_date: date
    maturity_date: date
    coupon_rate: Decimal = Field(default=Decimal(0), ge=0, lt=1)
    frequency: int = 2
    day_count: str = DayCount.ACT_ACT_ICMA.value
    business_day_convention: str = BusinessDayConvention.MODIFIED_FOLLOWING.value
    calendar: str = "IN"
    settlement_lag: int = Field(default=1, ge=0, le=10)
    eom: bool = False
    first_coupon_date: date | None = None
    ex_coupon_days: int = Field(default=0, ge=0, le=60)
    amortization: tuple[AmortizationEntry, ...] = ()
    tags: tuple[str, ...] = ()

    # -- normalisation -----------------------------------------------------
    @field_validator("currency")
    @classmethod
    def _upper_currency(cls, value: str) -> str:
        return value.upper()

    @field_validator("frequency")
    @classmethod
    def _validate_frequency(cls, value: int) -> int:
        allowed = {int(f) for f in Frequency}
        if value not in allowed:
            raise ValueError(f"frequency must be one of {sorted(allowed)}")
        return value

    @field_validator("day_count")
    @classmethod
    def _validate_day_count(cls, value: str) -> str:
        try:
            return resolve_day_count(value).value
        except ConventionError as exc:
            raise ValueError(exc.message) from exc

    @field_validator("business_day_convention")
    @classmethod
    def _validate_bdc(cls, value: str) -> str:
        normalised = value.strip().lower().replace(" ", "_").replace("-", "_")
        for candidate in BusinessDayConvention:
            if candidate.value == normalised:
                return candidate.value
        raise ValueError(
            "business_day_convention must be one of "
            f"{', '.join(c.value for c in BusinessDayConvention)}"
        )

    @field_validator("calendar")
    @classmethod
    def _validate_calendar(cls, value: str) -> str:
        try:
            return get_calendar(value).name
        except CalendarError as exc:
            raise ValueError(exc.message) from exc

    @model_validator(mode="after")
    def _validate_dates(self) -> TermSheet:
        if self.issue_date >= self.maturity_date:
            raise ValueError("issue_date must precede maturity_date")
        if self.first_coupon_date is not None and not (
            self.issue_date < self.first_coupon_date < self.maturity_date
        ):
            raise ValueError("first_coupon_date must fall between issue and maturity")
        if self.amortization:
            total = sum((entry.factor for entry in self.amortization), Decimal(0))
            if total != Decimal(1):
                raise ValueError("amortization factors must sum to 1")
            dates = [entry.date for entry in self.amortization]
            if dates != sorted(dates):
                raise ValueError("amortization entries must be date-ordered")
            if dates[-1] > self.maturity_date:
                raise ValueError("amortization cannot extend past maturity")
        return self

    # -- derived -----------------------------------------------------------
    @property
    def cal(self) -> Calendar:
        return get_calendar(self.calendar)

    @property
    def bdc(self) -> BusinessDayConvention:
        return BusinessDayConvention(self.business_day_convention)

    @property
    def freq(self) -> Frequency:
        return Frequency(self.frequency)

    @property
    def is_zero_coupon(self) -> bool:
        return self.coupon_rate == 0 and not self.amortization

    def schedule(self) -> tuple[CouponPeriod, ...]:
        return generate_schedule(
            issue_date=self.issue_date,
            maturity_date=self.maturity_date,
            frequency=self.freq,
            calendar=self.cal,
            business_day_convention=self.bdc,
            eom=self.eom,
            first_coupon_date=self.first_coupon_date,
        )

    def settlement_date(self, trade_date: date | None = None) -> date:
        base = trade_date or date.today()
        return settlement_date(base, self.settlement_lag, self.cal, self.bdc)

    def to_payload(self) -> dict[str, Any]:
        return self.model_dump(mode="json")
