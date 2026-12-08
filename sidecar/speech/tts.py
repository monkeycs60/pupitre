from __future__ import annotations

import hashlib
import json
import os
import re
import struct
import threading
import urllib.request
from collections.abc import Iterable, Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from num2words import num2words

MODELS_DIR = Path.home() / ".local/share/pupitre-speech/models"
VOICES = ("phonon", "piper", "pocket")

PHONON_DIR = MODELS_DIR / "phonon-40m-fr"
PHONON_VOICE = "Noémie"
PHONON_THREADS = 4
# Le dépôt Hugging Face gradium/phonon-40m-fr est restreint (jeton HF requis) : les mêmes
# fichiers sont repris du registre Ollama, public, où chaque tenseur est un petit safetensors.
PHONON_REGISTRY = "https://registry.ollama.ai/v2/library/phonon"
PHONON_TAG = "40m-fr"
PHONON_MANIFEST_SHA256 = "eef1ed69574aeab7b98f29b9808bb3a75c9644adfb53533df669ce57c5723756"

PIPER_DIR = MODELS_DIR / "piper"
PIPER_MODEL = "fr_FR-siwis-medium"
PIPER_REVISION = "670c4b326e8dfbdbbe6c14a9c5f56d4bb93dcd05"

POCKET_DIR = MODELS_DIR / "pocket-french"
POCKET_LANGUAGE = "french"
POCKET_VOICE = "estelle"

_models: dict[str, object] = {}
_load_lock = threading.Lock()
_voice_locks = {voice: threading.Lock() for voice in VOICES}


def ensure_models(voices: Iterable[str] = VOICES) -> None:
    for voice in voices:
        {"phonon": _ensure_phonon, "piper": _ensure_piper, "pocket": _ensure_pocket}[voice]()


def load(voice: str) -> None:
    _model(voice)


def sample_rate(voice: str) -> int:
    model = _model(voice)
    if voice == "phonon":
        return model.sample_rate
    if voice == "piper":
        return model.config.sample_rate
    return model[0].sample_rate


def stream(text: str, voice: str) -> Iterator[bytes]:
    model = _model(voice)
    text = _normalize(text, voice)
    with _voice_locks[voice]:
        if voice == "phonon":
            with model.stream(text) as audio:
                for chunk in audio:
                    yield _pcm16(chunk)
        elif voice == "piper":
            for chunk in model.synthesize(text):
                yield chunk.audio_int16_bytes
        else:
            pocket, state = model
            for chunk in pocket.generate_audio_stream(state, text):
                yield _pcm16(chunk.numpy())


def synthesize(text: str, voice: str) -> tuple[bytes, int]:
    return b"".join(stream(text, voice)), sample_rate(voice)


def _normalize(text: str, voice: str) -> str:
    text = re.sub(r"(\d+(?:,\d+)?)\s*/\s*(\d+)", r"\1 sur \2", text)
    text = re.sub(r"\b(\d{1,2}) ?h ?(\d{2})\b", r"\1 heures \2", text)
    text = re.sub(r"\b(\d{1,2}) ?h\b", r"\1 heures", text)
    if voice != "pocket":
        return text
    text = re.sub(r"(?<=\d)[ \u00a0\u202f](?=\d{3}\b)", "", text)
    text = re.sub(r"(\d+),(\d{2}) ?€", r"\1 euros \2", text)
    text = text.replace("€", " euros").replace("%", " pour cent")
    text = re.sub(r"\b(\d+)(?:er|re|e|ème)\b", lambda m: num2words(int(m[1]), lang="fr", to="ordinal"), text)
    text = re.sub(r"(\d+),(\d+)", r"\1 virgule \2", text)
    return re.sub(r"\d+", lambda m: num2words(int(m[0]), lang="fr"), text)


def _model(voice: str):
    if voice not in VOICES:
        raise ValueError(f"voix inconnue : {voice!r} (attendu : {', '.join(VOICES)})")
    with _load_lock:
        if voice not in _models:
            ensure_models([voice])
            _models[voice] = {"phonon": _load_phonon, "piper": _load_piper, "pocket": _load_pocket}[voice]()
        return _models[voice]


def _load_phonon():
    import ptts

    ptts.set_num_threads(PHONON_THREADS)
    return ptts.TTS(str(PHONON_DIR), lang="fr", quant="q8", voice=PHONON_VOICE)


def _load_piper():
    from piper import PiperVoice

    return PiperVoice.load(PIPER_DIR / f"{PIPER_MODEL}.onnx")


def _load_pocket():
    from pocket_tts import TTSModel

    model = TTSModel.load_model(config=str(POCKET_DIR / f"{POCKET_LANGUAGE}.yaml"), quantize=True)
    return model, model.get_state_for_audio_prompt(str(POCKET_DIR / f"{POCKET_VOICE}.safetensors"))


def _pcm16(samples: np.ndarray) -> bytes:
    return (np.clip(samples, -1.0, 1.0) * 32767.0).astype("<i2").tobytes()


def _download(url: str, dest: Path) -> bytes:
    with urllib.request.urlopen(url, timeout=120) as response:
        data = response.read()
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".part")
    tmp.write_bytes(data)
    tmp.replace(dest)
    return data


