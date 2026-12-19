FROM python:3.12-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*

COPY worker-core/requirements.txt .
RUN pip install --no-cache-dir --extra-index-url https://download.pytorch.org/whl/cpu -r requirements.txt

COPY worker-core/ .
# Digital-twin physics, used to simulate the healthy baseline the models are trained on
COPY telemetry-producer/physics_models.py .

CMD ["python", "-u", "worker.py"]
