#!/usr/bin/env python3
"""Same-origin HTTP bridge for RustDesk peer online states.

hbbs answers OnlineRequest only on the native online port (rendezvous port
minus one) over its framed protobuf TCP protocol. Browsers cannot open that
connection, so the Web client calls this small loopback-only HTTP service and
it performs the OnlineRequest/OnlineResponse exchange with hbbs.
"""

from __future__ import annotations

import argparse
import ipaddress
import json
import re
import socket
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

MAX_IDS = 256
UPSTREAM_TIMEOUT_SECONDS = 2.5
ID_PATTERN = re.compile(r"^[0-9A-Za-z_-]{1,64}$")
ONLINE_REQUEST_FIELD = 23
ONLINE_RESPONSE_FIELD = 24


def _varint(value: int) -> bytes:
    if value < 0:
        raise ValueError("negative varint")
    out = bytearray()
    while value >= 0x80:
        out.append((value & 0x7F) | 0x80)
        value >>= 7
    out.append(value)
    return bytes(out)


def _read_varint(data: bytes, pos: int) -> tuple[int, int]:
    value = 0
    shift = 0
    while pos < len(data) and shift <= 63:
        byte = data[pos]
        pos += 1
        value |= (byte & 0x7F) << shift
        if not byte & 0x80:
            return value, pos
        shift += 7
    raise ValueError("invalid protobuf varint")


def _bytes_field(number: int, payload: bytes) -> bytes:
    return _varint((number << 3) | 2) + _varint(len(payload)) + payload


def _frame(payload: bytes) -> bytes:
    # hbb_common's BytesCodec header: low two bits encode header length - 1.
    size = len(payload)
    if size <= 0x3F:
        return bytes([size << 2]) + payload
    if size <= 0x3FFF:
        return ((size << 2) | 1).to_bytes(2, "little") + payload
    if size <= 0x3FFFFF:
        return ((size << 2) | 2).to_bytes(3, "little") + payload
    if size <= 0x3FFFFFFF:
        return ((size << 2) | 3).to_bytes(4, "little") + payload
    raise ValueError("online request is too large")


def _read_exact(sock: socket.socket, size: int) -> bytes:
    parts = []
    remaining = size
    while remaining > 0:
        chunk = sock.recv(remaining)
        if not chunk:
            raise ConnectionError("hbbs closed the online connection")
        parts.append(chunk)
        remaining -= len(chunk)
    return b"".join(parts)


def _read_frame(sock: socket.socket) -> bytes:
    first = _read_exact(sock, 1)[0]
    header_len = (first & 0x03) + 1
    header = first.to_bytes(1, "little") + (
        _read_exact(sock, header_len - 1) if header_len > 1 else b""
    )
    size = int.from_bytes(header, "little") >> 2
    return _read_exact(sock, size)


def _encode_online_request(ids: list[str]) -> bytes:
    request = b"".join(_bytes_field(2, peer.encode("utf-8")) for peer in ids)
    return _frame(_bytes_field(ONLINE_REQUEST_FIELD, request))


def _decode_online_states(message: bytes) -> bytes:
    def parse_response(payload: bytes) -> bytes:
        pos = 0
        states: bytes | None = None
        while pos < len(payload):
            tag, pos = _read_varint(payload, pos)
            field = tag >> 3
            wire = tag & 7
            if wire == 2:
                size, pos = _read_varint(payload, pos)
                if pos + size > len(payload):
                    raise ValueError("truncated online response")
                value = payload[pos : pos + size]
                pos += size
                if field == 1:
                    states = value
            elif wire == 0:
                _, pos = _read_varint(payload, pos)
            elif wire == 1:
                pos += 8
            elif wire == 5:
                pos += 4
            else:
                raise ValueError("unsupported online response wire type")
        if states is None:
            raise ValueError("online response has no states")
        return states

    pos = 0
    states: bytes | None = None
    while pos < len(message):
        tag, pos = _read_varint(message, pos)
        field = tag >> 3
        wire = tag & 7
        if wire == 2:
            size, pos = _read_varint(message, pos)
            if pos + size > len(message):
                raise ValueError("truncated rendezvous response")
            value = message[pos : pos + size]
            pos += size
            if field == ONLINE_RESPONSE_FIELD:
                states = parse_response(value)
        elif wire == 0:
            _, pos = _read_varint(message, pos)
        elif wire == 1:
            pos += 8
        elif wire == 5:
            pos += 4
        else:
            raise ValueError("unsupported rendezvous wire type")
    if states is None:
        raise ValueError("missing online response")
    return states


