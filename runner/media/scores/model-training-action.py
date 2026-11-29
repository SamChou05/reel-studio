"""Compose and render the native 28.12-second Star Catcher score (offline only).

Usage: python model-training-action.py GeneralUser-GS.sf2 tsf-library ffmpeg output.wav output.mid
Requires NumPy and Node.js. Download the bank and tsf.h at the revisions in the
companion asset license. Build the local sampler with a system C compiler:
    cc -O2 -shared -fPIC -x c -DTSF_IMPLEMENTATION tsf.h -o tsf.so
Pass tsf.so and the project FFmpeg executable to this offline recipe. The native
24 fps film timeline supplies the MIDI markers and the actual note positions.
"""

import ctypes as C
from dataclasses import dataclass
import json
import math
from pathlib import Path
import re
import struct
import subprocess
import sys
import tempfile
import wave

import numpy as np

RATE, FPS, DURATION = 48000, 24, 28.12
ROOT = Path(__file__).resolve().parents[3]
BANK, LIBRARY, FFMPEG, OUTPUT, MIDI = map(Path, sys.argv[1:])
script = "import {trainingTimeline} from './runner/media/model-training-timeline.mjs'; console.log(JSON.stringify(trainingTimeline({duration:28.12})))"
timeline = json.loads(
    subprocess.check_output(["node", "--input-type=module", "-e", script], cwd=ROOT)
)


def mark(event, index=0):
    return next(
        c["at"] for c in timeline["cues"] if c["event"] == event and c["index"] == index
    )


launch, miss, example, model = map(mark, ["launch", "miss", "example", "model"])
compare, adjust, retry = map(mark, ["compare", "adjust", "retry"])
train, check, rest, catch, win, loop = map(
    mark, ["iterate-predict", "test", "rest", "catch", "win", "loop"]
)

# The rhythm section follows one clock. The snare keeps its backbeat while the
# soloists anticipate or answer the picture, including actions between beats.
segments = [
    (0, launch, 0.5),
    (launch, miss, 2),
    (miss, compare, 12),
    (compare, retry, 11),
    (retry, train, 5),
]
for i in range(16):
    start = train + (check - train) * i / 16
    end = train + (check - train) * (i + 1) / 16
    bpm = 126 + 48 * (i + 0.5) / 16
    segments.append((start, end, (end - start) * bpm / 60))
segments.extend(
    [(check, rest, 3), (rest, catch, 1), (catch, loop, 4), (loop, DURATION, 1.55)]
)
beats = [0.0]
times = [0.0]
for start, end, count in segments:
    beats.append(beats[-1] + count)
    times.append(end)


def position(t):
    return float(np.interp(t, times, beats))


def seconds(beat):
    return float(np.interp(beat, beats, times))


@dataclass(frozen=True)
class Instrument:
    program: int
    pan: float
    title: str


# MIDI program numbers are zero based. The pulse voice only doubles a few attacks.
parts = {
    "drums": Instrument(8, 0.5, "Room kit"),
    "bass": Instrument(33, 0.5, "Finger bass"),
    "keys": Instrument(4, 0.68, "Electric piano"),
    "guitar": Instrument(28, 0.23, "Muted electric guitar"),
    "mallet": Instrument(11, 0.52, "Vibraphone · question"),
    "horn": Instrument(59, 0.38, "Muted trumpet · answer"),
    "pixel": Instrument(80, 0.64, "Pulse color"),
}


@dataclass
class Note:
    part: str
    at: float
    end: float
    key: int
    velocity: int
    label: str = ""


notes = []


def play(part, at, key, length, velocity, label=""):
    if at < 0 or at >= DURATION or rest <= at < catch:
        return
    end = min(at + length, DURATION, rest if at < rest else DURATION)
    if end - at < 0.007:
        return
    notes.append(Note(part, at, end, int(key), int(max(1, min(127, velocity))), label))


def by_beat(part, b, key, length, velocity):
    t = seconds(b)
    play(part, t, key, seconds(b + length) - t, velocity)


