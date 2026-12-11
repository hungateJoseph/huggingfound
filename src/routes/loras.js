import { isAdult } from "../categorize.js";
import { send } from "../http.js";

// LoRAs for a model, from Hugging Face and Civitai.
export function loraRoutes({ adultAccess, adultFor, fullAccess, loraFinder, NOT_HERE, VISITOR_ONLY }) {
  return async function loras(req, res, url, ctx) {
    // LoRAs and fine-tunes for a video model: what Hugging Face and Civitai
    // have for it, and a repository's files once one is picked.
    if (req.method === "GET" && url.pathname === "/api/loras") {
      if (!fullAccess(ctx)) return send(res, 403, { error: VISITOR_ONLY });
      const id = String(url.searchParams.get("id") ?? "");
      if (!/^[\w.-]+\/[\w.-]+$/.test(id)) return send(res, 400, { error: "Bad model id" });
      const found = await loraFinder.find(id, { adult: adultAccess(ctx) && url.searchParams.get("adult") === "1" });
      // Hugging Face's list comes by name alone: an adult one is told by its name.
      return send(res, 200, adultAccess(ctx) ? found : { ...found, items: found.items.filter((i) => !i.adult && !isAdult({ id: i.source === "civitai" ? i.name : i.id })) });
    }
    if (req.method === "GET" && url.pathname === "/api/loras/link") {
      if (!fullAccess(ctx)) return send(res, 403, { error: VISITOR_ONLY });
      const id = String(url.searchParams.get("base") ?? "");
      if (!/^[\w.-]+\/[\w.-]+$/.test(id)) return send(res, 400, { error: "Bad model id" });
      try {
        const item = await loraFinder.fromLink(id, String(url.searchParams.get("url") ?? "").slice(0, 500));
        if (!adultAccess(ctx) && (item?.adult || isAdult({ id: String(item?.source === "civitai" ? item?.name : item?.id) }))) return send(res, 403, { error: NOT_HERE });
        return send(res, 200, { item });
      } catch (err) {
        return send(res, 400, { error: err.message, ...(err.madeFor ? { madeFor: err.madeFor } : {}) });
      }
    }
    // How a LoRA's creator made their showcase clips: notes, strength,
    // prompts and settings read off its Civitai version or its model card.
    if (req.method === "GET" && url.pathname === "/api/loras/recipe") {
      if (!fullAccess(ctx)) return send(res, 403, { error: VISITOR_ONLY });
      const base = String(url.searchParams.get("base") ?? "");
      const id = String(url.searchParams.get("id") ?? "");
      if (!/^[\w.-]+\/[\w.-]+$/.test(base) || !/^[\w.-]+\/[\w.-]+$/.test(id)) return send(res, 400, { error: "Bad model id" });
      const version = /^\d+$/.test(String(url.searchParams.get("version") ?? "")) ? url.searchParams.get("version") : null;
      // An adult LoRA's recipe is as shut as the LoRA is.
      if (!adultAccess(ctx) && (id.startsWith("civitai/") ? (await loraFinder.civitaiAdult({ model: id.slice(8) })) !== false : await adultFor(ctx, id))) return send(res, 403, { error: NOT_HERE });
      try {
        return send(res, 200, await loraFinder.recipe(base, { id, version }, { adult: adultAccess(ctx) && url.searchParams.get("adult") === "1" }));
      } catch (err) {
        return send(res, 502, { error: err.message });
      }
    }
    if (req.method === "GET" && url.pathname === "/api/loras/files") {
      if (!fullAccess(ctx)) return send(res, 403, { error: VISITOR_ONLY });
      const id = String(url.searchParams.get("id") ?? "");
      if (!/^[\w.-]+\/[\w.-]+$/.test(id) || id.startsWith("civitai/")) return send(res, 400, { error: "Bad repository" });
      if (await adultFor(ctx, id)) return send(res, 403, { error: NOT_HERE });
      try {
        return send(res, 200, { files: await loraFinder.hubFiles(id) });
      } catch (err) {
        return send(res, 502, { error: err.message });
      }
    }
    return false;
  };
}
