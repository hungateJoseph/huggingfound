"""Checks the worker's LoRAs for MiniMax-H3 on a tiny transformer: LoRAs in
the three spellings found on Hugging Face and Civitai (ComfyUI's, ComfyUI's
with an alpha per module, Kohya's) are applied through the worker, two at
once, and the result compared with the same changes merged into the
weights by hand in the library's layout (query, key and value apart, the
feed-forward's halves as [up | gate]). The LoRAs reach the blocks' AdaLN
and the projections outside the block stack (patch, text and time
embedders, the final layer's video and audio outputs) as well as the
blocks. A LoRA naming a few modules the model lacks applies without them
and says so; one naming mostly such modules is refused. Needs torch,
diffusers, peft and safetensors; run by test/comfy-minimax.test.js when
HF_TEST_PYTHON names a Python that has them.
"""

import json
import os
import sys
import tempfile

import torch
from safetensors.torch import save_file

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "gpu"))
import worker  # noqa: E402

sys.stdout = sys.__stdout__
from diffusers import MiniMaxH3Transformer3DModel  # noqa: E402

torch.manual_seed(1)
CONFIG = dict(num_attention_heads=4, attention_head_dim=64, hidden_size=256, num_layers=2, num_refiner_layers=1, ffn_dim=512, in_channels=4, audio_in_channels=8, patch_size=[1, 2, 2], text_dim=64, freq_dim=256, time_embed_hidden_dim=64, time_embed_dim=32, rope_freq_dim=8)
RANK = 4
# ComfyUI's names for the projections outside the block stack, and the library's.
STANDALONE = {
    "video_patch_proj": "proj_in",
    "audio_patch_proj": "audio_proj_in",
    "condition_proj": "context_embedder",
    "time_embedder.proj_in": "time_embedder.linear_1",
    "time_embedder.proj_out": "time_embedder.linear_2",
    "final_layer.adaln_proj.linear": "norm_out.linear",
    "final_layer.video_out": "proj_out",
    "final_layer.audio_out": "audio_proj_out",
}


class Pipe:
    def __init__(self, transformer):
        self.transformer = transformer


def model():
    m = MiniMaxH3Transformer3DModel(**CONFIG).eval()
    with torch.no_grad():
        for name, p in m.named_parameters():
            if "norm" in name and name.endswith("weight") and p.ndim == 1:
                p.normal_(1.0, 0.1)
            elif "adaln_proj" in name or "norm_out.linear" in name:
                p.normal_(0, 0.3)
            else:
                p.normal_(0, 0.06)
    return m


def library_name(name):
    """A module's name in ComfyUI's layout to the library's (the fused qkv_proj keeps its own)."""
    if name in STANDALONE:
        return STANDALONE[name]
    dst = name.replace("token_refiner.blocks.", "token_refiner.refiner_blocks.") if name.startswith("token_refiner.") else name.replace("blocks.", "transformer_blocks.", 1)
    return dst.replace("attn.out_proj", "attn.to_out.0").replace("mlp.fc1", "ff.net.0.proj").replace("mlp.fc2", "ff.net.2")


def lora_parts(m):
    """Random LoRA factors for each kind of module, in ComfyUI's layout (out rows as ComfyUI orders them)."""
    mods = dict(m.named_modules())

    def shape(name):
        if name.endswith("attn.qkv_proj"):
            o, i = mods[library_name(name[: -len("qkv_proj")] + "to_q")].weight.shape
            return 3 * o, i
        return tuple(mods[library_name(name)].weight.shape)

    names = list(STANDALONE)
    for where in ("blocks.0", "blocks.1", "token_refiner.blocks.0"):
        names += [f"{where}.{mod}" for mod in ("attn.qkv_proj", "attn.out_proj", "mlp.fc1", "mlp.fc2")]
        if not where.startswith("token_refiner."):
            names.append(f"{where}.adaln_proj.linear")
    parts = {}
    for name in names:
        o, i = shape(name)
        parts[name] = (torch.randn(RANK, i) * 0.3, torch.randn(o, RANK) * 0.3)
    return parts


def write(parts, style, path, alpha=None):
    sd = {}
    for name, (a, b) in parts.items():
        if style == "kohya":
            key = f"lora_unet_{name.replace('.', '_')}"
            sd[f"{key}.lora_down.weight"], sd[f"{key}.lora_up.weight"] = a, b
            if alpha is not None:
                sd[f"{key}.alpha"] = torch.tensor(float(alpha))
        else:
            sd[f"diffusion_model.{name}.lora_A.weight"], sd[f"diffusion_model.{name}.lora_B.weight"] = a, b
            if alpha is not None:
                sd[f"diffusion_model.{name}.alpha"] = torch.tensor(float(alpha))
    save_file({k: v.contiguous() for k, v in sd.items()}, path)


def merge(m, parts, scale):
    """The LoRA merged by hand into the library's layout."""
    mods = dict(m.named_modules())
    with torch.no_grad():
        for name, (a, b) in parts.items():
            delta = scale * (b @ a)
            dst = library_name(name)
            if name.endswith("attn.qkv_proj"):
                base = dst[: -len("qkv_proj")]
                for part, piece in zip(("to_q", "to_k", "to_v"), delta.chunk(3)):
                    mods[base + part].weight += piece
            elif name.endswith("mlp.fc1"):
                gate, up = delta.chunk(2)
                mods[dst].weight += torch.cat([up, gate])
            else:
                mods[dst].weight += delta


