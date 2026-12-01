# syntax=docker/dockerfile:1
FROM python:3.12-slim-bookworm AS build
COPY --from=ghcr.io/astral-sh/uv:0.9.18 /uv /usr/local/bin/uv
WORKDIR /app/services/backend
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
COPY services/backend/pyproject.toml services/backend/uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv uv sync --locked --no-dev --no-install-project

FROM python:3.12-slim-bookworm AS runtime
RUN mkdir -p /var/data/exports && chown -R 10001:10001 /var/data
WORKDIR /app/services/backend
COPY --from=build /app/services/backend/.venv .venv
COPY services/backend/neksora_backend/ neksora_backend/
ENV PATH="/app/services/backend/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PORT=10000 \
    BACKEND_EXPORT_DIR=/var/data/exports
USER 10001:10001
EXPOSE 10000
CMD ["sh", "-c", "exec uvicorn neksora_backend.main:app --host 0.0.0.0 --port ${PORT:-10000}"]
