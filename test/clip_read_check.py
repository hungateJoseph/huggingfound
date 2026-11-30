"""Checks the worker's reading of a clip to edit: a short MP4 made here with
ffmpeg is read back as the frame count asked for, spread evenly over the
whole clip, each frame on a canvas of the preset's area in the clip's own
shape on the model's grid; and the canvas fit on its own. Needs PyAV,
Pillow, numpy and imageio-ffmpeg (as the machine image has); run by
test/worker-clip.test.js when HF_TEST_PYTHON names a Python that has them.
"""

import json
import os
import subprocess
import sys
import tempfile

import imageio_ffmpeg
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "gpu"))
import worker  # noqa: E402

sys.stdout = sys.__stdout__


def make_clip(path, seconds, fps, size):
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-f", "lavfi", "-i", f"testsrc=size={size}:rate={fps}:duration={seconds}", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-an", path], check=True, timeout=120)
    with open(path, "rb") as f:
        return f.read()


def main():
    results = {}
    # The canvas: the preset's area in the source's shape, on the grid.
    assert worker.fit_canvas(832, 480, (1920, 1080), 32) == (832, 480), worker.fit_canvas(832, 480, (1920, 1080), 32)
    assert worker.fit_canvas(832, 480, (1080, 1920), 32) == (480, 832)
    assert worker.fit_canvas(832, 480, (96, 64), 32) == (768, 512)
    assert worker.fit_canvas(1280, 704, None, 32) == (1280, 704)
    results["fit"] = "ok"
    with tempfile.TemporaryDirectory() as tmp:
        data = make_clip(os.path.join(tmp, "clip.mp4"), 3, 12, "96x64")
        frames, source = worker.read_clip(data, 17, 832, 480, 32)
        assert source == (96, 64), source
        assert len(frames) == 17, len(frames)
        assert all(f.size == (768, 512) for f in frames), frames[0].size
        # Spread over the clip: the first and last frames differ, and the
        # middle one is not the first again.
        a, m, z = (np.asarray(f, dtype="int16") for f in (frames[0], frames[8], frames[-1]))
        assert np.abs(a - z).mean() > 1 and np.abs(a - m).mean() > 1, "the frames were not spread over the clip"
        results["read"] = {"frames": len(frames), "canvas": list(frames[0].size), "source": list(source)}
        # More frames asked than the clip has: repeats, never fewer.
        more, _ = worker.read_clip(data, 81, 832, 480, 32)
        assert len(more) == 81
        results["more"] = len(more)
        # Not a clip at all: refused plainly.
        try:
            worker.read_clip(b"not a clip", 17, 832, 480, 32)
            raise AssertionError("garbage was read as a clip")
        except ValueError as err:
            assert "could not be read" in str(err), str(err)
            results["garbage"] = str(err)[:60]
    print(json.dumps(results))


if __name__ == "__main__":
    main()
