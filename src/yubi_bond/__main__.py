"""``python -m yubi_bond`` entry point."""

from __future__ import annotations

from .adapters.cli import main

if __name__ == "__main__":
    raise SystemExit(main())