def query_online_states(
    ids: list[str], upstream_host: str, upstream_port: int
) -> tuple[list[str], list[str]]:
    with socket.create_connection(
        (upstream_host, upstream_port), timeout=UPSTREAM_TIMEOUT_SECONDS
    ) as sock:
        sock.settimeout(UPSTREAM_TIMEOUT_SECONDS)
        sock.sendall(_encode_online_request(ids))
        states = _decode_online_states(_read_frame(sock))
    required = (len(ids) + 7) // 8
    if len(states) < required:
        raise ValueError("short online response")
    onlines: list[str] = []
    offlines: list[str] = []
    for index, peer in enumerate(ids):
        if states[index // 8] & (0x80 >> (index % 8)):
            onlines.append(peer)
        else:
            offlines.append(peer)
    return onlines, offlines


def detect_local_ip() -> str:
    # Connecting a UDP socket selects the route's local address without
    # sending packets. hbbs treats loopback as an admin text-command port, so
    # the bridge must reach it through a non-loopback address.
    try:
        probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            probe.connect(("192.0.2.1", 9))
            host = probe.getsockname()[0]
            if host and not ipaddress.ip_address(host).is_loopback:
                return host
        finally:
            probe.close()
    except OSError:
        pass
    try:
        host = socket.gethostbyname(socket.gethostname())
        if host and not ipaddress.ip_address(host).is_loopback:
            return host
    except OSError:
        pass
    raise RuntimeError("cannot determine a non-loopback address for hbbs")


class OnlineBridgeHandler(BaseHTTPRequestHandler):
    server_version = "RustDeskWebOnline/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: object) -> None:
        # Default access logs include the query string (peer IDs); do not leak
        # them. Startup and upstream failures are logged separately.
        return

    def _json(self, status: int, payload: dict[str, object]) -> None:
        body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self) -> None:
        parsed = urlsplit(self.path)
        if parsed.path in ("/healthz", "/health"):
            self._json(200, {"ok": True})
            return
        if parsed.path not in ("/online", "/api/online"):
            self._json(404, {"error": "not found"})
            return
        raw_ids = ",".join(parse_qs(parsed.query).get("ids", []))
        ids: list[str] = []
        seen: set[str] = set()
        for item in raw_ids.split(","):
            peer = item.strip()
            if not peer:
                continue
            if not ID_PATTERN.fullmatch(peer):
                self._json(400, {"error": "invalid peer ID"})
                return
            if peer not in seen:
                seen.add(peer)
                ids.append(peer)
        if not ids:
            self._json(400, {"error": "missing peer IDs"})
            return
        if len(ids) > MAX_IDS:
            self._json(400, {"error": "too many peer IDs"})
            return
        try:
            onlines, offlines = query_online_states(
                ids, self.server.upstream_host, self.server.upstream_port  # type: ignore[attr-defined]
            )
        except Exception as error:
            print(
                f"online query failed: {type(error).__name__}: {error}",
                file=sys.stderr,
                flush=True,
            )
            self._json(502, {"error": "online query failed"})
            return
        self._json(200, {"onlines": onlines, "offlines": offlines})


class OnlineBridgeServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(
        self,
        address: tuple[str, int],
        upstream_host: str,
        upstream_port: int,
    ) -> None:
        super().__init__(address, OnlineBridgeHandler)
        self.upstream_host = upstream_host
        self.upstream_port = upstream_port


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--listen", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=21120)
    parser.add_argument("--upstream-host", default="auto")
    parser.add_argument("--upstream-port", type=int, default=21115)
    args = parser.parse_args()
    upstream_host = detect_local_ip() if args.upstream_host == "auto" else args.upstream_host
    server = OnlineBridgeServer(
        (args.listen, args.port), upstream_host, args.upstream_port
    )
    print(
        f"online bridge listening on {args.listen}:{args.port}; "
        f"hbbs online port {upstream_host}:{args.upstream_port}",
        flush=True,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