def inputs():
    text, video, audio = 3, 4, 2
    n = text + video + audio
    return dict(hidden_states=torch.randn(1, video, 16), audio_hidden_states=torch.randn(1, audio, 8), encoder_hidden_states=torch.randn(1, text, 64), timestep=torch.tensor([0.25, 0.75]), timestep_indices=torch.tensor([0, 0, 0, 0, 1, 0, 1, 1, 0]), token_tags=torch.tensor([0, 0, 0, 1, 1, 1, 1, 2, 2]), position_ids=torch.arange(n * 3, dtype=torch.float32).reshape(n, 3) % 5, video_indices=torch.arange(text, text + video), audio_indices=torch.arange(text + video, n), text_indices=torch.arange(0, text))


def outputs(m, x):
    """The video and audio outputs as one vector, so the audio output's LoRA counts too."""
    with torch.no_grad():
        return torch.cat([t.flatten() for t in m(**x, return_dict=False)])


def cos(a, b):
    return torch.nn.functional.cosine_similarity(a.flatten(), b.flatten(), dim=0).item()


def applied_count(parts):
    """How many library modules a LoRA reaches: each fused qkv_proj is three apart."""
    return len(parts) + 2 * sum(name.endswith("attn.qkv_proj") for name in parts)


def fresh(base):
    m = model()
    m.load_state_dict(base.state_dict())
    return m


def main():
    base = model()
    x = inputs()
    results = {}
    notes = []
    worker.say = lambda obj: notes.append(obj.get("note") or obj.get("error") or "")
    with tempfile.TemporaryDirectory() as tmp:
        for style, alpha in (("comfy", None), ("comfy", 2), ("kohya", 8)):
            parts = lora_parts(base)
            path = os.path.join(tmp, f"{style}{alpha}.safetensors")
            write(parts, style, path, alpha)
            strength = 0.7
            applied = fresh(base)
            worker.unload()
            worker.apply_transformer_lora(Pipe(applied), path, strength)
            merged = fresh(base)
            merge(merged, parts, strength * ((alpha / RANK) if alpha else 1.0))
            got, want, plain = outputs(applied, x), outputs(merged, x), outputs(base, x)
            results[f"{style}{'' if alpha is None else f' alpha {alpha}'}"] = {"matches": round(cos(got, want), 6), "vs without": round(cos(got, plain), 4), "note": notes[-1]}
        # Two LoRAs at once, each at its own strength.
        one, two = lora_parts(base), lora_parts(base)
        p1, p2 = os.path.join(tmp, "one.safetensors"), os.path.join(tmp, "two.safetensors")
        write(one, "comfy", p1)
        write(two, "kohya", p2)
        applied = fresh(base)
        worker.unload()
        worker.apply_transformer_lora(Pipe(applied), p1, 0.5)
        worker.apply_transformer_lora(Pipe(applied), p2, 0.9)
        merged = fresh(base)
        merge(merged, one, 0.5)
        merge(merged, two, 0.9)
        results["two at once"] = {"matches": round(cos(outputs(applied, x), outputs(merged, x)), 6)}
        # A few modules the model lacks: left aside and said, the rest applied.
        parts = lora_parts(base)
        extra = dict(parts, **{"blocks.0.attn.extra_proj": (torch.randn(RANK, 256), torch.randn(256, RANK))})
        path = os.path.join(tmp, "extra.safetensors")
        write(extra, "comfy", path)
        applied = fresh(base)
        worker.unload()
        worker.apply_transformer_lora(Pipe(applied), path, 0.7)
        merged = fresh(base)
        merge(merged, parts, 0.7)
        results["one module the model lacks"] = {"matches": round(cos(outputs(applied, x), outputs(merged, x)), 6), "note": notes[-1]}
        assert f"{applied_count(parts)} modules, 1 module this model does not have left aside (transformer_blocks.0.attn.extra_proj)" in notes[-1], notes[-1]
        # Mostly such modules: made for another model, refused.
        foreign = {f"blocks.{i}.attn.other_proj": (torch.randn(RANK, 256), torch.randn(256, RANK)) for i in range(4)}
        path = os.path.join(tmp, "foreign.safetensors")
        write(dict(list(parts.items())[:3], **foreign), "comfy", path)
        worker.unload()
        try:
            worker.apply_transformer_lora(Pipe(fresh(base)), path, 0.7)
            raise AssertionError("a LoRA made for another model was applied")
        except ValueError as err:
            results["mostly modules the model lacks"] = {"refused": str(err)}
            assert "names 4 of 7 modules this model does not have" in str(err) and "another model or layout" in str(err), str(err)
    print(json.dumps(results))
    for name, r in results.items():
        if "matches" in r:
            assert r["matches"] > 0.9999, (name, r)
        if "vs without" in r:
            assert r["vs without"] < 0.999, ("the LoRA changed nothing", name, r)
            assert r["note"].endswith(f"{applied_count(lora_parts(base))} modules"), (name, r["note"])


if __name__ == "__main__":
    main()
