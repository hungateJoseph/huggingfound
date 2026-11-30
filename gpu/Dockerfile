# The machine image HuggingFound rents at RunPod and Vast.ai: Ollama for chat models,
# llama.cpp's server for the chat models published in several files, and
# stable-diffusion.cpp for image models, with a small agent that downloads
# image models onto the machine and makes pictures on request. Built by
# GitHub Actions (.github/workflows/gpu-image.yml) and published as
# ghcr.io/hungatejoseph/huggingfound-gpu.
#
# stable-diffusion.cpp publishes no Linux CUDA build, so the first stage
# compiles it against the CUDA toolkit for the cards RunPod rents (Ampere,
# Ada, Hopper, Blackwell); the second stage is the official Ollama image plus those
# binaries, the CUDA runtime libraries they need, Node for the agent, and
# the agent itself.

FROM nvidia/cuda:12.8.1-devel-ubuntu22.04 AS build
RUN apt-get update && apt-get install -y --no-install-recommends git cmake build-essential ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /src
RUN git clone --depth 1 --recursive https://github.com/leejet/stable-diffusion.cpp.git .
RUN cmake -B build -DSD_CUDA=ON -DCMAKE_BUILD_TYPE=Release -DCMAKE_CUDA_ARCHITECTURES="80;86;89;90;100;120" \
 && cmake --build build --config Release -j"$(nproc)"
# llama.cpp's server, for chat models published as a GGUF in numbered
# parts (DeepSeek V4 Flash and the like), which Hugging Face does not hand
# to Ollama. Linked statically against its own libraries, so the CUDA
# runtime is all it needs beside it.
RUN git clone --depth 1 https://github.com/ggml-org/llama.cpp.git /llama \
 && cmake -S /llama -B /llama/build -DGGML_CUDA=ON -DBUILD_SHARED_LIBS=OFF -DLLAMA_OPENSSL=OFF -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF -DCMAKE_BUILD_TYPE=Release -DCMAKE_CUDA_ARCHITECTURES="80;86;89;90;100;120" \
 && cmake --build /llama/build --config Release -j"$(nproc)" -t llama-server \
 && cp /llama/build/bin/llama-server build/bin/llama-server
# Every shared library the binaries need that the Ollama image will not
# have (the CUDA runtime, cuBLAS, NCCL and whatever else the toolkit linked
# in), found by asking the binaries themselves rather than by guessing.
RUN mkdir -p /out/lib \
 && for bin in build/bin/sd-server build/bin/sd-cli build/bin/llama-server; do \
      ldd "$bin" | awk '$3 ~ /^\// && ($3 ~ /cuda|cublas|nccl|curand|cusparse|cudnn|nvrtc|nvJitLink/) {print $3}'; \
    done | sort -u | while read -r lib; do cp -L "$lib" /out/lib/; done \
 && ls -la /out/lib

FROM ollama/ollama:latest
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl xz-utils libgomp1 python3 python3-venv python3-dev build-essential ffmpeg libgl1 libglib2.0-0 && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL https://nodejs.org/dist/v22.23.3/node-v22.23.3-linux-x64.tar.xz | tar -xJ -C /opt \
 && mv /opt/node-v22.23.3-linux-x64 /opt/node
# The Python side: torch for CUDA 12.8 (Blackwell included) and the diffusers library, for the
# image and video families that only it loads. Its own environment, so
# nothing else on the machine is touched.
RUN python3 -m venv /opt/huggingfound/py \
 && /opt/huggingfound/py/bin/pip install --no-cache-dir --upgrade pip \
 && /opt/huggingfound/py/bin/pip install --no-cache-dir torch torchvision --index-url https://download.pytorch.org/whl/cu128 \
 && /opt/huggingfound/py/bin/pip install --no-cache-dir "diffusers>=0.41.0" "transformers>=5.5" accelerate peft safetensors sentencepiece protobuf pillow imageio imageio-ffmpeg av ftfy gguf bitsandbytes torchao \
 && /opt/huggingfound/py/bin/python3 -c "import torch, diffusers, transformers, peft, av; print(torch.__version__, diffusers.__version__, transformers.__version__, peft.__version__)"
# Face embeddings for the FaceID adapters. Built from source, so a failure
# here must not sink the whole image; the worker says so at run time instead.
RUN /opt/huggingfound/py/bin/pip install --no-cache-dir insightface onnxruntime-gpu opencv-python-headless \
 && /opt/huggingfound/py/bin/python3 -c "import insightface, onnxruntime; print('insightface', insightface.__version__)" \
 || echo "insightface could not be installed; FaceID add-ons will say so"
# Cloudflare's tunnel client, for the HTTPS addresses a Vast.ai machine
# needs (start.sh opens them only there; RunPod has its own proxy).
RUN curl -fsSL https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -o /usr/local/bin/cloudflared \
 && chmod +x /usr/local/bin/cloudflared \
 && cloudflared --version
COPY --from=build /src/build/bin/sd-cli /src/build/bin/sd-server /src/build/bin/llama-server /opt/huggingfound/bin/
COPY --from=build /out/lib/ /opt/huggingfound/lib/
# Every library must resolve here, or the build fails now rather than on a
# rented machine. The one exception is libcuda.so.1, the NVIDIA driver
# library, which only a machine with a GPU has and the host supplies.
RUN LD_LIBRARY_PATH=/opt/huggingfound/lib ldd /opt/huggingfound/bin/sd-server /opt/huggingfound/bin/sd-cli /opt/huggingfound/bin/llama-server \
 && ! (LD_LIBRARY_PATH=/opt/huggingfound/lib ldd /opt/huggingfound/bin/sd-server /opt/huggingfound/bin/sd-cli /opt/huggingfound/bin/llama-server | grep "not found" | grep -v "libcuda.so.1")
# Built from the repository root (docker build -f gpu/Dockerfile .) so the
# agent can take the folder-layout merge from src/ rather than a copy.
COPY gpu/agent.js gpu/start.sh gpu/worker.py gpu/comfy_minimax.py src/convert.js /opt/huggingfound/
RUN chmod +x /opt/huggingfound/start.sh /opt/huggingfound/bin/sd-cli /opt/huggingfound/bin/sd-server /opt/huggingfound/bin/llama-server

ENV PATH=/opt/node/bin:/opt/huggingfound/bin:$PATH \
    LD_LIBRARY_PATH=/opt/huggingfound/lib:$LD_LIBRARY_PATH \
    OLLAMA_HOST=0.0.0.0 \
    HF_AGENT_PORT=7860 \
    HF_MODELS_DIR=/root/.ollama/huggingfound/models \
    PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True \
    SD_SERVER=/opt/huggingfound/bin/sd-server \
    LLAMA_SERVER=/opt/huggingfound/bin/llama-server

EXPOSE 11434 7860
ENTRYPOINT ["/bin/sh", "/opt/huggingfound/start.sh"]
