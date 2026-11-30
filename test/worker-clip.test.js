import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// The machine's Python side for a clip to edit, checked with the real
// libraries: a short MP4 read back as the frames asked for, spread over the
// clip on a canvas in its shape. Needs PyAV, Pillow, numpy and
// imageio-ffmpeg, so it runs when HF_TEST_PYTHON names a Python that has
// them, and is skipped otherwise.
const here = path.dirname(fileURLToPath(import.meta.url));
const python = process.env.HF_TEST_PYTHON;

for (const [name, script] of [["a clip to edit is read as the frames asked for, spread over it, on a canvas in its shape", "clip_read_check.py"], ["an edit is kept to a named part of the clip, found in every frame; a LoRA of the wrong width is refused plainly", "clip_region_check.py"]]) {
  test(name, { skip: python ? false : "set HF_TEST_PYTHON to a Python with torch, transformers, av, numpy, Pillow and imageio-ffmpeg" }, () => {
    const out = spawnSync(python, [path.join(here, script)], { encoding: "utf8", timeout: 600000 });
    assert.equal(out.status, 0, `${out.stdout}\n${out.stderr}`.slice(-3000));
  });
}
