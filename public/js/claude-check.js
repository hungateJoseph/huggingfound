// HuggingFound's page, part 6 of 21: asking Claude to check an answer or a picture.

// ---- Claude's check ---------------------------------------------------------
// Small open models make mistakes a stronger model catches. A click sends
// one answer (with the question) or one picture (with its description) to
// Claude through the user's own Anthropic key, and the review streams in.

// Adds the "Ask Claude" button after `anchor`, with the box its review goes in.
// `payload()` builds the request when clicked; `saved` is an earlier review to show again.
function addCheck(anchor, { label, sent, payload, saved = "", onDone = null, after = null }) {
  const wrap = document.createElement("div");
  wrap.className = "check";
  wrap.innerHTML = `<button class="ghost check-go">${esc(label)}</button><div class="review" hidden><div class="review-head">Claude's check</div><div class="review-body"></div><div class="review-foot muted small"></div></div>`;
  anchor.after(wrap);
  const btn = wrap.querySelector(".check-go");
  const box = wrap.querySelector(".review");
  const body = wrap.querySelector(".review-body");
  const foot = wrap.querySelector(".review-foot");
  const scroller = wrap.closest(".messages");
  const show = (text, note) => {
    box.hidden = false;
    body.textContent = text;
    foot.textContent = note;
    btn.textContent = "Ask Claude again";
  };
  if (saved) show(saved, "Checked earlier by Claude.");
  btn.addEventListener("click", async () => {
    const creds = state.hosted ? hostedCredentials() ?? (state.claudeHosted?.saved ? {} : null) : {};
    if (state.hosted && !creds) {
      box.hidden = false;
      body.textContent = "";
      foot.innerHTML = `This needs an Anthropic API key: ${state.user ? "save one in Settings" : "sign in and save one in Settings"}, or enter one in the "Check an answer" panel${state.claudeHosted?.devCode ? ", or the dev code there" : ""}. Nothing is sent until you click.`;
      return;
    }
    if (!state.hosted && !state.claudeReady) {
      box.hidden = false;
      body.textContent = "";
      foot.innerHTML = `This needs an Anthropic API key. Nothing is sent until you click; then ${esc(sent)} go to Anthropic. <button class="ghost check-settings">Add a key in Settings</button>`;
      foot.querySelector(".check-settings").addEventListener("click", () => $("#open-settings").click());
      return;
    }
    btn.disabled = true;
    btn.textContent = "Claude is checking";
    box.hidden = false;
    body.textContent = "";
    foot.textContent = `Sent to Anthropic: ${sent}.`;
    let text = "";
    try {
      const res = await fetch("/api/review", { method: "POST", headers: { "Content-Type": "application/json", ...creds }, body: JSON.stringify(await payload()) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      let end = null;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop();
        for (const line of lines) {
          if (!line.trim()) continue;
          const j = JSON.parse(line);
          if (j.error) throw new Error(plainOllamaError(j.error));
          if (j.text) {
            const stick = scroller ? nearBottom(scroller) : false;
            text += j.text;
            body.textContent = text;
            if (stick) scroller.scrollTop = scroller.scrollHeight;
          }
          if (j.done) end = j;
        }
      }
      if (end?.declined) {
        text = "";
        body.textContent = "";
        foot.textContent = end.note || "Claude declined to review this.";
      } else {
        foot.textContent = `Checked by ${end?.model ?? "Claude"}. ${end?.note ? end.note + " " : ""}Sent to Anthropic: ${sent}.`;
        if (text) {
          onDone?.(text);
          after?.(text, foot);
        }
      }
    } catch (err) {
      body.textContent = text;
      foot.textContent = `The check did not finish: ${err.message}`;
    } finally {
      btn.disabled = false;
      btn.textContent = "Ask Claude again";
    }
  });
  return wrap;
}

// On the hosted site a check is paid for by the visitor's own key, or by
// the owner's dev code. The key lives in this tab only; the code is kept
// in this browser. Returns the headers to send, or null when there are none.
function hostedCredentials() {
  const read = (store, name) => {
    try {
      return store.getItem(name) || "";
    } catch {
      return "";
    }
  };
  const write = (store, name, value) => {
    try {
      if (value) store.setItem(name, value);
      else store.removeItem(name);
    } catch {
      // no storage
    }
  };
  const key = $("#checker-key").value.trim();
  const code = $("#checker-code").value.trim();
  write(sessionStorage, "claude:key", key);
  write(localStorage, "claude:code", code);
  if (key) return { "X-Anthropic-Key": key };
  if (code) return { "X-Dev-Code": code };
  return read(sessionStorage, "claude:key") ? { "X-Anthropic-Key": read(sessionStorage, "claude:key") } : null;
}

// The hosted site runs no models, so the answer or picture to check is
// pasted or picked by the visitor.
function setupChecker() {
  try {
    $("#checker-key").value = sessionStorage.getItem("claude:key") || "";
    $("#checker-code").value = localStorage.getItem("claude:code") || "";
  } catch {
    // no storage
  }
  $("#checker-code-box").hidden = !state.claudeHosted?.devCode;
  if ($("#checker-code").value) $("#checker-code-box").open = true;
  const kind = () => document.querySelector("input[name=checker-kind]:checked").value;
  for (const radio of document.querySelectorAll("input[name=checker-kind]")) {
    radio.addEventListener("change", () => {
      $("#checker-text").hidden = kind() !== "text";
      $("#checker-image").hidden = kind() !== "image";
    });
  }
  const readPicture = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("Could not read that file."));
    reader.readAsDataURL(file);
  });
  addCheck($("#checker-anchor"), {
    label: "Ask Claude to check this",
    sent: "what you entered here",
    payload: async () => {
      const model = $("#checker-model").value.trim();
      if (kind() === "text") {
        const answer = $("#checker-answer").value;
        if (!answer.trim()) throw new Error("Paste the model's answer first.");
        return { kind: "text", model, question: $("#checker-question").value, answer };
      }
      const file = $("#checker-file").files[0];
      if (!file) throw new Error("Pick the picture first.");
      if (file.size > 5 * 1024 * 1024) throw new Error("That picture is larger than 5 MB.");
      return { kind: "image", model, image: { media_type: file.type, data: await readPicture(file) }, prompt: $("#checker-prompt").value, negative: $("#checker-negative").value };
    },
  });
  const open = (model = "") => {
    if (model) $("#checker-model").value = model;
    $("#checker").hidden = false;
  };
  $("#open-checker").addEventListener("click", () => open());
  $("#close-checker").addEventListener("click", () => ($("#checker").hidden = true));
  state.openChecker = open;
}