# Voicings, rather than parallel root-position blocks: upper extensions stay put
# or move one step while the bass changes underneath the rover.
harmony = [
    (0, 41, [55, 60, 63, 68]),
    (example, 37, [53, 60, 63, 68]),
    (model, 34, [53, 56, 60, 65]),
    (compare, 36, [55, 58, 62, 65]),
    (adjust, 32, [55, 60, 63, 67]),
    (mark("gain"), 39, [55, 58, 62, 65]),
    (retry, 36, [52, 58, 62, 67]),
    (train, 41, [55, 60, 63, 68]),
    (18.083333, 37, [53, 60, 63, 68]),
    (20.5, 34, [53, 56, 60, 65]),
    (22.166667, 39, [55, 58, 62, 65]),
    (23.291667, 36, [52, 58, 61, 67]),
    (check, 36, [53, 58, 62, 67]),
    (mark("aim"), 36, [52, 58, 62, 67]),
    (catch, 41, [57, 60, 62, 67]),
    (loop, 41, [55, 60, 63, 68]),
]


def chord(t):
    return next(
        (root, tones) for start, root, tones in reversed(harmony) if start <= t + 0.0001
    )


def hit(t, key, v, length=0.13, label=""):
    play("drums", t, key, length, v, label)


# A played funk pocket: kick and bass occasionally split apart, ghost snare
# precedes the backbeat, and upstrokes alternate in length and velocity.
bar = 0.5
bar_index = 0
while seconds(bar) < check - 0.01:
    for offset, key, velocity in [
        (0, 36, 105),
        (1.53, 36, 87),
        (2.02, 36, 99),
        (3.76, 36, 71),
        (1.015, 38, 104),
        (3.015, 38, 109),
    ]:
        t = seconds(bar + offset)
        if t < check:
            hit(t, key, velocity + (bar_index % 3) - 1)
    if bar_index % 2:
        t = seconds(bar + 2.78)
        if t < check:
            hit(t, 38, 47, 0.07)
    for i in range(8):
        b = bar + i * 0.5 + (0.025 if i % 2 else 0)
        t = seconds(b)
        if t < check:
            hit(
                t,
                46 if i == 7 and bar_index % 2 else 42,
                [83, 55, 72, 65, 82, 52, 69, 64][i],
                0.19 if i == 7 else 0.065,
            )
            if train < t < check and i in (3, 6):
                hit(seconds(b + 0.245), 44, 49, 0.060)
    for o, interval, gate, vel in [
        (0, 0, 0.81, 100),
        (1.03, 0, 0.22, 77),
        (1.52, 7, 0.36, 91),
        (2.26, 0, 0.53, 96),
        (3.04, 12, 0.28, 89),
        (3.60, 7, 0.29, 80),
    ]:
        b = bar + o
        t = seconds(b)
        if t < check:
            root, _ = chord(t)
            low_root = root - 12 if root >= 39 and o in (0, 2.26) else root
            by_beat("bass", b, low_root + interval, gate, vel)
    for j, o in enumerate([0.49, 1.74, 2.52, 3.5]):
        b = bar + o
        t = seconds(b)
        if t >= check:
            continue
        _, tones = chord(t)
        if j in (0, 2):
            for k, n in enumerate(tones):
                play(
                    "keys",
                    t + 0.006 * k,
                    n,
                    0.19 if j == 0 else 0.27,
                    69 + 3 * k + j * 3,
                )
        if j in (1, 3) or (j == 2 and bar_index % 2):
            for k, n in enumerate(tones[-3:]):
                play(
                    "guitar",
                    t + 0.0035 * k,
                    n + 12,
                    0.073 if j == 3 else 0.11,
                    76 + 4 * k,
                )
    bar += 4
    bar_index += 1

# C–A-flat–B-flat–F is the score's question. Its final note lands flat on the
# first pass. A complementary trumpet line restores the tonic at the actual catch.
play("keys", 0.023, 60, 0.15, 66)
play("bass", 0.037, 36, 0.145, 69)
for t, key, length, velocity in [
    (launch, 72, 0.19, 111),
    (mark("predict"), 68, 0.27, 100),
    (0.99, 70, 0.22, 106),
]:
    play("mallet", t, key, length, velocity, "launch theme")
    play("pixel", t + 0.007, key, 0.058, 51)
