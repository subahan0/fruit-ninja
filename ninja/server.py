from __future__ import annotations

import base64
import hashlib
import json
import mimetypes
import os
import socket
import struct
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


ROOT = Path(__file__).parent.resolve()
PORT = int(os.environ.get("NINJA_PORT", "8765"))
GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

clients: set[socket.socket] = set()
clients_lock = threading.Lock()


class NinjaHandler(SimpleHTTPRequestHandler):
    server_version = "NinjaGyro/0.1"

    def translate_path(self, path: str) -> str:
        clean_path = path.split("?", 1)[0].split("#", 1)[0]
        if clean_path in ("", "/"):
            clean_path = "/index.html"
        return str((ROOT / clean_path.lstrip("/")).resolve())

    def end_headers(self) -> None:
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self) -> None:
        if self.headers.get("Upgrade", "").lower() == "websocket":
            self.handle_websocket()
            return
        super().do_GET()

    def guess_type(self, path: str) -> str:
        if path.endswith(".js"):
            return "text/javascript"
        if path.endswith(".css"):
            return "text/css"
        return mimetypes.guess_type(path)[0] or "application/octet-stream"

    def handle_websocket(self) -> None:
        key = self.headers.get("Sec-WebSocket-Key")
        if not key:
            self.send_error(400, "Missing WebSocket key")
            return

        accept = base64.b64encode(hashlib.sha1((key + GUID).encode()).digest()).decode()
        self.send_response_only(101, "Switching Protocols")
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", accept)
        self.end_headers()

        sock = self.connection
        with clients_lock:
            clients.add(sock)
        broadcast({"type": "peer-count", "count": len(clients)}, sender=None)

        try:
            while True:
                message = read_ws_text(sock)
                if message is None:
                    break
                try:
                    payload = json.loads(message)
                except json.JSONDecodeError:
                    continue
                broadcast(payload, sender=sock)
        except (ConnectionError, OSError):
            pass
        finally:
            with clients_lock:
                clients.discard(sock)
            broadcast({"type": "peer-count", "count": len(clients)}, sender=None)


def read_exact(sock: socket.socket, size: int) -> bytes:
    data = bytearray()
    while len(data) < size:
        chunk = sock.recv(size - len(data))
        if not chunk:
            raise ConnectionError("socket closed")
        data.extend(chunk)
    return bytes(data)


def read_ws_text(sock: socket.socket) -> str | None:
    header = read_exact(sock, 2)
    opcode = header[0] & 0x0F
    masked = header[1] & 0x80
    length = header[1] & 0x7F

    if opcode == 0x8:
        return None
    if length == 126:
        length = struct.unpack("!H", read_exact(sock, 2))[0]
    elif length == 127:
        length = struct.unpack("!Q", read_exact(sock, 8))[0]

    mask = read_exact(sock, 4) if masked else b"\x00\x00\x00\x00"
    data = bytearray(read_exact(sock, length))
    if masked:
        for i in range(length):
            data[i] ^= mask[i % 4]
    if opcode != 0x1:
        return ""
    return data.decode("utf-8", errors="ignore")


def make_ws_text(message: str) -> bytes:
    payload = message.encode("utf-8")
    length = len(payload)
    if length < 126:
        header = struct.pack("!BB", 0x81, length)
    elif length < 65536:
        header = struct.pack("!BBH", 0x81, 126, length)
    else:
        header = struct.pack("!BBQ", 0x81, 127, length)
    return header + payload


def broadcast(payload: dict, sender: socket.socket | None) -> None:
    message = make_ws_text(json.dumps(payload, separators=(",", ":")))
    stale: list[socket.socket] = []
    with clients_lock:
        targets = list(clients)
    for client in targets:
        if sender is not None and client is sender:
            continue
        try:
            client.sendall(message)
        except OSError:
            stale.append(client)
    if stale:
        with clients_lock:
            for client in stale:
                clients.discard(client)


class QuietThreadingServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


if __name__ == "__main__":
    os.chdir(ROOT)
    print(f"Fruit Gyro Ninja running at http://localhost:{PORT}")
    print(f"Phone controller page: http://localhost:{PORT}/controller.html")
    QuietThreadingServer(("", PORT), NinjaHandler).serve_forever()
