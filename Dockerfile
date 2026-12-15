FROM python:3.12-slim

WORKDIR /app
COPY . /app

# 数据库放在挂载的 /data（不在镜像里，重新部署不丢）；时区按北京时间解析"明天""周五晚8点"
ENV HOST=0.0.0.0 \
    PORT=8000 \
    TZ=Asia/Shanghai \
    DDL_DB_PATH=/data/champion_ddl.db \
    PYTHONDONTWRITEBYTECODE=1

# 不用 root 跑
RUN useradd -u 10001 -M -d /app meridian && mkdir -p /data && chown meridian /data
USER meridian

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=3)"
CMD ["python", "app.py"]
