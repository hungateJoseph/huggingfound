"""Checks the worker's keeping of an edit to a named part of a clip, with the
real part finder (CLIPSeg, fetched from Hugging Face on the first run): on
frames of a red square moving over a grey field, "a red square" is found in
every frame and the mask follows it; an edit composited through the masks
changes the square's place and nothing else; a part that is not there is
refused plainly. And a LoRA's width: one trained for a 5120-wide transformer
is refused on a 3072-wide one, before the library trips over it. Needs
torch, transformers, numpy, Pillow and safetensors; run by
test/worker-clip.test.js when HF_TEST_PYTHON names a Python that has them.
"""

import json
import os
import sys
import tempfile

import numpy as np
import torch
from PIL import Image
from safetensors.torch import save_file

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "gpu"))
import worker  # noqa: E402

sys.stdout = sys.__stdout__

W, H, N = 352, 256, 9
notes = []
worker.say = lambda obj: notes.append(obj.get("note") or "")


def frames():
    out = []
    boxes = []
    for i in range(N):
        a = np.full((H, W, 3), 128, dtype=np.uint8)
        x = 40 + i * 28
        a[90:170, x : x + 80] = (220, 30, 30)
        out.append(Image.fromarray(a))
        boxes.append((x, 90, x + 80, 170))
    return out, boxes


def main():
    results = {}
    pics, boxes = frames()
    masks = worker.region_masks(pics, "a red square")
    assert len(masks) == N and masks[0].shape == (H, W), (len(masks), masks[0].shape)
    inside = outside = 0.0
    for m, (x0, y0, x1, y1) in zip(masks, boxes):
        box = m[y0:y1, x0:x1].mean()
        rest = (m.sum() - m[y0:y1, x0:x1].sum()) / (m.size - (y1 - y0) * (x1 - x0))
        inside += box / N
        outside += rest / N
    assert inside > 0.6 and outside < 0.15, (inside, outside)
    results["mask"] = {"inside": round(float(inside), 3), "outside": round(float(outside), 3), "note": notes[-1]}
    assert "the change kept to \"a red square\": found in 9 of 9 frames" in notes[-1], notes[-1]
    assert "kept out of it" not in notes[-1], "nothing of a face or hair to keep out of a square"
    # Asked to keep the part itself out: next to nothing is left of the mask.
    kept = worker.region_masks(pics, "a red square", keep=("a red square",))
    assert all(k.mean() < m.mean() * 0.5 for k, m in zip(kept, masks)), "keeping the part itself out leaves next to nothing"
    # An edit everywhere, kept to the square: the field stays grey.
    edited = [Image.fromarray(np.full((H, W, 3), (30, 30, 220), dtype=np.uint8))] * N
    kept = worker.keep_outside(edited, pics, masks)
    k = np.asarray(kept[4], dtype=np.int16)
    x0, y0, x1, y1 = boxes[4]
    assert abs(int(k[(y0 + y1) // 2, (x0 + x1) // 2, 2]) - 220) < 20, k[(y0 + y1) // 2, (x0 + x1) // 2]
    assert np.abs(k[10:60, 10:60] - 128).max() < 2, "the field outside the square changed"
    results["composite"] = "ok"
    # Nothing answers to the part: refused, with the way on.
    try:
        worker.region_masks(pics, "a wristwatch on a man's arm")
        raise AssertionError("a part that is not there was found")
    except ValueError as err:
        assert "nothing in the clip answered to" in str(err), str(err)
        results["absent"] = str(err)[:80]
    # A LoRA's width against the transformer's.
    with tempfile.TemporaryDirectory() as tmp:
        wide = os.path.join(tmp, "wide.safetensors")
        save_file({"diffusion_model.blocks.0.attn.q.lora_A.weight": torch.zeros(16, 5120), "diffusion_model.blocks.0.attn.q.lora_B.weight": torch.zeros(5120, 16), "diffusion_model.blocks.0.ffn.0.lora_A.weight": torch.zeros(16, 5120)}, wide)
        fit = os.path.join(tmp, "fit.safetensors")
        save_file({"diffusion_model.blocks.0.attn.q.lora_A.weight": torch.zeros(16, 3072), "diffusion_model.blocks.0.attn.q.lora_B.weight": torch.zeros(3072, 16)}, fit)
        assert worker.lora_width(wide) == 5120 and worker.lora_width(fit) == 3072

        class T:
            config = {"num_attention_heads": 24, "attention_head_dim": 128}

        class P:
            transformer = T()

        worker.check_lora_width(P(), fit)
        try:
            worker.check_lora_width(P(), wide)
            raise AssertionError("a 5120-wide LoRA was let onto a 3072-wide transformer")
        except ValueError as err:
            assert "wide.safetensors was trained for a transformer 5120 wide (Wan's 14B models (2.1's, and 2.2's A14B pair)); this model's is 3072 wide (Wan 2.2's 5B model and Lucy Edit)" in str(err), str(err)
            results["width"] = str(err)[:90]
    print(json.dumps(results))


if __name__ == "__main__":
    main()
