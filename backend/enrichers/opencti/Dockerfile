FROM python:3.14-slim

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends libmagic1t64 \
    && rm -rf /var/lib/apt/lists/*

COPY _base/ ./_base/

COPY opencti/pyproject.toml ./pyproject.toml
RUN pip install --no-cache-dir .

COPY opencti/enricher.py ./enricher.py

RUN useradd -r -s /bin/false enricher
USER enricher

ENTRYPOINT ["python", "enricher.py"]
