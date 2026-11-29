"""Score overlapping audio windows with Google's local YAMNet sound classifier."""
import json
import sys
import wave
import zipfile

import numpy as np
from ai_edge_litert.interpreter import Interpreter

model, audio = sys.argv[1:]
with wave.open(audio) as wav:
    samples = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2").astype("float32") / 32768
with zipfile.ZipFile(model) as archive:
    labels = archive.read("yamnet_label_list.txt").decode().splitlines()
engine = Interpreter(model_path=model, num_threads=2)
engine.allocate_tensors()
audio_input = engine.get_input_details()[0]
outputs = engine.get_output_details()[0]["index"]
window = int(audio_input["shape"][-1])
events = []
for offset in range(0, len(samples), 8000):
    chunk = samples[offset:offset + window]
    if len(chunk) < 4000:
        break
    engine.set_tensor(audio_input["index"], np.pad(chunk, (0, window - len(chunk))))
    engine.invoke()
    scores = engine.get_tensor(outputs).ravel()
    index = int(np.argmax(scores))
    score = float(scores[index])
    if score < 0.25 or labels[index] == "Silence":
        continue
    start = round(offset / 16000, 2)
    end = round((offset + len(chunk)) / 16000, 2)
    if events and events[-1]["label"] == labels[index] and events[-1]["end"] + 0.2 >= start:
        events[-1]["end"] = end
        events[-1]["confidence"] = max(events[-1]["confidence"], round(score, 2))
    else:
        events.append({"start": start, "end": end, "label": labels[index], "confidence": round(score, 2)})
print(json.dumps(events))
