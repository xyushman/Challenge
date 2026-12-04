# syntax=docker/dockerfile:1.7
# ---------------------------------------------------------------------------
# Stage 1 — build the React analytics console
# ---------------------------------------------------------------------------
FROM node:22-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS frontend-builder

WORKDIR /frontend

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY frontend ./
RUN npm run build

# ---------------------------------------------------------------------------
# Stage 2 — build the Python wheel in an isolated environment
# ---------------------------------------------------------------------------
FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016 AS builder

ENV PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PYTHONDONTWRITEBYTECODE=1

WORKDIR /build

COPY pyproject.toml README.md ./
COPY src ./src
RUN pip wheel --no-deps --wheel-dir /wheels .

# ---------------------------------------------------------------------------
# Stage 3 — minimal, non-root runtime image
# ---------------------------------------------------------------------------
FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016 AS runtime

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONHASHSEED=0 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    YUBI_PORT=8000 \
    YUBI_SAMPLE_DIR=/app/sample \
    YUBI_FRONTEND_DIST=/app/frontend/dist

WORKDIR /app

# Runtime dependencies are hash-pinned; a missing hash fails the build.
COPY requirements.lock ./
RUN pip install --require-hashes --no-deps -r requirements.lock

COPY --from=builder /wheels /wheels
RUN pip install --no-deps /wheels/*.whl && rm -rf /wheels

COPY --from=frontend-builder /frontend/dist ./frontend/dist
COPY sample ./sample

RUN useradd --create-home --uid 10001 appuser && chown -R appuser:appuser /app
USER appuser

EXPOSE 8000

# One command, end to end: price the shipped book, print the summary, exit.
# `docker run -p 8000:8000 <image> serve` starts the web console instead.
ENTRYPOINT ["python", "-m", "yubi_bond"]
CMD ["price", "--bonds", "sample/bonds.csv", "--curve", "sample/curve.csv", "--settlement", "2026-12-05", "--out", "out/results.json"]
