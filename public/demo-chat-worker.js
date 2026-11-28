// The chat demo's worker: WebLLM runs the model here, off the page's thread,
// so typing and scrolling stay smooth while it loads and answers.
import { WebWorkerMLCEngineHandler } from "https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.87/lib/index.js";

const handler = new WebWorkerMLCEngineHandler();
self.onmessage = (msg) => handler.onmessage(msg);
