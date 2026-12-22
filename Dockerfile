# Stage 1: Build React + Vite frontend
FROM node:20-slim AS frontend-builder
WORKDIR /build/frontend

COPY frontend/package*.json ./
RUN npm ci

COPY frontend/ ./
RUN npm run build

# Stage 2: Lightweight Python FastAPI backend serving both /api and frontend/dist
FROM python:3.12-slim

RUN apt-get update && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*

RUN useradd -m -u 1000 user
WORKDIR /app

COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --no-cache-dir -r /app/backend/requirements.txt

COPY backend/ /app/backend/
COPY --from=frontend-builder /build/frontend/dist /app/frontend/dist
COPY --from=frontend-builder /build/frontend/src/data /app/frontend/src/data

# Download CC-CEDICT & pre-build compact SQLite index at build time (keeps RAM <120MB)
RUN mkdir -p /app/backend/data /app/backend/media_cache \
    && curl -fsSL --retry 3 -A "Mozilla/5.0" \
       "https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz" \
       -o /app/backend/data/cedict_ts.u8.gz \
    && cd /app/backend && python -c "from cedict import cedict; cedict.load()" \
    && rm -f /app/backend/data/cedict_ts.u8.gz \
    && chown -R user:user /app

USER user
ENV HOME=/home/user \
    PATH=/home/user/.local/bin:$PATH \
    PYTHONUNBUFFERED=1 \
    PORT=10000

WORKDIR /app/backend
EXPOSE 10000

CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT:-10000}"]
