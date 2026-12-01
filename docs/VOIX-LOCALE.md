# Voix en différé : transcription et voix locales

Le moteur vocal « Différé » écoute en continu, transcrit chaque morceau de parole sur la machine, confie la réplique à un agent Claude du projet Maison, puis lit sa réponse. Le sidecar lance lui-même deux serveurs locaux au premier besoin et les laisse tourner pour les sidecars suivants (dev et stable les partagent) :

| Service | Port | Rôle |
|---|---|---|
| `whisper-server` (whisper.cpp) | 4832 | Transcription française, Whisper large-v3-turbo |
| `server.py` (`uv run --script`) | 4833 | Voix Phonon et Piper |

La voix Google passe par l'API Gemini avec la clé des réglages.

Tout vit dans `~/.local/share/pupitre-speech` (`PUPITRE_SPEECH_DIR` pour un autre dossier). Les journaux sont dans `logs/`, les modèles dans `models/`.

## Installation sur une nouvelle machine

```bash
sudo apt-get install -y cmake g++ libvulkan-dev glslc spirv-headers glslang-tools
cd ~/.local/share/pupitre-speech
git clone --depth 1 https://github.com/ggml-org/whisper.cpp.git
cmake -S whisper.cpp -B whisper.cpp/build -DGGML_VULKAN=ON -DGGML_NATIVE=ON -DCMAKE_BUILD_TYPE=Release
cmake --build whisper.cpp/build -j 8 --target whisper-server
mkdir -p models/whisper
curl -L -o models/whisper/ggml-large-v3-turbo-q8_0.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q8_0.bin
```

Sans carte graphique Vulkan, la compilation sans `-DGGML_VULKAN=ON` fonctionne, mais chaque morceau prend de 10 à 30 s sur le processeur. Les voix locales téléchargent leurs modèles au premier lancement de `server.py` ; il faut seulement `uv`.

## Arrêter les serveurs

```bash
pkill -f "[w]hisper-server -m"
pkill -f "[p]upitre-speech/runtime/server.py"
```
