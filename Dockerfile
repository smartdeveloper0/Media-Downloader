FROM python:3.10-slim

# Install FFMPEG securely natively
RUN apt-get update && apt-get install -y ffmpeg

WORKDIR /app

# Install Python packages
COPY requirements.txt .
RUN pip install -r requirements.txt

# Copy our backend files
COPY . .

# Expose the API port
EXPOSE 5000

# Start the high-performance Gunicorn server
CMD ["gunicorn", "--bind", "0.0.0.0:5000", "app:app", "--timeout", "300"]
