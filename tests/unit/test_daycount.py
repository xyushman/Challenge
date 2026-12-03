"""Day-count conventions: known values and structural properties."""

from __future__ import annotations

from datetime import date
from fractions import Fraction

import pytest

from yubi_bond.domain.daycount import act_act_isda, resolve, year_fraction
from yubi_bond.domain.errors import ConventionError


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
