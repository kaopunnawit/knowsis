"""Knowsis Companion command line: check this machine, transcribe a lecture."""

from __future__ import annotations

import argparse
import sys
import tempfile
from pathlib import Path

from . import hardware
from .asr import BACKENDS, AsrOptions, no_backend, resolve_backend, transcribe, whisper_cpp_variants
from .models import DEFAULT_PROMPT
from .transcript import to_json, to_srt, to_txt


def doctor() -> int:
    print("GPUs:", ", ".join(hardware.gpu_names()) or "(none detected)")
    ok, why = hardware.cuda_status()
    print(f"faster-whisper CUDA: {'OK' if ok else 'not available - ' + why}")
    print("whisper.cpp builds installed:", ", ".join(whisper_cpp_variants()) or "(none)")
    print("auto backend ->", resolve_backend("auto") or no_backend())
    return 0


def run_transcribe(args: argparse.Namespace) -> int:
    from .audio import extract_wav  # needs PyAV; imported here so `doctor` works without it

    if resolve_backend(args.backend) is None:
        raise SystemExit(no_backend())
    src = Path(args.input)
    out = Path(args.out) / src.stem
    out.mkdir(parents=True, exist_ok=True)
    opts = AsrOptions(backend=args.backend, model=args.model, language=args.language, prompt=args.prompt,
                      beam_size=args.beam_size)

    def progress(fraction: float, message: str) -> None:
        print(f"{fraction:5.0%}  {message}", file=sys.stderr)

    with tempfile.TemporaryDirectory(prefix="knowsis-companion-") as tmp:
        wav = Path(tmp) / "audio.wav"
        progress(0.0, "Extracting audio")
        extract_wav(src, wav)
        segments, backend = transcribe(wav, opts, progress)

    meta = {"source": src.name, "backend": backend, "model": args.model, "language": args.language}
    (out / "transcript.json").write_text(to_json(segments, meta), encoding="utf-8")
    (out / "transcript.srt").write_text(to_srt(segments), encoding="utf-8")
    (out / "transcript.txt").write_text(to_txt(segments), encoding="utf-8")
    print(out)
    return 0


def main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")

    parser = argparse.ArgumentParser(prog="knowsis-companion", description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("doctor", help="show detected GPUs and usable speech-to-text backends")
    s = commands.add_parser("serve", help="serve the local API that Knowsis Studio uses (the Knowsis App)")
    s.add_argument("--port", type=int, default=8780)
    s.add_argument("--studio", type=Path, help="a built Knowsis Studio to serve at / (pnpm build:app makes apps/web/dist-app)")
    t = commands.add_parser("transcribe", help="transcribe a video or audio file into JSON, SRT and text")
    t.add_argument("input", help="video or audio file")
    t.add_argument("--backend", default="auto", choices=list(BACKENDS))
    t.add_argument("--model", default="large-v3", help="model preset, Hugging Face id, or ggml .bin path")
    t.add_argument("--language", default="th", help="Whisper language code, or 'auto'")
    t.add_argument("--prompt", default=DEFAULT_PROMPT, help="subject and key terms, ideally from the lecture's handout")
    t.add_argument("--beam-size", type=int, default=5)
    t.add_argument("--out", default="outputs", help="folder for the results")

    args = parser.parse_args(argv)
    if args.command == "serve":
        from .server import serve

        serve(port=args.port, studio=args.studio)
        return 0
    return doctor() if args.command == "doctor" else run_transcribe(args)