play("horn", miss, 66, 0.156, 94, "miss the basket")
play("keys", miss, 65, 0.16, 82)
hit(miss, 37, 95, 0.07)
hit(39 / FPS, 43, 114, 0.29, "hit the rail")
play("bass", 39 / FPS, 30, 0.29, 103)


def melody(part, origin, until, steps):
    for fraction, key, gate, velocity in steps:
        t = origin + (until - origin) * fraction
        play(part, t, key, min(gate, until - t - 0.012), velocity)
        if part == "mallet" and fraction in (0, 0.68):
            play("guitar", t + 0.006, key + 12, 0.082, 80)


question = [
    (0, 72, 0.20, 106),
    (0.20, 68, 0.28, 93),
    (0.44, 70, 0.15, 98),
    (0.68, 77, 0.44, 105),
]
reply = [
    (0, 65, 0.21, 99),
    (0.21, 68, 0.16, 91),
    (0.37, 70, 0.29, 95),
    (0.70, 72, 0.35, 96),
]
melody("mallet", example, mark("label"), question)
play("horn", mark("label"), 65, 0.40, 104, "landing spot")
hit(mark("label"), 37, 86, 0.08)
melody(
    "guitar",
    mark("label") + 0.36,
    model,
    [(0, 56, 0.10, 88), (0.45, 60, 0.13, 91), (0.69, 63, 0.16, 93)],
)
play("keys", model, 53, 0.31, 82)
melody("mallet", mark("predict", 1), compare, question)
melody("horn", compare, adjust, reply)
play("mallet", mark("gap"), 78, 0.18, 93)
play("mallet", mark("gap") + 0.27, 77, 0.28, 91)
# Dial one slides the phrase upward; the other changes the span of the response.
# The final notes coincide with the numbers settling, not just the spotlight.
for t, k in [
    (adjust, 60),
    (266 / FPS, 63),
    (270 / FPS, 65),
    (274 / FPS, 67),
    (278 / FPS, 68),
]:
    play("mallet", t, k, 0.17, 103 if k == 68 else 87, "first adjustment")
play("keys", 278 / FPS, 60, 0.33, 89)
hit(278 / FPS, 37, 79, 0.08)
for t, k in [(291 / FPS, 58), (295 / FPS, 63), (299 / FPS, 67), (303 / FPS, 70)]:
    play(
        "horn",
        t,
        k,
        0.16 if k != 70 else 0.34,
        94 if k == 70 else 82,
        "second adjustment",
    )
hit(303 / FPS, 48, 87, 0.12)
melody("mallet", retry, mark("closer"), question)
play("horn", mark("closer"), 65, 0.32, 103, "closer")
play("keys", mark("closer") + 0.006, 68, 0.32, 82)

# Use each actual training pass as one call/answer. The lead trades with the
# guitar, bass and drums. Faster passes occupy less space without turning into
# 39 identical high-pitched ticks. The pitches outline the changing harmony.
training_calls = [72, 68, 70, 77, 72, 68, 70, 73, 74, 77, 75, 70, 72]
training_answers = [65, 63, 65, 68, 65, 63, 62, 65, 67, 70, 68, 67, 64]
for i, cycle in enumerate(timeline["cycles"]):
    a, comparison, update, end = [
        cycle[k] / FPS
        for k in ["startFrame", "compareFrame", "updateFrame", "endFrame"]
    ]
    width = end - a
    call = training_calls[i]
    answer = training_answers[i]
    solo = "mallet" if i % 4 in (0, 1, 3) else "guitar"
    play(solo, a, call, min(0.32, width * 0.37), 104 - (i % 3) * 4, "predict")
    if i in (0, 3, 7, 11):
        play("pixel", a + 0.004, call, 0.062, 46)
    if i % 3 != 1 or i == 12:
        play(
            "horn",
            comparison,
            answer,
            min(0.27, (update - comparison) * 0.92),
            91 + i % 4,
            "compare",
        )
    else:
        play("guitar", comparison, answer + 12, min(0.14, width * 0.22), 94, "compare")
    root, tones = chord(update)
    if i % 3 == 0:
        play("keys", update, tones[-2], min(0.23, width * 0.27), 90, "update")
        hit(update, 37, 78, 0.063)
    elif i % 3 == 1:
        play("bass", update, root + 12, min(0.19, width * 0.33), 95, "update")
    else:
        hit(update, 50 if i < 8 else 47, 77 + i, 0.16, "update")
