import argparse
import signal
import subprocess
from pathlib import Path

import numpy as np
import sherpa_onnx


SAMPLE_RATE = 16_000
FRAME_BYTES = SAMPLE_RATE // 50 * 2


def listen(device, model_directory, keywords, threshold):
    directory = Path(model_directory)
    spotter = sherpa_onnx.KeywordSpotter(
        tokens=str(directory / "tokens.txt"),
        encoder=str(directory / "encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx"),
        decoder=str(directory / "decoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx"),
        joiner=str(directory / "joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx"),
        keywords_file=keywords,
        num_threads=1,
        keywords_score=1.5,
        keywords_threshold=threshold,
    )
    stream = spotter.create_stream()
    capture = subprocess.Popen(
        ["/usr/bin/parec", "--raw", "--format=s16le", "--rate=16000",
         "--channels=1", "--latency-msec=40", f"--device={device}"],
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
    )
    stopping = False

    def stop(*_):
        nonlocal stopping
        stopping = True
        if capture.poll() is None:
            capture.terminate()

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    ready = False

    try:
        while not stopping:
            assert capture.stdout is not None
            frame = capture.stdout.read(FRAME_BYTES)
            if len(frame) != FRAME_BYTES:
                if stopping:
                    return
                raise RuntimeError("PulseAudio stopped delivering microphone audio")
            if not ready:
                print("ready", flush=True)
                ready = True

            samples = np.frombuffer(frame, dtype="<i2").astype(np.float32) / 32768
            stream.accept_waveform(SAMPLE_RATE, samples)
            while spotter.is_ready(stream):
                spotter.decode_stream(stream)
                if spotter.get_result(stream):
                    spotter.reset_stream(stream)
                    print("wake", flush=True)
                    break
    finally:
        stop()
        try:
            capture.wait(timeout=2)
        except subprocess.TimeoutExpired:
            capture.kill()
            capture.wait()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("device")
    parser.add_argument("model_directory")
    parser.add_argument("keywords")
    parser.add_argument("--threshold", type=float, default=0.25)
    config = parser.parse_args()
    listen(config.device, config.model_directory, config.keywords, config.threshold)
