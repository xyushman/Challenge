---
last_mapped_commit: e95acb348cd955e68ba895782e429e043b206293
last_mapped_at: 2026-12-03
---
# Coding Conventions

**Analysis Date:** 2026-12-03

## Naming Patterns

**Files:**

- Use lowercase `snake_case.py` for all Python source files (`src/yubi_bond/adapters/io_csv.py`).
- Prefix all test files with `test_` inside category folders (`tests/unit/test_schedule.py`).

**Functions:**

- Use `snake_case` for public functions and methods (`price_bond`, `generate_schedule`, `build_cashflows`).
- Prefix module-private functions and constants with a single leading underscore (`_remaining`, `_risk_measures`, `_MONTH_LENGTHS`, `_REGISTRY`).

**Variables:**

- Use descriptive `snake_case` names (`accrual_start`, `yield_rate`, `quasi_periods`, `dirty_price`).
- Use `SCREAMING_SNAKE_CASE` for module-level constants (`CURRENCY_DECIMALS`, `SUPPORTED_CONVENTIONS`, `BOND_COLUMNS`, `DEFAULT_PILLARS`).

**Types:**

- Use `PascalCase` for classes, dataclasses, enums, and type aliases (`TermSheet`, `PricingResult`, `YieldCurve`, `QuasiPeriod`, `DayCount`, `YubiBondError`).
- Use `from __future__ import annotations` at the top of every Python file in `src/` and `tests/`.

## Code Style

**Formatting:**

- Tool: Ruff (`ruff format`) configured in `pyproject.toml` (`line-length = 100`, `target-version = "py312"`).
- Double quotes for strings, 4-space indentation, trailing commas in multi-line literals/calls.
- Use `# ---- Section ----` / `# ---------------------------------------------------------------------------` banners to group cohesive sections in longer modules (`src/yubi_bond/domain/pricing.py`, `src/yubi_bond/adapters/api.py`).

**Linting & Type Checking:**

- Ruff lint rules in `pyproject.toml`: `select = ["E", "F", "I", "N", "UP", "B", "SIM", "RUF", "C4", "PT", "TID"]`, ignoring `["E501", "B008", "TID252", "RUF007", "N812"]`.
- Per-file ignores: `"tests/*" = ["S101", "PT011"]`.
- MyPy strict mode enabled across `src/`: `strict = true`, `warn_unreachable = true`, `warn_return_any = true`, `disallow_any_generics = true`, `no_implicit_reexport = true`.
- Explicit type annotations are required on all function parameters and return types in `src/`.

## Import Organization

**Order:**

1. `from __future__ import annotations`
2. Python standard library imports (alphabetized by Ruff `I` / isort)
3. Third-party imports (`fastapi`, `pydantic`, `pytest`, `hypothesis`)
4. First-party relative imports within `yubi_bond` (e.g., `from ..domain.errors import YubiBondError`; `TID252` relative imports are explicitly permitted)

**Path Aliases:**

- None in `src/`; `tests/` relies on `pythonpath = ["src"]` in `pyproject.toml` and imports `from yubi_bond...`.

## Error Handling

**Patterns:**

- Raise typed subclasses of `YubiBondError` (`src/yubi_bond/domain/errors.py`) for all domain, convention, calendar, curve, convergence, and IO errors — never raise bare `ValueError` from domain valuation/IO paths.
- Validate preconditions early with explicit checks (`settlement < termsheet.issue_date`, `math.isfinite(value)` in `src/yubi_bond/domain/pricing.py:366-376`).
- Use `ConfigDict(extra="forbid")` on all Pydantic models (`TermSheet`, `AmortizationEntry`, `src/yubi_bond/adapters/schemas.py`) to reject unknown fields loudly.
- Wrap Pydantic `ValidationError` inside `IOValidationError` with file name and 1-based CSV line number in `src/yubi_bond/adapters/io_csv.py:78-81`.
- Translate `YubiBondError` at adapter boundaries: HTTP `422` JSON envelope in `src/yubi_bond/adapters/api.py:54-56`, `stderr` JSON + exit code `2` in `src/yubi_bond/adapters/cli.py:188-190`.

## Logging

**Framework:** Uvicorn logging at the HTTP edge only (`settings.log_level`); no `logging` module calls or `print` statements in `domain/` or `app/`.

**Patterns:**

- CLI subcommands (`src/yubi_bond/adapters/cli.py`) write user summaries to `stdout` and machine-readable JSON errors to `stderr`.

## Comments

**When to Comment:**

- Explain financial conventions, numerical stability choices, and non-obvious invariants (e.g., why flat extrapolation precedes the first pillar in `src/yubi_bond/domain/curve.py:45-46`, why schedule/flows are built once in `src/yubi_bond/domain/pricing.py:382-384`).
- Use module-level docstrings explaining design notes, policies, and scope.

**Docstrings:**

- Concise single-line or reST-formatted multi-line docstrings on public classes and functions (`src/yubi_bond/domain/types.py`, `src/yubi_bond/domain/termsheet.py`).

## Function Design

**Immutability & Precision:**

- Prefer `@dataclass(frozen=True, slots=True)` for domain and service data structures (`CouponPeriod`, `CashFlow`, `YieldCurve`, `PricingResult`, `BookRow`, `BookResult`, `Settings`).
- Use keyword-only parameters (`*`) for optional/mode arguments (`curve=None, yield_rate=None, clean_price=None, spread=0.0` in `price_bond()`; `flows=None, schedule=None` in pricing helpers).
- Accept precomputed `schedule` and `flows` in helper functions so callers can reuse them without recomputation.
- Keep `Decimal`/`Fraction` arithmetic inside `calendar`/`daycount`/`cashflow`, converting to `float` only at the discounting/API boundary (`PricingResult.to_dict()` rounds prices to 6 decimals, yields/DV01 to 8 decimals).

## Module Design

**Exports:**

- `src/yubi_bond/__init__.py` defines `__version__` and `__all__`; subpackage `__init__.py` files are minimal docstrings (`src/yubi_bond/domain/__init__.py`, `src/yubi_bond/app/__init__.py`, `src/yubi_bond/adapters/__init__.py`, `src/yubi_bond/web/__init__.py`).
- `no_implicit_reexport = true` is enforced by MyPy; import symbols directly from their defining module.

**Frontend JS Conventions (`src/yubi_bond/web/app.js`):**

- Vanilla JS with `const $` / `$$` DOM helpers, single top-level `state` object, `async function api()` fetch wrapper, and inline SVG generation (`drawSeries`, `drawCurve`).

---

*Convention analysis: 2026-12-03*
