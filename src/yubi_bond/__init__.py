"""yubi-bond-engine — deterministic, high-throughput fixed-income pricing.

The public surface is intentionally small: everything under ``domain`` is pure
and side-effect free, ``app`` orchestrates use cases, and ``adapters`` hold the
IO edges (HTTP, CLI, CSV).
"""

from __future__ import annotations

__version__ = "1.0.0"
__all__ = ["__version__"]
