"""Day-count conventions: known values and structural properties."""

from __future__ import annotations

from datetime import date
from fractions import Fraction

import pytest

from yubi_bond.domain.daycount import (
    SUPPORTED_CONVENTIONS,
    act_act_icma,
    act_act_isda,
    nl_365,
    one_one,
    resolve,
    year_fraction,
)
from yubi_bond.domain.errors import ConventionError
from yubi_bond.domain.types import DayCount


def test_act_365f_known_value() -> None:
    assert year_fraction("ACT/365F", date(2024, 1, 1), date(2024, 7, 1)) == Fraction(182, 365)


def test_act_360_known_value() -> None:
    assert year_fraction("ACT/360", date(2024, 1, 1), date(2024, 7, 1)) == Fraction(182, 360)


def test_act_act_isda_crosses_year_boundary() -> None:
    # 2019-12-31 falls in the 365-day year, so the fraction is 1/365.
    assert act_act_isda(date(2019, 12, 31), date(2020, 1, 1)) == Fraction(1, 365)


def test_act_act_isda_full_leap_year() -> None:
    assert act_act_isda(date(2024, 1, 1), date(2025, 1, 1)) == Fraction(1, 1)


def test_thirty_360_us_collapses_both_31st_days() -> None:
    assert year_fraction("30/360 US", date(2024, 1, 31), date(2024, 3, 31)) == Fraction(60, 360)


def test_thirty_e_360_matches_for_month_ends() -> None:
    assert year_fraction("30E/360", date(2024, 1, 31), date(2024, 3, 31)) == Fraction(60, 360)


def test_thirty_e_360_isda_collapses_february_end() -> None:
    # 2024-02-29 is a month end, so it collapses to the 30th.
    assert year_fraction("30E/360 ISDA", date(2024, 2, 29), date(2024, 3, 30)) == Fraction(30, 360)


def test_icma_regular_period_is_exactly_one_over_frequency() -> None:
    quasi = ((date(2024, 5, 15), date(2024, 11, 15)),)
    fraction = year_fraction(
        "ACT/ACT ICMA",
        date(2024, 5, 15),
        date(2024, 11, 15),
        frequency=2,
        quasi_periods=quasi,
    )
    assert fraction == Fraction(1, 2)


def test_icma_partial_period() -> None:
    quasi = ((date(2024, 5, 15), date(2024, 11, 15)),)
    fraction = year_fraction(
        "ACT/ACT ICMA",
        date(2024, 5, 15),
        date(2024, 6, 14),
        frequency=2,
        quasi_periods=quasi,
    )
    assert float(fraction) == pytest.approx(30 / 184 / 2)


def test_icma_requires_context() -> None:
    with pytest.raises(ConventionError):
        year_fraction("ACT/ACT ICMA", date(2024, 1, 1), date(2024, 7, 1))


def test_unknown_convention_is_rejected() -> None:
    with pytest.raises(ConventionError):
        resolve("ACT/999")


def test_act_conventions_are_additive() -> None:
    a, b, c = date(2024, 1, 1), date(2024, 6, 1), date(2024, 12, 31)
    total = year_fraction("ACT/365F", a, c)
    parts = year_fraction("ACT/365F", a, b) + year_fraction("ACT/365F", b, c)
    assert total == parts


def test_reversed_dates_return_negative_fraction() -> None:
    forward = year_fraction("ACT/365F", date(2024, 1, 1), date(2024, 7, 1))
    backward = year_fraction("ACT/365F", date(2024, 7, 1), date(2024, 1, 1))
    assert backward == -forward


def test_act_act_isda_handles_equal_and_reversed_dates() -> None:
    assert act_act_isda(date(2024, 1, 1), date(2024, 1, 1)) == Fraction(0)
    forward = act_act_isda(date(2023, 12, 31), date(2024, 1, 1))
    assert act_act_isda(date(2024, 1, 1), date(2023, 12, 31)) == -forward


def test_nl_365_excludes_the_leap_day() -> None:
    assert nl_365(date(2024, 2, 28), date(2024, 3, 1)) == Fraction(1, 365)
    assert nl_365(date(2024, 3, 1), date(2024, 2, 28)) == Fraction(-1, 365)
    assert nl_365(date(2024, 2, 29), date(2024, 2, 29)) == Fraction(0)
    assert nl_365(date(2023, 1, 1), date(2024, 1, 1)) == Fraction(365, 365)


def test_one_one_is_a_constant_fraction() -> None:
    assert one_one(date(2024, 1, 1), date(2024, 6, 1)) == Fraction(1)


def test_icma_skips_quasi_periods_outside_the_accrual() -> None:
    quasi = ((date(2024, 1, 1), date(2024, 2, 1)),)
    assert act_act_icma(date(2024, 6, 1), date(2024, 7, 1), 2, quasi) == Fraction(0)


def test_icma_rejects_an_invalid_context() -> None:
    with pytest.raises(ConventionError, match="positive frequency"):
        act_act_icma(date(2024, 1, 1), date(2024, 7, 1), 0, ((date(2024, 1, 1), date(2024, 7, 1)),))
    with pytest.raises(ConventionError, match="quasi-coupon period boundaries"):
        act_act_icma(date(2024, 1, 1), date(2024, 7, 1), 2, ())


def test_thirty_360_us_handles_february_ends() -> None:
    assert year_fraction("30/360 US", date(2024, 2, 29), date(2025, 2, 28)) == Fraction(1)
    assert year_fraction("30/360 US", date(2024, 2, 29), date(2024, 5, 31)) == Fraction(90, 360)


def test_resolve_accepts_an_enum_and_normalises_text() -> None:
    assert resolve(DayCount.ACT_360) is DayCount.ACT_360
    assert resolve(" act/360 ") is DayCount.ACT_360
    assert year_fraction(DayCount.ACT_360, date(2024, 1, 1), date(2024, 7, 1)) == Fraction(182, 360)


def test_supported_conventions_are_sorted_and_complete() -> None:
    assert tuple(sorted(SUPPORTED_CONVENTIONS)) == SUPPORTED_CONVENTIONS
    assert set(SUPPORTED_CONVENTIONS) == {convention.value for convention in DayCount}
