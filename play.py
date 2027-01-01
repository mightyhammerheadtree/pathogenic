"""Reassemble the local pack with Python 3 and optionally serve it over loopback."""
import argparse
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import tempfile
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
BLOCK = 1024 * 1024


def verify_file(path, size, expected):
    if path.stat().st_size != size:
        raise ValueError("Unexpected size: " + path.name)
    digest = hashlib.sha256()
    with path.open("rb") as src:
        for block in iter(lambda: src.read(BLOCK), b""):
            digest.update(block)
    if digest.hexdigest() != expected:
        raise ValueError("Checksum mismatch: " + path.name)


def assemble(root):
    info = json.loads((root / "pack.json").read_text(encoding="utf-8"))
    target = root / "index.pck"
    if target.exists():
        verify_file(target, info["bytes"], info["sha256"])
        return target
    combined = hashlib.sha256()
    partial = None
    try:
        with tempfile.NamedTemporaryFile(dir=root, suffix=".partial", delete=False) as dst:
            partial = Path(dst.name)
            for number, item in enumerate(info["parts"], 1):
                part = root / "parts" / ("index.pck.%03d" % number)
                digest = hashlib.sha256()
                if part.stat().st_size != item["bytes"]:
                    raise ValueError("Unexpected size: " + part.name)
                with part.open("rb") as src:
                    for block in iter(lambda: src.read(BLOCK), b""):
                        digest.update(block)
                        combined.update(block)
                        dst.write(block)
                if digest.hexdigest() != item["sha256"]:
                    raise ValueError("Checksum mismatch: " + part.name)
            if dst.tell() != info["bytes"] or combined.hexdigest() != info["sha256"]:
                raise ValueError("Reassembled pack failed verification")
        if target.exists():
            raise FileExistsError(target)
        partial.rename(target)
        return target
    finally:
        if partial is not None and partial.exists():
            partial.unlink()


MIME = {".html": "text/html; charset=utf-8", ".js": "text/javascript",
        ".json": "application/json", ".wasm": "application/wasm",
        ".pck": "application/octet-stream", ".mp4": "video/mp4"}


def mime_type(path):
    if path.parent.name == "parts" and re.fullmatch(r"index\.pck\.\d{3}", path.name):
        return "application/octet-stream"
    return MIME.get(path.suffix)


class Player(BaseHTTPRequestHandler):
    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if self.headers.get("Host") != self.server.local_address:
            return self.send_error(403)
        name = urlsplit(self.path).path[1:] or "index.html"
        if not re.fullmatch(r"(?:(?:media|parts)/)?[\w.-]+", name):
            return self.send_error(404)
        path = (ROOT / name).resolve()
        content_type = mime_type(path)
        if ROOT not in path.parents or content_type is None or not path.is_file():
            return self.send_error(404)
        size = path.stat().st_size
        start, end = 0, size - 1
        match = re.fullmatch(r"bytes=(\d+)-(\d*)", self.headers.get("Range", ""))
        if match:
            start, end = int(match[1]), min(end, int(match[2] or end))
            if start > end:
                self.send_response(416)
                self.send_header("Content-Range", "bytes */%d" % size)
                self.end_headers()
                return
        self.send_response(206 if match else 200)
        if match:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", "default-src 'self'; connect-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        if self.command == "HEAD":
            return
        try:
            with path.open("rb") as src:
                src.seek(start)
                remaining = end - start + 1
                while remaining:
                    data = src.read(min(BLOCK, remaining))
                    if not data:
                        break
                    self.wfile.write(data)
                    remaining -= len(data)
        except ConnectionError:
            pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assemble-only", action="store_true")
    parser.add_argument("--no-assemble", action="store_true",
                        help="Serve the parts directly; the browser reassembles index.pck in memory.")
    parser.add_argument("--port", type=int, default=8138)
    args = parser.parse_args()
    try:
        if not args.no_assemble:
            print("Checking game pack...", flush=True)
            print("Verified", assemble(ROOT), flush=True)
        if not args.assemble_only:
            with ThreadingHTTPServer(("127.0.0.1", args.port), Player) as server:
                server.local_address = "127.0.0.1:%d" % server.server_port
                print("Open http://" + server.local_address + "/ in your browser. Ctrl+C stops the server.", flush=True)
                server.serve_forever()
    except KeyboardInterrupt:
        pass
    except (OSError, ValueError, KeyError) as exc:
        raise SystemExit(str(exc))