# Strip away the band on the held-out test. The final uncertain B resolves to
# F over an F6/9 chord as the star reaches the basket, then an actual drum fill.
for k in [48, 53, 58, 62]:
    play("keys", check, k, 0.74, 84, "lock")
hit(check, 37, 92, 0.095)
play("bass", check, 36, 0.65, 98)
for t, k in [(mark("aim"), 72), (mark("aim") + 0.30, 68), (mark("aim") + 0.55, 70)]:
    play("mallet", t, k, 0.19, 98)
play("horn", rest - 0.21, 71, 0.16, 86)
for k in [53, 57, 60, 62, 67]:
    play("keys", catch, k, 0.88, 95, "catch")
play("bass", catch, 29, 0.69, 112)
hit(catch, 36, 114, 0.20)
hit(catch, 55, 90, 0.49)
play("horn", catch, 77, 0.51, 113, "catch")
play("mallet", catch, 77, 0.45, 117)
play("pixel", catch + 0.004, 77, 0.15, 49)
for t, k, length in [
    (win, 72, 0.19),
    (win + 0.23, 74, 0.19),
    (win + 0.43, 77, 0.21),
    (win + 0.62, 81, 0.28),
]:
    play("mallet", t, k, length, 106)
    play("horn", t + 0.012, k - 12, length * 0.9, 86)
for f, k, v in [
    (629, 38, 98),
    (635, 42, 76),
    (640, 36, 99),
    (644, 48, 89),
    (649, 47, 91),
    (652, 45, 95),
]:
    hit(f / FPS, k, v, 0.14)
play("bass", win + 0.26, 48, 0.22, 94)
play("bass", win + 0.51, 53, 0.22, 101)
play("keys", loop, 65, 0.43, 87)
play("keys", loop + 0.009, 68, 0.32, 78)
play("bass", loop, 41, 0.42, 95)
play("guitar", 663 / FPS, 60, 0.101, 98, "reload")
hit(663 / FPS, 37, 90, 0.060)
play("mallet", 668 / FPS, 68, 0.14, 89)
play("guitar", 27.985, 70, 0.11, 83)

# At tight cut points prefer the visible contact over a nearly simultaneous
# groove stroke of the same pitch, preserving the stronger velocity.
# Leave an eighth-note-sized pocket around three key checks. The dry pick and
# cross-stick land with the pictured star; neighboring groove strokes play ghosted.
checks = [
    (timeline["cycles"][i]["compareFrame"] / FPS, training_answers[i])
    for i in (0, 2, 6, 12)
]
for index, (at, key) in enumerate(checks):
    play("guitar", at, key + 12, 0.085, 111, "training landing")
    if index in (0, 2, 3):
        hit(at, 37 if index != 2 else 50, 106, 0.095, "training landing")
play("guitar", 291 / FPS, 70, 0.09, 102, "speed dial")
for note in notes:
    if not note.label and any(
        -0.100 < note.at - at < 0.074 for at, _ in checks + [(291 / FPS, 0)]
    ):
        note.velocity = max(30, round(note.velocity * 0.66))

clean = []
for note in sorted(notes, key=lambda q: (q.key, q.part, q.at)):
    prev = clean[-1] if clean else None
    if (
        prev
        and (prev.key, prev.part) == (note.key, note.part)
        and (note.at - prev.at) < 0.020
    ):
        winner = note if note.label and not prev.label else prev
        winner.velocity = max(note.velocity, prev.velocity)
        clean[-1] = winner
    else:
        if prev and (prev.key, prev.part) == (note.key, note.part):
            prev.end = min(prev.end, note.at - 0.001)
        clean.append(note)
notes = sorted(clean, key=lambda q: q.at)


