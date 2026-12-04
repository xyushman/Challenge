# The React production bundle is built and verified in CI, then committed under
# `frontend/dist`. Copying that bundle keeps the image self-contained and avoids
# pulling a Node base image or running a package-build step during `docker build`.
FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016 AS runtime

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONHASHSEED=0 \
    PYTHONPATH=/app/src \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    YUBI_PORT=8000 \
    YUBI_SAMPLE_DIR=/app/sample \
    YUBI_FRONTEND_DIST=/app/frontend/dist

WORKDIR /app

# Runtime dependencies are hash-pinned; a missing hash fails the build.
COPY requirements.lock ./
RUN pip install --require-hashes --no-deps -r requirements.lock

COPY src ./src
COPY frontend/dist ./frontend/dist
COPY sample ./sample

RUN useradd --create-home --uid 10001 appuser && chown -R appuser:appuser /app
USER appuser

EXPOSE 8000

# One command, end to end: price the shipped book, print the summary, exit.
# `docker run -p 8000:8000 <image> serve` starts the web console instead.
ENTRYPOINT ["python", "-m", "yubi_bond"]
CMD ["price", "--bonds", "sample/bonds.csv", "--curve", "sample/curve.csv", "--settlement", "2026-12-05", "--out", "out/results.json"]
