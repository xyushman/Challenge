"""Deterministic synthetic book generator used by benchmarks and the CLI.

No randomness leaks into results: the generator is seeded, so a benchmark run is
reproducible and can be compared across commits.
"""

from __future__ import annotations

import random
from datetime import date, timedelta
from decimal import Decimal

from ..domain.termsheet import TermSheet

_ISSUERS = (
    ("INR", "Sovereign", "AAA"),
    ("INR", "State Utility", "AA+"),
    ("INR", "Infrastructure Corp", "AA"),
    ("INR", "NBFC Prime", "AA-"),
    ("INR", "Corporate A", "A+"),
)

_CONVENTIONS = ("ACT/ACT ICMA", "ACT/365F", "30/360 US", "30E/360")


def generate_book(
    count: int, *, seed: int = 20261203, as_of: date | None = None
) -> list[TermSheet]:
    rng = random.Random(seed)
    anchor = as_of or date(2026, 12, 5)
    bonds: list[TermSheet] = []
    for index in range(count):
        currency, issuer, rating = _ISSUERS[index % len(_ISSUERS)]
        tenor_years = rng.choice([2, 3, 5, 7, 10, 15, 20, 30])
        # Maturity is drawn forward from the evaluation date, then issue is
        # back-dated by the full tenor. Every generated bond is therefore
        # outstanding at ``as_of`` (the previous version could create bonds
        # that had already matured and could not be priced).
        outstanding_days = rng.randint(30, int(tenor_years * 365.25))
        maturity = anchor + timedelta(days=outstanding_days)
        issue = maturity - timedelta(days=int(tenor_years * 365.25))
        coupon = round(rng.uniform(0.045, 0.095), 4)
        bonds.append(
            TermSheet(
                isin=f"INE{index:06d}Y{index % 10}",
                name=f"{issuer} {tenor_years}Y {coupon:.2%}",
                issuer=issuer,
                rating=rating,
                currency=currency,
                face=Decimal(100),
                issue_date=issue,
                maturity_date=maturity,
                coupon_rate=Decimal(str(coupon)),
                frequency=rng.choice([1, 2, 2, 2, 4]),
                day_count=rng.choice(_CONVENTIONS),
                calendar="IN",
                settlement_lag=rng.choice([1, 1, 2]),
                eom=False,
            )
        )
    return bonds
