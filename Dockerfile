# syntax=docker/dockerfile:1.7
# ---------------------------------------------------------------------------
# Stage 1 — build the wheel in an isolated environment
# ---------------------------------------------------------------------------
FROM python:3.12-slim AS builder

ENV PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PYTHONDONTWRITEBYTECODE=1

WORKDIR /build

COPY pyproject.toml README.md ./
COPY src ./src
RUN pip wheel --no-deps --wheel-dir /wheels .

# ---------------------------------------------------------------------------
# Stage 2 — minimal, non-root runtime image
# ---------------------------------------------------------------------------
FROM python:3.12-slim AS runtime

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONHASHSEED=0 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    YUBI_PORT=8000 \
    YUBI_SAMPLE_DIR=/app/sample

WORKDIR /app

# Runtime dependencies are hash-pinned; a missing hash fails the build.
COPY requirements.lock ./
RUN pip install --require-hashes --no-deps -r requirements.lock

COPY --from=builder /wheels /wheels
RUN pip install --no-deps /wheels/*.whl && rm -rf /wheels

COPY sample ./sample

RUN useradd --create-home --uid 10001 appuser && chown -R appuser:appuser /app
USER appuser

EXPOSE 8000

# One command, end to end: price the shipped book, print the summary, exit.
# `docker run -p 8000:8000 <image> serve` starts the web console instead.
ENTRYPOINT ["python", "-m", "yubi_bond"]
CMD ["price", "--bonds", "sample/bonds.csv", "--curve", "sample/curve.csv", "--settlement", "2026-12-05", "--out", "out/results.json"]