// Conversations outlive the window. Closing it, re-drawing the try box after
// a step, or reloading the page brings the transcript back, and a reply that
// is still streaming keeps going and lands in the transcript.
const chats = new Map();
function chatFor(modelName) {
  let chat = chats.get(modelName);
  if (!chat) {
    let saved = [];
    try {
      saved = JSON.parse(localStorage.getItem(`chat:${modelName}`) || "[]");
    } catch {
      // no storage or a broken entry
    }
    chat = { messages: Array.isArray(saved) ? saved.filter((m) => m && m.role !== "system" && typeof m.content === "string") : [], reply: null, busy: false };
    // Claude's work on an answer that was still going when the page closed
    // cannot pick up again: it is kept as it stood, and said to be cut short.
    for (const m of chat.messages) {
      for (const job of Object.values(m.code ?? {})) if (job?.status === "running") Object.assign(job, { status: "failed", why: "the page was closed before Claude finished" });
      if (m.improve?.status === "running") Object.assign(m.improve, { status: "failed", foot: "The page was closed before this finished." });
    }
    chats.set(modelName, chat);
  }
  return chat;
}
function saveChat(modelName, chat) {
  const kept = chat.messages.filter((m) => m.role !== "system").slice(-200);
  try {
    localStorage.setItem(`chat:${modelName}`, JSON.stringify(kept));
  } catch {
    // Too much for the browser's store, most likely the files: kept by
    // name alone, so the conversation still reads; or no storage at all.
    try {
      localStorage.setItem(`chat:${modelName}`, JSON.stringify(kept.map((m) => (m.files?.length ? { ...m, files: m.files.map(({ name, size }) => ({ name, size })) } : m))));
    } catch {
      // no storage
    }
  }
}
