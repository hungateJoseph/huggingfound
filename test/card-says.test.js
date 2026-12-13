import assert from "node:assert/strict";
import { test } from "node:test";
import { otherRuntime } from "../src/card-says.js";

// What a model's page says about Ollama and llama.cpp loading its files.

test("a page that says llama.cpp or Ollama cannot load the files is quoted, in its own sentence", () => {
  assert.equal(otherRuntime("# A model\n\nDownload a rung, then serve with Strata.\n\nAs of this writing these files run in Strata (DeepSeek-V4.1 with a separate Engram file is not yet in llama.cpp).\n\nCredits follow."), "As of this writing these files run in Strata (DeepSeek-V4.1 with a separate Engram file is not yet in llama.cpp).");
  assert.equal(otherRuntime("Great weights. **Ollama** cannot load these files yet. Use the reference server."), "Ollama cannot load these files yet.");
  assert.equal(otherRuntime("This needs a [patched build](https://example.com) of llama.cpp to load."), "This needs a patched build of llama.cpp to load.");
  assert.equal(otherRuntime("<p>This architecture is not currently supported by llama.cpp.</p>"), "This architecture is not currently supported by llama.cpp.");
});

test("a page that says it works, or speaks of how things used to be, is left alone", () => {
  assert.equal(otherRuntime("Works great in llama.cpp and Ollama.\n\n```\nollama run hf.co/someone/model\n```"), "");
  assert.equal(otherRuntime("Vision is now supported in llama.cpp. It was not supported in llama.cpp before b5000."), "");
  assert.equal(otherRuntime("---\ntags:\n- not-in-llama.cpp\n---\n# Model\n\nRun it with llama.cpp."), "");
  assert.equal(otherRuntime(""), "");
  assert.equal(otherRuntime(undefined), "");
});

test("a long sentence is cut to what a notice holds", () => {
  const long = `These files are not yet in llama.cpp because ${"the loader wants a tensor that ships apart ".repeat(6)}and that is that.`;
  const said = otherRuntime(long);
  assert.ok(said.length <= 220 && said.endsWith("..."));
});
