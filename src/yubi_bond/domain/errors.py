"""Typed error hierarchy.

Every failure the engine can produce is a ``YubiBondError`` with a stable
machine-readable ``code``. Adapters translate these into HTTP status codes or
CLI exit codes; the domain never leaks a raw ``Traceback``.
"""

from __future__ import annotations


class YubiBondError(Exception):
    """Base class for every engine error."""

    code: str = "ENGINE_ERROR"

    def __init__(self, message: str, *, code: str | None = None) -> None:
        super().__init__(message)
        self.message = message
        if code is not None:
            self.code = code

    def to_dict(self) -> dict[str, str]:
        return {"code": self.code, "message": self.message}


class ValidationError(YubiBondError):
    """Input failed a domain precondition."""

    code = "VALIDATION_ERROR"


class ConventionError(YubiBondError):
    """An unknown or unsupported market convention was requested."""

    code = "CONVENTION_ERROR"


class CalendarError(YubiBondError):
    """Calendar arithmetic could not be completed."""

    code = "CALENDAR_ERROR"


class CurveError(YubiBondError):
    """Curve construction or evaluation failed."""

    code = "CURVE_ERROR"


class ConvergenceError(YubiBondError):
    """A numerical solver failed to converge inside its bracket."""

    code = "CONVERGENCE_ERROR"


class IOValidationError(YubiBondError):
    """A file or payload did not match the declared schema."""

    code = "IO_VALIDATION_ERROR"
