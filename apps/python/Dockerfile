# AZURE-HOST-001. FastAPI data connector for App Service. Build context: repo
# root, so requirements.txt's `-e ../../packages/py-scaling` resolves against
# the same relative layout as in the repo (same reason as apps/serving).
#   docker build -f apps/python/Dockerfile -t python-api .
FROM python:3.13-slim

# gssapi/krb5 (Kerberos for SQL Server data sources) build from source.
RUN apt-get update \
    && apt-get install -y --no-install-recommends gcc libkrb5-dev libgomp1 \
    && rm -rf /var/lib/apt/lists/*

RUN useradd --create-home --uid 10001 app

WORKDIR /workspace
COPY packages/py-scaling /workspace/packages/py-scaling
COPY apps/python/requirements.txt /workspace/apps/python/requirements.txt
WORKDIR /workspace/apps/python
RUN pip install --no-cache-dir -r requirements.txt

COPY apps/python/ /workspace/apps/python/
RUN chown -R app:app /workspace

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PORT=8000
USER app
EXPOSE 8000
CMD ["sh", "-c", "exec uvicorn main:app --host 0.0.0.0 --port ${PORT}"]
