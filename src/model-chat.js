import { agentFetch } from "./rent.js";
import { ollamaUrl } from "./runners.js";

// Opens a chat with the model, wherever it runs: Ollama on this computer
// or on the machine the settings name. On a rented machine the agent
// carries the chat from image 28, the request base64-wrapped: the proxy in
// front of the machine's addresses (Cloudflare, for RunPod's) blocks a
// plain one whose words read like attack payloads to a web firewall, as a
// binary file's strings do. An older agent has no such route and says 404.
export function chatOpener({ chatServer, fetchImpl }) {
  return async function open(ctx, toOllama, signal) {
    const plain = () => fetchImpl(`${ollamaUrl(chatServer(ctx))}/api/chat`, { method: "POST", signal, headers: { "Content-Type": "application/json" }, body: toOllama });
    const rental = ctx.rental?.cached?.() ?? null;
    const viaAgent = Boolean(rental?.rented && rental.agent && ctx.rental.owns(chatServer(ctx)) && (rental.agentVersion == null || Number(rental.agentVersion) >= 28));
    let upstream = viaAgent ? await agentFetch(fetchImpl)(`${rental.agent}/chat`, { method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ b64: Buffer.from(toOllama).toString("base64") }) }) : null;
    if (!upstream || upstream.status === 404 || upstream.status === 405) upstream = await plain();
    return { upstream, viaAgent };
  };
}
