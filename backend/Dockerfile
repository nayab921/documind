FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    CHROMA_DIR=/data/chroma_data \
    FASTEMBED_CACHE_PATH=/opt/fastembed_cache

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends build-essential && \
    rm -rf /var/lib/apt/lists/* && \
    useradd --create-home appuser

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && \
    mkdir -p "$FASTEMBED_CACHE_PATH"

ARG DOWNLOAD_FASTEMBED_MODEL=false
RUN if [ "$DOWNLOAD_FASTEMBED_MODEL" = "true" ]; then \
      python -c "from fastembed import TextEmbedding; TextEmbedding(model_name='BAAI/bge-small-en-v1.5')"; \
    else \
      echo "Skipping FastEmbed model download"; \
    fi

COPY app ./app

RUN mkdir -p /data && chown -R appuser:appuser /data /app "$FASTEMBED_CACHE_PATH"
USER appuser

EXPOSE 8000
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"]
