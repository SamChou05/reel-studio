#!/usr/bin/env python3
"""Install or check the Mac runner's optional local audio dependencies."""
import argparse
import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

SUPPORT = Path.home() / 'Library/Application Support/Reel Studio'
MODELS = SUPPORT / 'models'
RUNTIME = SUPPORT / 'audio-runtime'
CAPTURE = Path(__file__).resolve().parents[1] / 'capture'
IMAGE = 'reel-studio-public-audio:local'
PYTHON = '3.12.11'
PACKAGES = {
    'ai-edge-litert': '2.1.5', 'numpy': '2.5.5', 'flatbuffers': '25.12.19',
    'protobuf': '7.36.2', 'backports.strenum': '1.2.8', 'tqdm': '4.70.1',
    'typing_extensions': '4.16.0',
}
FILES = {
    'yamnet.tflite': (
        'https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/yamnet.tflite',
        '4d8b4a53282dc83ef04e3e7dbc4fbc98082e34e44ed798e16c3a0cdd4c584faf',
    ),
    'ggml-base-q5_1.bin': (
        'https://huggingface.co/ggerganov/whisper.cpp/resolve/f281eb45af861ab5e5297d23694b7d46e090c02c/ggml-base-q5_1.bin',
        '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898',
    ),
}


def digest(path):
    sha = hashlib.sha256()
    with path.open('rb') as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b''):
            sha.update(chunk)
    return sha.hexdigest()


def model_files(check):
    if not check:
        MODELS.mkdir(parents=True, exist_ok=True, mode=0o700)
    for name, (url, expected) in FILES.items():
        dest = MODELS / name
        if dest.is_file() and digest(dest) == expected:
            continue
        if check:
            raise RuntimeError('Missing model or SHA-256 mismatch: ' + str(dest))
        with tempfile.NamedTemporaryFile(dir=MODELS, delete=False) as output:
            temp = Path(output.name)
        try:
            subprocess.run(['curl', '--fail', '--show-error', '--location', '--retry', '2',
                            '--proto', '=https', '--proto-redir', '=https', '-o', str(temp), url], check=True)
            if digest(temp) != expected:
                raise RuntimeError('Downloaded model failed SHA-256 verification: ' + name)
            temp.replace(dest)
        finally:
            temp.unlink(missing_ok=True)


VALIDATE = """
import importlib.metadata as metadata, json, platform, sys, zipfile
from ai_edge_litert.interpreter import Interpreter
import numpy as np
assert platform.python_version() == sys.argv[1]
assert all(metadata.version(k)==v for k,v in json.loads(sys.argv[2]).items())
engine=Interpreter(model_path=sys.argv[3])
engine.allocate_tensors()
entry=engine.get_input_details()[0]
engine.set_tensor(entry['index'], np.zeros(entry['shape'],dtype=entry['dtype']))
engine.invoke()
with zipfile.ZipFile(sys.argv[3]) as model:
    labels=model.read('yamnet_label_list.txt').decode().splitlines()
assert len(labels) == engine.get_tensor(engine.get_output_details()[0]['index']).size
"""


def valid_runtime(path):
    python = path / 'bin/python'
    return python.is_file() and subprocess.run(
        [str(python), '-I', '-B', '-c', VALIDATE, PYTHON, json.dumps(PACKAGES), str(MODELS / 'yamnet.tflite')],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    ).returncode == 0


