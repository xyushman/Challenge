"""Runtime configuration and the reference curve shipped with the sample book."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

from .domain.curve import CurvePoint, YieldCurve, build_curve


def _project_root() -> Path:
    return Path(__file__).resolve().parents[2]


def _default_sample_dir(root: Path) -> Path:
    """Locate the shipped data whether running from a checkout or a wheel.

    In a source checkout the folder sits next to ``src``. In the container the
    package is installed into ``site-packages`` while the data is copied to the
    working directory, so ``cwd/sample`` must be checked too.
    """
    override = os.getenv("YUBI_SAMPLE_DIR")
    if override:
        return Path(override)
    for candidate in (Path.cwd() / "sample", root / "sample", root.parent / "sample"):
        if candidate.is_dir():
            return candidate
    return root / "sample"


@dataclass(frozen=True, slots=True)
class Settings:
    root: Path = field(default_factory=_project_root)
    sample_dir: Path | None = None
    host: str = field(default_factory=lambda: os.getenv("YUBI_HOST", "0.0.0.0"))
    port: int = field(default_factory=lambda: int(os.getenv("YUBI_PORT", "8000")))
    log_level: str = field(default_factory=lambda: os.getenv("YUBI_LOG_LEVEL", "info"))

    def __post_init__(self) -> None:
        if self.sample_dir is None:
            object.__setattr__(self, "sample_dir", _default_sample_dir(self.root))


settings = Settings()

# A realistic INR sovereign-style curve, expressed as zero rates.
DEFAULT_PILLARS: tuple[CurvePoint, ...] = (
    CurvePoint(0.25, 0.0668),
    CurvePoint(0.5, 0.0671),
    CurvePoint(1.0, 0.0674),
    CurvePoint(2.0, 0.0681),
    CurvePoint(3.0, 0.0689),
    CurvePoint(5.0, 0.0698),
    CurvePoint(7.0, 0.0706),
    CurvePoint(10.0, 0.0714),
    CurvePoint(15.0, 0.0722),
    CurvePoint(30.0, 0.0731),
)


def default_curve() -> YieldCurve:
    return build_curve(list(DEFAULT_PILLARS), kind="zero", label="INR Benchmark")