# The edit-friendly type-1 MIDI uses a tempo/conductor track, named instrument
# tracks and a proper General MIDI percussion channel. Every film cue has a marker.
def vlq(x):
    value = bytearray([x & 127])
    x >>= 7
    while x:
        value.insert(0, (x & 127) | 128)
        x >>= 7
    return bytes(value)


def meta(kind, content):
    return bytes([255, kind]) + vlq(len(content)) + content


def track(messages):
    result = bytearray()
    prev = 0
    for tick, priority, payload in sorted(messages, key=lambda q: (q[0], q[1])):
        result.extend(vlq(tick - prev))
        result.extend(payload)
        prev = tick
    result.extend(b"\x00\xff\x2f\x00")
    return b"MTrk" + struct.pack(">I", len(result)) + result


division = 960


def tick(t):
    return round(position(t) * division)


conductor = [
    (0, 0, meta(3, b"Catch the Falling Star")),
    (0, 1, meta(88, bytes([4, 2, 24, 8]))),
]
for a, b, count in segments:
    micros = round((b - a) * 1000000 / count)
    conductor.append((tick(a), 2, meta(81, micros.to_bytes(3, "big"))))
for cue in timeline["cues"]:
    conductor.append((tick(cue["at"]), 3, meta(6, cue["label"].encode("utf8"))))
tracks = [track(conductor)]
for i, (part, instrument) in enumerate(parts.items()):
    ch = 9 if part == "drums" else i - 1
    messages = [
        (0, 0, meta(3, instrument.title.encode("utf8"))),
        (0, 1, bytes([192 + ch, instrument.program])),
        (0, 1, bytes([176 + ch, 10, round(127 * instrument.pan)])),
    ]
    for n in notes:
        if n.part == part:
            messages.append((tick(n.at), 3, bytes([144 + ch, n.key, n.velocity])))
            messages.append((tick(n.end), 2, bytes([128 + ch, n.key, 0])))
    tracks.append(track(messages))
MIDI.write_bytes(
    b"MThd" + struct.pack(">IHHH", 6, 1, len(tracks), division) + b"".join(tracks)
)

# Render stems one at a time, scheduling the sampler against exact audio sample
# indices. Writing the editable MIDI alongside the master keeps the performance portable.
lib = C.CDLL(str(LIBRARY.resolve()))
ptr = C.c_void_p
integer = C.c_int
flt = C.c_float
fp = C.POINTER(flt)


def binding(name, result, arguments):
    method = getattr(lib, name)
    method.restype = result
    method.argtypes = arguments
    return method


load = binding("tsf_load_filename", ptr, [C.c_char_p])
copy = binding("tsf_copy", ptr, [ptr])
close = binding("tsf_close", None, [ptr])
output_mode = binding("tsf_set_output", None, [ptr, integer, integer, flt])
program = binding(
    "tsf_channel_set_bank_preset", integer, [ptr, integer, integer, integer]
)
pan = binding("tsf_channel_set_pan", integer, [ptr, integer, flt])
on = binding("tsf_channel_note_on", integer, [ptr, integer, integer, flt])
off = binding("tsf_channel_note_off", None, [ptr, integer, integer])
render = binding("tsf_render_float", None, [ptr, fp, integer, integer])
bank = load(str(BANK).encode())
assert bank, "Could not load soundfont"
frames = round(RATE * DURATION)


def stem(part, instrument):
    synth = copy(bank)
    output_mode(synth, 0, RATE, -10)
    assert program(synth, 0, 128 if part == "drums" else 0, instrument.program), (
        instrument.title
    )
    pan(synth, 0, instrument.pan)
    sample = np.zeros((frames, 2), np.float32)
    events = []
    for n in notes:
        if n.part == part:
            events.extend(
                [
                    (round(n.at * RATE), 1, n.key, n.velocity),
                    (round(n.end * RATE), 0, n.key, 0),
                ]
            )
    prev = 0
    for frame, attack, key, velocity in sorted(events) + [(frames, 0, 0, 0)]:
        if frame > prev:
            render(synth, sample[prev:].ctypes.data_as(fp), frame - prev, 0)
        if attack:
            on(synth, 0, key, velocity / 127)
        else:
            off(synth, 0, key)
        prev = frame
    close(synth)
    return sample