def _ensure_piper() -> None:
    locale, speaker, quality = PIPER_MODEL.split("-")
    base = f"https://huggingface.co/rhasspy/piper-voices/resolve/{PIPER_REVISION}/{locale[:2]}/{locale}/{speaker}/{quality}"
    for name in (f"{PIPER_MODEL}.onnx", f"{PIPER_MODEL}.onnx.json"):
        if not (PIPER_DIR / name).exists():
            _download(f"{base}/{name}", PIPER_DIR / name)


def _ensure_pocket() -> None:
    config = POCKET_DIR / f"{POCKET_LANGUAGE}.yaml"
    if config.exists():
        return
    from pocket_tts.models.tts_model import CONFIGS_DIR
    from pocket_tts.utils.utils import get_predefined_voice

    text = (CONFIGS_DIR / f"{POCKET_LANGUAGE}.yaml").read_text()
    weights = re.search(r"^weights_path_without_voice_cloning: (\S+)$", text, re.M).group(1)
    tokenizer = re.search(r"^\s*tokenizer_path: (\S+)$", text, re.M).group(1)
    files = {
        weights: POCKET_DIR / "model.safetensors",
        tokenizer: POCKET_DIR / "tokenizer.json",
        get_predefined_voice(POCKET_LANGUAGE, POCKET_VOICE): POCKET_DIR / f"{POCKET_VOICE}.safetensors",
    }
    for source, dest in files.items():
        if not dest.exists():
            _download(_hf_url(source), dest)
    text = re.sub(r"^weights_path(_without_voice_cloning)?: .*\n", "", text, flags=re.M)
    text = text.replace(tokenizer, str(files[tokenizer]))
    config.write_text(f"weights_path: {files[weights]}\n{text}")


def _hf_url(source: str) -> str:
    path, revision = source.removeprefix("hf://").rsplit("@", 1)
    owner, repo, filename = path.split("/", 2)
    return f"https://huggingface.co/{owner}/{repo}/resolve/{revision}/{filename}"


def _ensure_phonon() -> None:
    if (PHONON_DIR / "model.safetensors").exists():
        return
    request = urllib.request.Request(
        f"{PHONON_REGISTRY}/manifests/{PHONON_TAG}",
        headers={"Accept": "application/vnd.docker.distribution.manifest.v2+json"},
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        raw = response.read()
    if hashlib.sha256(raw).hexdigest() != PHONON_MANIFEST_SHA256:
        raise RuntimeError(f"le manifeste Ollama phonon:{PHONON_TAG} a changé, vérifier puis mettre à jour PHONON_MANIFEST_SHA256")
    staging = PHONON_DIR / ".download"
    layers = json.loads(raw)["layers"]
    with ThreadPoolExecutor(8) as pool:
        blobs = list(pool.map(lambda layer: _phonon_blob(layer["digest"].removeprefix("sha256:"), staging), layers))
    tensors: dict[str, tuple[str, list[int], bytes]] = {}
    for layer, data in zip(layers, blobs):
        if layer["mediaType"].endswith(".tensor"):
            tensors.update(_read_safetensors(data))
        elif layer["mediaType"].endswith(".json"):
            (PHONON_DIR / Path(layer["name"]).name).write_bytes(data)
        elif layer["mediaType"].endswith(".license"):
            (PHONON_DIR / f"LICENSE-{layer['digest'][7:19]}").write_bytes(data)
    voices = {name.removeprefix("voices."): t for name, t in tensors.items() if name.startswith("voices.")}
    for name, tensor in voices.items():
        dest = PHONON_DIR / "default-voice.safetensors" if name == "default" else PHONON_DIR / "voices" / f"{name}.safetensors"
        _write_safetensors(dest, {"speaker_wavs": tensor})
    _write_safetensors(PHONON_DIR / "model.safetensors", {k: t for k, t in tensors.items() if not k.startswith("voices.")})
    for blob in staging.iterdir():
        blob.unlink()
    staging.rmdir()


def _phonon_blob(digest: str, staging: Path) -> bytes:
    blob = staging / digest
    data = blob.read_bytes() if blob.exists() else _download(f"{PHONON_REGISTRY}/blobs/sha256:{digest}", blob)
    if hashlib.sha256(data).hexdigest() != digest:
        blob.unlink()
        raise RuntimeError(f"blob Ollama corrompu : {digest}")
    return data


def _read_safetensors(data: bytes) -> dict[str, tuple[str, list[int], bytes]]:
    size = struct.unpack("<Q", data[:8])[0]
    header = json.loads(data[8 : 8 + size])
    body = data[8 + size :]
    return {
        name: (info["dtype"], info["shape"], body[info["data_offsets"][0] : info["data_offsets"][1]])
        for name, info in header.items()
        if name != "__metadata__"
    }


def _write_safetensors(dest: Path, tensors: dict[str, tuple[str, list[int], bytes]]) -> None:
    header, offset = {}, 0
    for name in sorted(tensors):
        dtype, shape, data = tensors[name]
        header[name] = {"dtype": dtype, "shape": shape, "data_offsets": [offset, offset + len(data)]}
        offset += len(data)
    encoded = json.dumps(header, ensure_ascii=False, separators=(",", ":")).encode()
    encoded += b" " * (-len(encoded) % 8)
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".part")
    with open(tmp, "wb") as f:
        f.write(struct.pack("<Q", len(encoded)))
        f.write(encoded)
        for name in sorted(tensors):
            f.write(tensors[name][2])
    os.replace(tmp, dest)
