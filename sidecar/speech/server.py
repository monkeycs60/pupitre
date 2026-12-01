# /// script
# requires-python = ">=3.12,<3.15"
# dependencies = [
#     "numpy==2.5.5",
#     "num2words==0.5.14",
#     "onnxruntime==1.32.0",
#     "piper-tts==1.8.0",
#     "ptts==0.8.0",
# ]
# ///
import argparse
import io
import json
import sys
import threading
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import tts  # noqa: E402

LOCK = threading.Lock()
VOICES = ("phonon", "piper")
READY = threading.Event()


def warm_up() -> None:
    try:
        tts.ensure_models(VOICES)
        for voice in VOICES:
            with LOCK:
                tts.synthesize("Bonjour.", voice)
    finally:
        READY.set()


def wav_bytes(pcm: bytes, rate: int) -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as output:
        output.setnchannels(1)
        output.setsampwidth(2)
        output.setframerate(rate)
        output.writeframes(pcm)
    return buffer.getvalue()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:
        return

    def reply(self, status: int, body: bytes, content_type: str) -> None:
        self.send_response(status)
        self.send_header("content-type", content_type)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path != "/health":
            self.reply(404, b"{}", "application/json")
            return
        status = 200 if READY.is_set() else 503
        self.reply(status, json.dumps({"ready": READY.is_set(), "voices": list(VOICES)}).encode(), "application/json")

    def do_POST(self) -> None:
        if self.path != "/speak":
            self.reply(404, b"{}", "application/json")
            return
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("content-length", "0"))) or b"{}")
            text = str(body.get("text", "")).strip()
            voice = str(body.get("voice", "phonon"))
            if not text or voice not in VOICES:
                self.reply(400, b'{"error":"texte ou voix invalide"}', "application/json")
                return
            with LOCK:
                pcm, rate = tts.synthesize(text, voice)
            self.reply(200, wav_bytes(pcm, rate), "audio/wav")
        except Exception as error:
            self.reply(500, json.dumps({"error": str(error)}).encode(), "application/json")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=4833)
    args = parser.parse_args()
    threading.Thread(target=warm_up, daemon=True).start()
    ThreadingHTTPServer(("127.0.0.1", args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