def ambience(sample, reflections):
    rev = sample.copy()
    for seconds, gain in reflections:
        d = round(RATE * seconds)
        rev[d:] += sample[:-d, ::-1] * gain
    return rev


def stem_level(sample):
    # Use the active part of the performance. A sparse solo should not be made
    # louder just because it has a long rest.
    w = round(RATE * 0.06)
    v = sample[: len(sample) // w * w].reshape(-1, w, 2)
    rms = np.sqrt(np.mean(v * v, axis=(1, 2)))
    active = rms[rms > np.max(rms) * 0.055]
    return np.percentile(active, 75)


levels = {
    "drums": -17,
    "bass": -16,
    "keys": -23,
    "guitar": -21.8,
    "mallet": -18.8,
    "horn": -19.8,
    "pixel": -34,
}
mix = np.zeros((frames, 2), np.float64)
for part, instrument in parts.items():
    samples = stem(part, instrument)
    if part == "bass":
        samples = samples.mean(axis=1, keepdims=True) * np.ones((1, 2))
    elif part == "drums":
        samples = ambience(
            samples, [(0.024, 0.074), (0.041, 0.048), (0.068, 0.04), (0.098, 0.029)]
        )
    elif part in ["mallet", "horn", "keys"]:
        samples = ambience(
            samples, [(0.034, 0.095), (0.057, 0.065), (0.091, 0.044), (0.151, 0.038)]
        )
    gain = 10 ** (levels[part] / 20) / stem_level(samples)
    mix += samples * gain
    print(
        part,
        len([n for n in notes if n.part == part]),
        "notes; mix trim",
        round(20 * math.log10(gain), 2),
        "dB",
    )
close(bank)
# The actual catch owns the first sound after the ten-frame hold. Duck the final
# airborne note into silence before it, including the room tails of sampled instruments.
r = round(rest * RATE)
c = round(catch * RATE)
fade = round(0.025 * RATE)
mix[r - fade : r] *= np.linspace(1, 0, fade)[:, None]
mix[r:c] = 0
# A very short edge taper prevents pickup clicks while keeping the returning riff alive.
edge = round(0.003 * RATE)
mix[:edge] *= np.linspace(0, 1, edge)[:, None]
mix[-edge:] *= np.linspace(1, 0, edge)[:, None]


def write_audio(path, array):
    with wave.open(str(path), "wb") as w:
        w.setparams((2, 2, RATE, 0, "NONE", "not compressed"))
        w.writeframes(
            np.rint(np.clip(array, -0.9999, 0.9999) * 32767).astype("<i2").tobytes()
        )


def loudness(path):
    args = [
        str(FFMPEG),
        "-hide_banner",
        "-nostats",
        "-i",
        str(path),
        "-af",
        "ebur128=peak=true",
        "-f",
        "null",
        "-",
    ]
    text = subprocess.run(
        args, capture_output=True, text=True, check=True
    ).stderr.rsplit("Summary:", 1)[1]
    return [
        float(re.search(r"\b" + key + r":\s*(-?[.\d]+)", text).group(1))
        for key in ["I", "Peak"]
    ]


with tempfile.TemporaryDirectory() as d:
    test_file = Path(d) / "mix.wav"
    mix *= 0.67 / np.max(np.abs(mix))
    write_audio(test_file, mix)
    integrated, _ = loudness(test_file)
    gain = 10 ** ((-15 - integrated) / 20)
    for _ in range(3):
        signal = mix * gain
        amplitude = np.abs(signal)
        above = amplitude > 0.72
        signal[above] = np.sign(signal[above]) * (
            0.72 + 0.13 * np.tanh((amplitude[above] - 0.72) / 0.13)
        )
        write_audio(OUTPUT, signal)
        integrated, peak = loudness(OUTPUT)
        if abs(integrated + 15) < 0.1:
            break
        gain *= 10 ** ((-15 - integrated) / 20)
    print("Stereo integrated and true peak", integrated, peak, "frames", frames)
