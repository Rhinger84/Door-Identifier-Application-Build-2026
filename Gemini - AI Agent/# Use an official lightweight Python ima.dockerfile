# Use an official lightweight Python image
FROM python:3.10-slim

# Set working directory inside the container
WORKDIR /app

# Prevent Python from writing pyc files to disc
ENV PYTHONDONTWRITEBYTECODE=1
# Prevent Python from buffering stdout and stderr (helps with real-time logs)
ENV PYTHONUNBUFFERED=1

# Install system dependencies (needed for some ML libraries)
RUN apt-get update && apt-get install -y \
    build-essential \
    libhdf5-dev \
    && rm -rf /var/lib/apt/lists/*

# Copy requirements first to leverage Docker cache
COPY requirements.txt .

# Install Python dependencies
RUN pip install --no-cache-dir -r requirements.txt

# Copy the rest of the application code
COPY . .

# Create directories for caching data (must match script)
RUN mkdir -p /app/model_cache /app/data_cache

# SECURITY: We do NOT copy the serviceAccountKey.json here.
# It should be mounted as a secret at runtime or passed as an ENV variable.
# However, for local testing, if you must include it, uncomment the line below:
# COPY serviceAccountKey.json /app/serviceAccountKey.json

# Define the command to run the agent
CMD ["python", "firebase_agent.py"]