def install_runtime(check):
    if valid_runtime(RUNTIME):
        return
    if check:
        raise RuntimeError('The pinned local Python runtime or YAMNet smoke check failed.')
    versions = SUPPORT / 'audio-runtimes'
    versions.mkdir(parents=True, exist_ok=True, mode=0o700)
    env = Path(tempfile.mkdtemp(prefix='litert-', dir=versions))
    try:
        python = shutil.which('python3.12')
        if python and subprocess.check_output([python, '-c', 'import platform;print(platform.python_version())'], text=True).strip() == PYTHON:
            subprocess.run([python, '-m', 'venv', str(env)], check=True)
        else:
            uv = shutil.which('uv')
            if not uv:
                raise RuntimeError('Install uv or make Python ' + PYTHON + ' available as python3.12.')
            subprocess.run([uv, 'venv', '--seed', '--python', PYTHON, str(env)], check=True)
        subprocess.run([str(env / 'bin/python'), '-m', 'pip', 'install', '--disable-pip-version-check',
                        '--only-binary=:all:', *[k + '==' + v for k, v in PACKAGES.items()]], check=True)
        if not valid_runtime(env):
            raise RuntimeError('The new runtime could not run YAMNet.')
        # Venv entry points use absolute paths, so keep the verified environment in place.
        with tempfile.TemporaryDirectory(dir=SUPPORT) as stage:
            link = Path(stage) / 'runtime'
            link.symlink_to(env, target_is_directory=True)
            if RUNTIME.is_dir() and not RUNTIME.is_symlink():
                backup = versions / ('previous-' + env.name)
                RUNTIME.rename(backup)
                try:
                    link.replace(RUNTIME)
                except Exception:
                    backup.rename(RUNTIME)
                    raise
            else:
                link.replace(RUNTIME)
    except Exception:
        shutil.rmtree(env, ignore_errors=True)
        raise


def check_whisper(binary):
    with tempfile.TemporaryDirectory(prefix='reel-audio-check-') as scratch:
        source = Path(scratch) / 'silence.wav'
        target = Path(scratch) / 'result'
        with wave.open(str(source), 'wb') as stream:
            stream.setparams((1, 2, 16000, 0, 'NONE', 'not compressed'))
            stream.writeframes(bytes(32000))
        subprocess.run([binary, '-m', str(MODELS / 'ggml-base-q5_1.bin'), '-f', str(source),
                        '-oj', '-of', str(target), '-ng', '-np', '-t', '2', '-l', 'en'],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=90)
        if not isinstance(json.loads(target.with_suffix('.json').read_text()).get('transcription'), list):
            raise RuntimeError('The whisper-cli smoke check did not produce a transcription result.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='check installed components without downloading or building')
    parser.add_argument('--local-only', action='store_true', help='skip the Docker public-player image')
    args = parser.parse_args()
    os.umask(0o077)
    if platform.system() != 'Darwin' or platform.machine() != 'arm64':
        raise RuntimeError('The pinned macOS LiteRT wheel requires native Apple Silicon.')
    whisper = shutil.which('whisper-cli')
    if not whisper:
        raise RuntimeError('Install whisper.cpp so whisper-cli is on PATH.')
    model_files(args.check)
    install_runtime(args.check)
    check_whisper(whisper)
    if not args.local_only:
        docker = os.environ.get('REEL_DOCKER_BIN', '/usr/local/bin/docker')
        if not os.path.isfile(docker):
            raise RuntimeError('Install Docker Desktop or set REEL_DOCKER_BIN to its CLI.')
        if not args.check:
            subprocess.run([docker, 'build', '--tag', IMAGE, str(CAPTURE)], check=True)
        subprocess.run([docker, 'run', '--rm', '--pull=never', '--network=none', '--read-only',
                        '--cap-drop=ALL', '--security-opt', 'no-new-privileges', '--entrypoint=node', IMAGE,
                        '-e', "if(process.getuid()===0)process.exit(1);require.resolve('playwright-core');for(const f of ['/usr/bin/chromium','/usr/bin/pulseaudio','./player.mjs'])require('fs').accessSync(f)"], check=True)
    print('Verified both model checksums, pinned Python/LiteRT, YAMNet inference, and local Whisper decoding.'
          + ('' if args.local_only else ' Public-audio sandbox passed.'))


if __name__ == '__main__':
    try:
        main()
    except (RuntimeError, OSError, ValueError, subprocess.SubprocessError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
