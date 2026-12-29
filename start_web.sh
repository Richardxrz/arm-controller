#!/bin/bash
# 机械臂客户端（Web 版）一键启动 / 关闭
#   ./start_web.sh          后台起 host.py + 打开浏览器
#   ./start_web.sh --stop   只关闭
# 需要：python3 + pyserial（pip install pyserial）
set -u

ROOT="$(cd "$(dirname "$0")" && pwd)"
PORT=8765
PY="${PYTHON:-python3}"          # 可用 PYTHON=/path/to/python3 ./start_web.sh 覆盖

if [ "${1:-}" = "--stop" ]; then
  pkill -f "client_web/host.py" 2>/dev/null && echo "已关闭客户端" || echo "客户端没在跑"
  exit 0
fi

if curl -s -m 1 -o /dev/null "http://127.0.0.1:$PORT/api/state"; then
  echo "已在运行 → 直接打开页面"; open "http://127.0.0.1:$PORT" 2>/dev/null; exit 0
fi

pkill -f "client_web/host.py" 2>/dev/null
sleep 0.3
cd "$ROOT" || exit 1
nohup "$PY" client_web/host.py > /tmp/arm_client.log 2>&1 &

for _ in $(seq 1 40); do
  if curl -s -m 1 -o /dev/null "http://127.0.0.1:$PORT/api/state"; then
    echo "已启动：http://127.0.0.1:$PORT"
    open "http://127.0.0.1:$PORT" 2>/dev/null
    exit 0
  fi
  sleep 0.15
done
echo "启动失败，看日志：/tmp/arm_client.log"; tail -20 /tmp/arm_client.log; exit 1
