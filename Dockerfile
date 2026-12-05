# The server in a container: the optional third way to run it (README, "Option C").
# Built on the user's computer; models and data live in volumes, not in the image.
FROM python:3.13-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1

# Shared libraries that OpenCV and Paddle load, missing from the slim image.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 libgomp1 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
# CPU-only PyTorch first: the ordinary index would pull in gigabytes of CUDA libraries.
RUN pip install torch==2.15.0 --index-url https://download.pytorch.org/whl/cpu \
 && pip install -r requirements.txt

COPY backend/ backend/
# The two folders must exist and belong to the user, so that new volumes mounted on them do too.
RUN useradd --create-home --uid 1000 act \
 && mkdir -p models data \
 && chown act:act models data
USER act

# 0.0.0.0 is inside the container only; compose.yaml publishes the port on 127.0.0.1.
ENV ACT_HOST=0.0.0.0 ACT_PORT=8000 PADDLE_PDX_CACHE_HOME=/app/models/paddlex
EXPOSE 8000
CMD ["python", "-m", "backend.serve"]
