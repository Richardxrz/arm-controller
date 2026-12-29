"""本机服务地址、运行状态与进程退出。只由本目录的启动器管理它启动的实例。"""
import json
import os
from pathlib import Path
import secrets
import socket
import sys
from http.server import ThreadingHTTPServer

HOST = "127.0.0.1"
PC = Path(__file__).resolve().parents[1]
ROOT = PC.parent if PC.name == "pc" and (PC.parent / "firmware").is_dir() else PC
if getattr(sys, "frozen", False):
    ROOT = Path(sys.executable).resolve().parent
RUN = ROOT / "run"
STATE = RUN / "instance.json"


class LocalService(ThreadingHTTPServer):
    allow_reuse_address = os.name != "nt"
    request_queue_size = 32

    def handle_error(self, request, client_address):
        # 浏览器切换页面会主动关闭 SSE 与预连接套接字。
        if not isinstance(sys.exc_info()[1], (ConnectionError, TimeoutError)):
            super().handle_error(request, client_address)

    def server_bind(self):
        if os.name == "nt":
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()

    @classmethod
    def bind_port(cls, port, handler):
        for p in ([port] if port else [8765, 18765, 0]):
            try:
                return cls((HOST, p), handler)
            except OSError:
                if port or not p:
                    raise

    def __init__(self, address, handler):
        super().__init__(address, handler)
        self.managed = os.environ.get("ARM_CLIENT_MANAGED") == "1"
        self.info = dict(app="ArmClient", instance=secrets.token_hex(12),
                         port=self.server_port, pid=os.getpid())
        self.stop_token = secrets.token_hex(32) if self.managed else ""

    def publish(self):
        if self.managed:
            RUN.mkdir(mode=0o700, exist_ok=True)
            temp = STATE.with_suffix(".tmp")
            with temp.open("w", encoding="utf-8") as f:
                if os.name != "nt":
                    os.fchmod(f.fileno(), 0o600)
                json.dump(dict(self.info, token=self.stop_token), f)
            temp.replace(STATE)

    def forget(self):
        if self.managed and STATE.exists():
            try:
                state = json.loads(STATE.read_text(encoding="utf-8"))
                if state.get("instance") == self.info["instance"]:
                    STATE.unlink(missing_ok=True)
            except (OSError, ValueError):
                pass

    def accepts_host(self, value):
        return value in {f"{HOST}:{self.server_port}", f"localhost:{self.server_port}"}

    def can_stop(self, value):
        return self.managed and value.isascii() and secrets.compare_digest(self.stop_token, value)
