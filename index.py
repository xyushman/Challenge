"""Vercel entrypoint for the FastAPI application.

Vercel's Python runtime imports this module from the repository root. The
engine itself lives under ``src`` so that a normal ``pip install -e .`` keeps
working without packaging the deployment shim.
"""

from __future__ import annotations

import sys
from pathlib import Path

_SRC = Path(__file__).resolve().parent / "src"
if str(_SRC) not in sys.path:
    sys.path.insert(0, str(_SRC))

from yubi_bond.adapters.api import app  # noqa: E402

__all__ = ["app"]
