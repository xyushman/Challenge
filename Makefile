SHELL := /bin/sh
PY    := python
PORT  ?= 8000
IMAGE ?= yubi-bond-engine

.PHONY: help setup lock run serve docker-build docker-run docker-serve test cov lint type fmt bench freeze clean

help:
	@echo "yubi-bond-engine"
	@echo ""
	@echo "  make setup         install runtime + dev dependencies"
	@echo "  make run           run the end-to-end sample pricing routine"
	@echo "  make serve         start the pricing console on :$(PORT)"
	@echo "  make test          full test suite"
	@echo "  make cov           test suite + coverage report"
	@echo "  make lint type     static analysis"
	@echo "  make bench         benchmark the engine"
	@echo "  make docker-run    build and run the container (cold, timed)"
	@echo "  make docker-serve  build, then serve the console on :$(PORT)"
	@echo "  make freeze        tag the current commit for submission"

setup:
	$(PY) -m pip install --upgrade pip
	$(PY) -m pip install --require-hashes --no-deps -r requirements-dev.lock
	$(PY) -m pip install --no-deps -e .

lock:
	$(PY) -m pip install pip-tools==7.4.1
	pip-compile --generate-hashes --resolver=backtracking --output-file=requirements.lock pyproject.toml
	pip-compile --generate-hashes --resolver=backtracking --extra=dev --output-file=requirements-dev.lock pyproject.toml

run:
	$(PY) -m yubi_bond price --bonds sample/bonds.csv --curve sample/curve.csv \
		--settlement 2026-12-05 --out out/results.json
	@echo ""
	@echo "Results written to out/results.json"

serve:
	$(PY) -m uvicorn yubi_bond.adapters.api:app --host 0.0.0.0 --port $(PORT)

test:
	$(PY) -m pytest

cov:
	$(PY) -m pytest --cov=src/yubi_bond --cov-report=term-missing --cov-report=html

lint:
	$(PY) -m ruff check src tests index.py
	$(PY) -m ruff format --check src tests index.py

type:
	$(PY) -m mypy src index.py

fmt:
	$(PY) -m ruff check --fix src tests index.py
	$(PY) -m ruff format src tests index.py

bench:
	$(PY) -m yubi_bond bench --count 50000

docker-build:
	docker build -t $(IMAGE) .

docker-run: docker-build
	@echo ">>> cold container run (must finish under 3 minutes)"
	docker run --rm $(IMAGE)

docker-serve: docker-build
	docker run --rm -p $(PORT):8000 $(IMAGE) serve --host 0.0.0.0 --port 8000

freeze:
	git add -A
	git commit -m "submission freeze"
	git tag -a submit -m "Yubi Engineering Campus Challenge submission"
	@git rev-parse HEAD

clean:
	rm -rf out .pytest_cache .mypy_cache .ruff_cache htmlcov .coverage
	find . -name __pycache__ -type d -prune -exec rm -rf {} +
