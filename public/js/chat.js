// HuggingFound's page: the chat box: effort, thinking, replies and hand-offs to Claude.

// ---- effort ---------------------------------------------------------------
// Every model can be asked to work harder or faster. For a chat model,
// thorough turns on its thinking pass (when it has one) and asks it to check
// its work; quick turns thinking off and keeps the answer short. Image
// models spend more steps; speech models search wider. The choice is kept
// per kind in this browser.
// A reply that hits the cap mid-answer is asked to go on, this many times,
// in these words: the answer continues in the same bubble.
const GO_ON_TIMES = 3;
const GO_ON = "Go on from exactly where you stopped, mid-sentence if that is where it was. Do not repeat anything already said and do not summarise.";
const CHAT_EFFORTS = {
  quick: { label: "Quick", hint: "no thinking, short answer", think: false, options: { num_predict: 1200 } },
  standard: { label: "Standard", hint: "the model's defaults", cap: 24576 },
  thorough: { label: "Thorough", hint: "thinks first, checks its work; slower and better", think: true, cap: 49152, system: "Take your time. Think the problem through step by step, consider what could go wrong, and check your work before you answer. Be thorough and precise." },
};
const OTHER_EFFORTS = {
  quick: { label: "Quick", hint: "fastest" },
  standard: { label: "Standard", hint: "the usual pass" },
  thorough: { label: "Thorough", hint: "slower, hears more" },
};
function savedEffort(kind) {
  try {
    const v = localStorage.getItem(`effort:${kind}`);
    return ["quick", "standard", "thorough"].includes(v) ? v : "standard";
  } catch {
    return "standard";
  }
}
function effortHtml(kind, table, note) {
  const current = savedEffort(kind);
  return `<div class="effort" data-kind="${kind}"><span class="effort-title">Effort</span>${Object.entries(table).map(([k, e]) => `<label class="${k === current ? "on" : ""}"><input type="radio" name="effort-${kind}" value="${k}" ${k === current ? "checked" : ""}> <b>${e.label}</b> <span class="muted">${esc(e.hint)}</span></label>`).join("")}${note ? `<small class="muted">${esc(note)}</small>` : ""}</div>`;
}
function wireEffort(box, kind) {
  const el = box.querySelector(`.effort[data-kind="${kind}"]`);
  if (!el) return;
  for (const input of el.querySelectorAll("input")) {
    input.addEventListener("change", () => {
      try {
        localStorage.setItem(`effort:${kind}`, input.value);
      } catch {
        // no storage
      }
      for (const label of el.querySelectorAll("label")) label.classList.toggle("on", label.contains(input));
    });
  }
}
function chosenEffort(box, kind) {
  return box.querySelector(`input[name="effort-${kind}"]:checked`)?.value ?? "standard";
}

function renderChat(box, modelName) {
  const chat = chatFor(modelName);
  box.dataset.model = modelName;
  let savedSystem = "";
  try {
    savedSystem = localStorage.getItem(`system:${modelName}`) || "";
  } catch {
    // no storage
  }
  box.innerHTML = `<h3>Try it</h3>
    <details class="instructions" ${savedSystem ? "open" : ""}>
      <summary>Instructions for the model</summary>
      <textarea id="chat-system" rows="2" placeholder="Who the model is and how it should answer, for example: You are a terse assistant that answers in plain English.">${esc(savedSystem)}</textarea>
      <small class="muted">Sent before every conversation as the system message; models follow this far more than a request typed into the chat. It sets a persona and rules, and it cannot change what a model was trained to refuse.</small>
    </details>
    ${effortHtml("chat", CHAT_EFFORTS, "")}
    ${claudeAvailable() ? `<label class="check handoff" title="Before your message goes to the model, Claude reads it and names the parts this model is likely to get wrong. The model writes the rest, says what it leaves to Claude, and leaves marked stubs; Claude can then write those parts from the button under the answer."><input type="checkbox" id="chat-handoff" ${handoffOn() ? "checked" : ""}> Hand the hard parts to Claude <small class="muted">for coding requests: the model writes what it can, Claude the rest</small></label>` : ""}
    <div class="chat">
      <div class="chat-tools"><span class="muted small">${chat.messages.length ? "The conversation is kept in this browser until you start a new one." : `Ask anything; the answer comes from ${esc(modelName)} on ${state.plan?.remote ? "the rented GPU" : "this computer"}.`}</span><span class="tools-row"><button class="ghost" id="chat-download" ${chat.messages.length ? "" : "hidden"}>Download</button><button class="ghost" id="chat-clear">New chat</button></span></div>
      <div class="messages" id="messages"></div>
      <div class="chat-progress" id="chat-progress" ${chat.busy ? "" : "hidden"}><div class="progress"><div class="fill"></div></div><div class="chat-progress-row"><span class="progress-text muted small"></span><button class="ghost" id="chat-stop">Stop</button></div><div class="chat-held" hidden></div></div>
      <div class="chat-attach"><button class="ghost" id="chat-attach-files" title="Code or text files the model reads with your message">Attach files</button><button class="ghost" id="chat-attach-folder" title="Every code and text file under a folder, leaving out node_modules, .git, build output and anything binary">Attach a folder</button><input type="file" id="chat-files" multiple hidden><input type="file" id="chat-folder" webkitdirectory multiple hidden><span class="chat-chips" id="chat-chips"></span></div>
      <div class="chat-input">
        <textarea id="chat-text" placeholder="Type a message" rows="2"></textarea>
        <button class="primary" id="chat-send" ${chat.busy ? "disabled" : ""}>Send</button>
      </div>
    </div>`;
  const list = $("#messages");
  const questionFor = (m) => {
    const at = chat.messages.indexOf(m);
    return chat.messages.slice(0, at).reverse().find((x) => x.role === "user")?.content ?? "";
  };
  // Each finished answer has one control: Claude checks it or revises it,
  // or another model revises it; the question is the user turn before it.
  const checkFor = (el, m) => {
    codeTools(el, m);
    if (m.chain?.length) {
      const chain = document.createElement("div");
      chain.className = "chain";
      chain.textContent = chainText(modelName, m.chain);
      el.after(chain);
      el = chain;
    }
    addImprove(el, {
      kind: "text",
      current: modelName,
      check: {
        sent: "your question and this answer",
        saved: m.review ?? "",
        payload: () => ({ kind: "text", model: modelName, question: questionFor(m), answer: m.content, system: chat.messages[0]?.role === "system" ? chat.messages[0].content : "" }),
        onDone: (text) => {
          m.review = text;
          saveChat(modelName, chat);
        },
      },
      context: () => ({ question: questionFor(m), answer: m.content, system: chat.messages[0]?.role === "system" ? chat.messages[0].content : "" }),
      memo: m,
      persist: () => saveChat(modelName, chat),
      onUse: (text, by, request) => {
        const revised = { role: "assistant", content: text, chain: [...(m.chain ?? []), { by, request }] };
        chat.messages.push(revised);
        saveChat(modelName, chat);
        const shown = addMsg("assistant", text);
        checkFor(shown, revised);
        list.scrollTop = list.scrollHeight;
      },
    });
  };
  for (const m of chat.messages) {
    if (m.role === "system") continue;
    const el = addMsg(m.role, m.content);
    if (m.role === "user" && m.files?.length) showFiles(el, m.files);
    if (m.role === "user" && m.handoff) showHandoff(el, m);
    if (m.role === "assistant" && (m.thinking || m.note)) {
      el.textContent = "";
      if (m.thinking) el.append(thinkingFold(m.thinking, false));
      const body = document.createElement("div");
      renderRich(body, m.content);
      el.append(...body.childNodes);
      if (m.note) {
        const n = document.createElement("p");
        n.className = "msg-note muted small";
        n.textContent = m.note;
        el.append(n);
      }
    }
    if (m.role === "assistant") checkFor(el, m);
  }
  if (chat.busy) {
    const out = addMsg("assistant", chat.reply ?? "");
    out.id = "chat-live";
    // A reply still coming shows as it stands: its thinking folded above it.
    if (chat.thinking) {
      out.textContent = "";
      out.append(thinkingFold(chat.thinking, !chat.reply));
      if (chat.reply) out.append(document.createTextNode(chat.reply));
    }
    if (!chat.reply && !chat.thinking) out.classList.add("pending");
  }
  list.scrollTop = list.scrollHeight;
  const messages = chat.messages;
  const mine = () => $("#try")?.dataset.model === modelName;
  const paint = (text, pending = false, thinking = "") => {
    const el = $("#chat-live");
    if (!el) return;
    const stick = nearBottom(el.parentElement);
    el.textContent = "";
    if (thinking) el.append(thinkingFold(thinking, !text));
    if (text) el.append(document.createTextNode(text));
    // Empty while the model thinks: the bubble keeps saying so.
    el.classList.toggle("pending", pending || (!text && !thinking));
    if (stick) el.parentElement.scrollTop = el.parentElement.scrollHeight;
  };
  // Painted at most a few times a second: a long think is thousands of
  // pieces, and drawing each would bog the page down.
  let paintTimer = null;
  let paintArgs = null;
  const paintSoon = (text, thinking) => {
    paintArgs = [text, false, thinking];
    if (paintTimer) return;
    paintTimer = setTimeout(() => {
      paintTimer = null;
      paint(...paintArgs);
    }, 200);
  };
  // The finished answer: its thinking folded above it, its pictures shown,
  // and a note when it stopped at the length limit.
  const paintFinal = (el, m) => {
    clearTimeout(paintTimer);
    paintTimer = null;
    el.textContent = "";
    el.classList.remove("pending");
    if (m.content) markMade();
    const body = document.createElement("div");
    renderRich(body, m.content);
    if (m.thinking) el.append(thinkingFold(m.thinking, false));
    el.append(...body.childNodes);
    if (m.note) {
      const n = document.createElement("p");
      n.className = "msg-note muted small";
      n.textContent = m.note;
      el.append(n);
    }
  };
  const send = async () => {
    if (chat.busy) return;
    const typed = $("#chat-text").value.trim();
    const files = chat.pending ?? [];
    if (!typed && !files.length) return;
    const text = typed || "Please read the attached files.";
    // A model that writes cannot draw; asking it for a picture gets an
    // apology and a description. Say so first, with the way to a model that can.
    if (!chat.pictureOk && asksForPicture(text) && ["text", "vision"].includes(makesOf(state.model ?? {}).kind)) {
      $("#messages").querySelector(".picture-note")?.remove();
      const note = document.createElement("div");
      note.className = "picture-note notice warn";
      note.innerHTML = `<b>${esc(modelName.split("/").pop())} writes text only.</b> It cannot make a picture; at most it describes one. <span class="tools-row"><button class="primary" id="note-images">Find an image model</button><button class="ghost" id="note-send">Send anyway</button><button class="ghost" id="note-dismiss">Never mind</button></span>`;
      $("#messages").appendChild(note);
      $("#messages").scrollTop = $("#messages").scrollHeight;
      note.querySelector("#note-images").addEventListener("click", () => {
        $("#modal").hidden = true;
        state.open = null;
        $("#nav-browse").click();
        document.querySelector('.tab[data-tab="images"]')?.click();
      });
      note.querySelector("#note-send").addEventListener("click", () => {
        chat.pictureOk = true;
        note.remove();
        send();
      });
      note.querySelector("#note-dismiss").addEventListener("click", () => note.remove());
      return;
    }
    $("#chat-text").value = "";
    chat.draft = "";
    const system = $("#chat-system").value.trim();
    try {
      localStorage.setItem(`system:${modelName}`, system);
    } catch {
      // no storage
    }
    if (system && messages[0]?.role !== "system") messages.unshift({ role: "system", content: system });
    else if (system) messages[0].content = system;
    else if (messages[0]?.role === "system") messages.shift();
    // The files go with the words, each under its name in a fenced block;
    // the bubble shows the words and the files folded under them.
    const userMsg = { role: "user", content: text, ...(files.length ? { files } : {}) };
    const asked = files.length ? withFiles(text, files) : text;
    chat.pending = [];
    drawChips();
    messages.push(userMsg);
    saveChat(modelName, chat);
    const userEl = addMsg("user", text);
    if (files.length) showFiles(userEl, files);
    $("#chat-download").hidden = false;
    const out = addMsg("assistant", "");
    out.id = "chat-live";
    out.classList.add("pending");
    chat.busy = true;
    state.chatBusy = (state.chatBusy ?? 0) + 1;
    chat.reply = "";
    chat.thinking = "";
    $("#chat-send").disabled = true;
    let reply = "";
    let thinking = "";
    // Stop ends the reply here; the machine is told by the dropped line.
    const ctl = new AbortController();
    chat.abort = () => ctl.abort();
    // For the person's own record of the models they use (my-models.js).
    const used = { model: state.model?.id, at: Date.now(), where: state.hosted || (state.chatServer?.url && state.rental?.rented) ? "rented" : "local" };
    const effortName = chosenEffort(box, "chat");
    const meter = chatMeter(modelName, effortName);
    let done = null;
    try {
      meter.start();
      // The effort shapes this one request: a care instruction joins the
      // system message, thinking is turned on or off, the length capped.
      const effort = CHAT_EFFORTS[effortName] ?? CHAT_EFFORTS.standard;
      // Handing the hard parts to Claude: Claude names them first, and the
      // model is asked to write the rest and leave marked stubs for them.
      if ($("#chat-handoff")?.checked && claudeAvailable()) {
        meter.note("Claude is reading the request for the parts to leave to it");
        const plan = await claudeText({ kind: "code", mode: "handoff-plan", question: asked, model: modelName }, null, (st) => meter.note(st.status === "thinking" ? "Claude is reading the request for the parts to leave to it (thinking)" : "Claude is reading the request for the parts to leave to it"));
        const parts = parseHandoffParts(plan.text);
        userMsg.sent = handoffPrompt(asked, parts);
        userMsg.handoff = { parts, why: plan.text ? "" : plan.why };
        saveChat(modelName, chat);
        showHandoff(userEl, userMsg);
        meter.note("");
      }
      const sent = messages.map(({ role, content, sent: asSent, files: withF }) => ({ role, content: asSent ?? (withF?.length ? withFiles(content, withF) : content) }));
      if (effort.system) {
        if (sent[0]?.role === "system") sent[0] = { role: "system", content: `${sent[0].content}\n\n${effort.system}` };
        else sent.unshift({ role: "system", content: effort.system });
      }
      const body = { model: modelName, messages: sent };
      if (typeof effort.think === "boolean") body.think = effort.think;
      // Every reply has an end: a model thinking in circles stops at the cap
      // instead of holding the machine for hours.
      if (effort.options || effort.cap) body.options = { ...(effort.cap ? { num_predict: effort.cap } : {}), ...(effort.options ?? {}) };
      // A conversation longer than Ollama's usual window of 4096 tokens,
      // files attached or not, would have its start cut off in silence:
      // the window is set to hold it all, and the answer after it.
      const room = contextFor(sent, body.options?.num_predict ?? 2048);
      if (room) body.options = { ...(body.options ?? {}), num_ctx: room };
      // One request to the model, its words streamed into the bubble as they come.
      const run = async (reqBody) => {
        let res = await chatRequest(reqBody, ctl.signal);
        let why = res.ok ? "" : await res.text().catch(() => "");
        // A model without a thinking pass refuses the knob; ask again without it.
        if (!res.ok && "think" in reqBody && /think/i.test(why)) {
          delete reqBody.think;
          res = await chatRequest(reqBody, ctl.signal);
          why = res.ok ? "" : await res.text().catch(() => "");
        }
        if (!res.ok) {
          let explained = "";
          try {
            explained = String(JSON.parse(why)?.error ?? "");
          } catch {
            explained = "";
          }
          throw new Error(res.status === 403 && (chatDirect() || chatViaAgent()) ? refusedByMachine(why, messages.flatMap((m) => m.files ?? [])) : explained || `Ollama replied HTTP ${res.status}. Is it running and is the model downloaded?`);
        }
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        let finished = null;
        for (;;) {
          const { value, done: end } = await reader.read();
          if (end) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop();
          for (const line of lines) {
            if (!line.trim()) continue;
            const j = JSON.parse(line);
            if (j.error) throw new Error(plainOllamaError(j.error));
            // The model's thinking comes apart from its answer: shown as it
            // comes, folded, so a long think is seen to be going on.
            const th = j.message?.thinking ?? "";
            const piece = j.message?.content ?? "";
            if (th) thinking += th;
            if (piece) reply += piece;
            if (th || piece) meter.token(piece ? "answer" : "thinking");
            if (j.done) finished = j;
            chat.reply = reply;
            chat.thinking = thinking;
            paintSoon(reply, thinking);
          }
        }
        return finished;
      };
      done = await run(body);
      // Thinking, and then no answer: the budget spent on it, the model
      // closing its thinking and stopping, or the stream ending without
      // a last line. Asked again at once to answer from its notes, with
      // thinking off, so the work is not lost; the thinking stays folded
      // above the answer.
      const silence = (d) => (d?.done_reason === "length" ? "length" : d ? "stop" : "cut");
      const first = silence(done);
      let fromNotes = "";
      if (!reply.trim() && thinking.trim()) {
        fromNotes = first;
        meter.note(first === "length" ? "It thought for the whole limit; asking it to answer from its notes" : "It thought but gave no answer; asking it to answer from its notes");
        const notes = thinking.trim().split(/\s+/).slice(-3000).join(" ");
        done = await run({ ...body, think: false, messages: [...sent, { role: "assistant", content: `My notes so far, before answering:\n${notes}` }, { role: "user", content: "Stop thinking and answer now, directly and completely, from your notes above. Where something is unknown, say what you would check next." }] });
        meter.note("");
      }
      // Stopped at the cap in the middle of an answer: asked to go on from
      // where it stopped, into the same reply, thinking off, up to three
      // times, each ask with the window sized for the longer conversation.
      // A reply can so run to four times the cap, while a model going in
      // circles still comes to an end.
      let continued = 0;
      while (done?.done_reason === "length" && reply.trim() && continued < GO_ON_TIMES) {
        continued++;
        meter.note(`It reached the length limit; asking it to go on (${continued} of ${GO_ON_TIMES})`);
        const more = [...sent, { role: "assistant", content: reply }, { role: "user", content: GO_ON }];
        const wider = contextFor(more, body.options?.num_predict ?? 2048);
        done = await run({ ...body, think: false, messages: more, options: { ...(body.options ?? {}), ...(wider ? { num_ctx: wider } : {}) } });
        meter.note("");
      }
      const said = { role: "assistant", content: reply, ...(thinking ? { thinking } : {}) };
      // Stopped at the cap, or with nothing said: said, with the way on.
      const cap = body.options?.num_predict ?? "";
      const thought = { length: `It thought for the whole length limit (${cap} tokens) without starting the answer`, stop: `It finished thinking (about ${thinking.trim().split(/\s+/).length.toLocaleString()} words) and stopped without an answer`, cut: "Its reply ended during the thinking, before any answer" }[fromNotes];
      const goneOn = continued ? `asked to go on ${continued} time${continued === 1 ? "" : "s"}` : "";
      if (reply.trim()) {
        if (done?.done_reason === "length") said.note = `It stopped at the length limit of ${cap || "the model's"} tokens${goneOn ? `, after being ${goneOn}` : ""}; ask it to go on.`;
        else if (fromNotes) said.note = `${thought}, so it was asked again to answer from its notes, with thinking off.`;
        else if (goneOn) said.note = `It passed the length limit of ${cap} tokens and was ${goneOn}; the reply above is in one piece.`;
      } else if (fromNotes) said.note = `${thought}, was asked to answer from its notes with thinking off, and ${silence(done) === "length" ? "ran out again" : silence(done) === "cut" ? "its reply ended again" : "still said nothing"}. Ask at Quick, or narrow the question.`;
      else if (!done) said.note = thinking.trim() ? "Its reply ended during the thinking, before any answer. Ask again." : "The reply ended before the model said anything. Ask again; if it happens twice, stop and start the machine from the bar.";
      else if (done.done_reason === "length") said.note = `It reached the length limit (${cap} tokens) without saying anything. Ask at Quick, or narrow the question.`;
      else said.note = "The model ended its turn without saying anything. Ask again, or ask at Quick.";
      messages.push(said);
      saveChat(modelName, chat);
      meter.finish(done?.eval_count);
      const live = $("#chat-live");
      if (live && mine()) {
        const stick = nearBottom(live.parentElement);
        // The finished answer shows its pictures; while it streamed it was plain text.
        paintFinal(live, said);
        if (reply.trim()) checkFor(live, said);
        if (stick) live.parentElement.scrollTop = live.parentElement.scrollHeight;
      }
    } catch (err) {
      const stopped = ctl.signal.aborted;
      meter.finish(null, stopped ? "stopped" : "failed");
      paint(`${reply}${reply ? "\n\n" : ""}${stopped ? "Stopped." : `Something went wrong: ${err.message}`}`, false, thinking);
      if (reply) {
        messages.push({ role: "assistant", content: reply, ...(thinking ? { thinking } : {}) });
        saveChat(modelName, chat);
      }
    } finally {
      chat.busy = false;
      chat.abort = null;
      state.chatBusy--;
      chat.reply = null;
      chat.thinking = null;
      // Counted once the model said or thought something; a request that never reached it is not a use.
      if (reply || thinking || done) reportUse(used.model, used.where, (Date.now() - used.at) / 1000);
      $("#chat-live")?.removeAttribute("id");
      if (mine()) $("#chat-send").disabled = false;
    }
  };
  wireEffort(box, "chat");
  $("#chat-handoff")?.addEventListener("change", (e) => {
    try {
      localStorage.setItem("handoff:chat", e.target.checked ? "1" : "");
    } catch {
      // no storage: the switch lasts as long as the window
    }
  });
  // Claude on a code answer: a check that fixes it, and, when the model
  // handed parts off, those parts written to fit. Each result can join the
  // conversation as Claude's version.
  function codeTools(el, m) {
    if (!claudeAvailable() || m.role !== "assistant" || !hasCode(m.content)) return;
    const asked = chat.messages.slice(0, chat.messages.indexOf(m)).reverse().find((x) => x.role === "user");
    const handed = /HANDOFF TO CLAUDE/i.test(m.content) || Boolean(asked?.handoff);
    const row = document.createElement("div");
    row.className = "code-tools";
    row.innerHTML = `<button class="ghost code-fix">Claude: check and fix the code</button>${handed ? `<button class="ghost code-finish">Claude: write the parts handed to it</button>` : ""}<div class="code-result" hidden><div class="code-head"></div><div class="code-progress" hidden><div class="progress"><div class="fill"></div></div><div class="progress-text muted small"></div></div><div class="code-body"></div><div class="code-foot muted small"></div></div>`;
    el.after(row);
    // This window's row is the one a running job draws into; a window
    // opened again takes over, and the job goes on drawing there.
    codeRows.set(m, row);
    const last = m.code?.lastMode;
    if (last && m.code[last]) drawCodeJob(m, last);
    row.querySelector(".code-fix").addEventListener("click", () => runCodeJob(m, "fix", asked));
    row.querySelector(".code-finish")?.addEventListener("click", () => runCodeJob(m, "finish", asked));
  }
  // Draws a code job from what is kept on the answer: its progress while it
  // runs, what Claude found or wrote, and the button to add its version.
  function drawCodeJob(m, mode) {
    const row = codeRows.get(m);
    const job = m.code?.[mode];
    if (!row?.isConnected || !job) return;
    const out = row.querySelector(".code-result");
    const head = out.querySelector(".code-head");
    const bar = out.querySelector(".code-progress");
    const body = out.querySelector(".code-body");
    const foot = out.querySelector(".code-foot");
    const running = job.status === "running";
    for (const b of row.querySelectorAll(":scope > button")) b.disabled = running;
    out.hidden = false;
    const fix = mode === "fix";
    head.textContent = running ? (fix ? "Claude is checking the code" : "Claude is writing the parts handed to it") : job.status === "failed" ? (fix ? "Claude's check" : "Claude's parts") : fix ? "Claude checked the code" : "Claude wrote the parts handed to it";
    const sep = fix ? "=== Corrected ===" : "=== Finished ===";
    const [lead, rest] = String(job.text ?? "").split(sep);
    body.textContent = (lead ?? "").trim();
    bar.hidden = !running;
    if (running) {
      const secs = Math.round((Date.now() - job.started) / 1000);
      const expect = Math.max(400, m.content.length * 1.1);
      const pct = Math.min(97, Math.round(((rest?.length ?? 0) / expect) * 100));
      bar.querySelector(".fill").style.width = `${job.text ? (rest == null ? 2 : pct) : 0}%`;
      bar.querySelector(".progress-text").textContent = !job.text ? (job.phase === "thinking" ? `Claude is thinking it through · ${secs} s` : `Waiting for Claude to start · ${secs} s`) : rest == null ? `Writing what it found · ${secs} s` : `Writing the ${fix ? "corrected" : "finished"} code · ${rest.split("\n").length} lines · about ${pct}% · ${secs} s`;
      foot.textContent = "Sent to Anthropic: your request and this answer.";
      return;
    }
    foot.textContent = "";
    if (job.status === "failed") {
      foot.textContent = `This did not finish: ${job.why}.`;
      return;
    }
    if (!rest?.trim()) {
      foot.textContent = "Claude gave no code with it.";
      return;
    }
    const add = useButton(job.added ? "Added below" : fix ? "Add the corrected version to the chat" : "Add the finished program to the chat", () => {
      const done = { role: "assistant", content: rest.trim(), chain: [...(m.chain ?? []), { by: "Claude", request: fix ? "checked and fixed the code" : "wrote the parts handed to it" }] };
      chat.messages.push(done);
      job.added = true;
      saveChat(modelName, chat);
      const shown = addMsg("assistant", done.content);
      checkFor(shown, done);
      list.scrollTop = list.scrollHeight;
      add.disabled = true;
      add.textContent = "Added below";
    });
    add.disabled = Boolean(job.added);
    foot.append(add);
  }
  async function runCodeJob(m, mode, asked) {
    m.code ??= {};
    const job = (m.code[mode] = { status: "running", text: "", phase: "waiting", started: Date.now() });
    m.code.lastMode = mode;
    drawCodeJob(m, mode);
    // The clock in the progress line moves while Claude says nothing.
    const tick = setInterval(() => drawCodeJob(m, mode), 1000);
    const got = await claudeText({ kind: "code", mode, model: modelName, question: asked?.content ?? "", answer: m.content }, (sofar) => {
      job.text = sofar;
      drawCodeJob(m, mode);
    }, (st) => {
      job.phase = st.status;
    });
    clearInterval(tick);
    Object.assign(job, got.text ? { status: "done", text: got.text } : { status: "failed", why: got.why });
    saveChat(modelName, chat);
    drawCodeJob(m, mode);
  }
  $("#chat-send").addEventListener("click", send);
  // Files for the model to read: chosen one by one or as a folder, shown
  // as chips until the message goes, with how much of the window they take.
  const drawChips = () => {
    const out = $("#chat-chips");
    if (!out) return;
    const files = chat.pending ?? [];
    out.innerHTML = files.map((f, i) => `<span class="chip" title="${esc(f.name)}${f.binary ? ", an executable read as its header and strings, not run" : ""}">${esc(f.name.split("/").pop())} <small>${esc(sizeText(f.size))}${f.binary ? ", binary" : ""}</small><button type="button" class="chip-off" data-i="${i}" aria-label="Remove ${esc(f.name)}">×</button></span>`).join("");
    if (files.length) {
      const tokens = files.reduce((n, f) => n + tokensOf(f.text), 0);
      const note = document.createElement("span");
      note.className = `muted small chip-note${tokens > 24000 ? " warn" : ""}`;
      note.textContent = `${files.length} file${files.length === 1 ? "" : "s"}, about ${tokens.toLocaleString()} tokens${tokens > 24000 ? "; more than most models hold at once, so the model may miss parts" : ""}`;
      out.appendChild(note);
    }
    for (const b of out.querySelectorAll(".chip-off")) b.addEventListener("click", () => {
      chat.pending.splice(Number(b.dataset.i), 1);
      drawChips();
    });
  };
  const takeFiles = async (list, folder) => {
    const { files, skipped } = await readAttachments(list, folder);
    chat.pending = [...(chat.pending ?? []), ...files].slice(0, MAX_FILES);
    drawChips();
    if (skipped.length) notice(`${skipped.length} file${skipped.length === 1 ? "" : "s"} left out: ${skipped.slice(0, 3).join("; ")}${skipped.length > 3 ? "; …" : ""}`, "warn");
    $("#chat-text")?.focus();
  };
  $("#chat-attach-files")?.addEventListener("click", () => $("#chat-files").click());
  $("#chat-attach-folder")?.addEventListener("click", () => $("#chat-folder").click());
  $("#chat-files")?.addEventListener("change", (e) => takeFiles(e.target.files, false).then(() => (e.target.value = "")));
  $("#chat-folder")?.addEventListener("change", (e) => takeFiles(e.target.files, true).then(() => (e.target.value = "")));
  drawChips();
  $("#chat-stop").addEventListener("click", () => chat.abort?.());
  $("#chat-download").addEventListener("click", () => {
    const lines = [`# ${modelName}`, ""];
    for (const m of chat.messages) {
      if (m.role === "system") lines.push(`_Instructions: ${m.content}_`, "");
      else lines.push(`**${m.role === "user" ? "You" : m.chain?.length ? chainText(modelName, m.chain) : modelName}:**${m.files?.length ? ` _(with ${m.files.map((f) => f.name).join(", ")})_` : ""}`, "", m.content, "");
    }
    saveText(`${modelName.replace(/[^\w.-]+/g, "-")}-conversation.md`, lines.join("\n"));
  });
  $("#chat-clear").addEventListener("click", () => {
    if (chat.busy) return;
    chat.messages.length = 0;
    chat.pending = [];
    saveChat(modelName, chat);
    renderChat(box, modelName);
    renderRemove(box, state.model, state.plan);
    renderFeatureTest(box, modelName);
  });
  // What is being typed stays with the conversation while the window is away.
  $("#chat-text").value = chat.draft ?? "";
  $("#chat-text").addEventListener("input", (e) => (chat.draft = e.target.value));
  $("#chat-text").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  });
}

// The window row each answer's Claude work draws into, newest window first.
const codeRows = new WeakMap();

// Handing the hard parts of a coding request to Claude. Claude names them
// (Part lines); the model is asked to write the rest, say what it leaves,
// and leave a stub for each, marked so that Claude can find and write it.
function handoffOn() {
  try {
    return localStorage.getItem("handoff:chat") === "1";
  } catch {
    return false;
  }
}
function parseHandoffParts(text) {
  const parts = [];
  for (const raw of String(text ?? "").split("\n")) {
    const m = raw.replace(/[*_`]+/g, "").trim().match(/^(?:[-\u2022]\s*)?part\s*:\s*(.+)$/i);
    if (!m || /^none\.?$/i.test(m[1].trim())) continue;
    const [name, what = "", why = ""] = m[1].split("|").map((x) => x.trim());
    if (name) parts.push({ name, what, why });
  }
  return parts.slice(0, 4);
}
function handoffPrompt(text, parts) {
  const named = parts.length ? `Claude suggests leaving these to it:\n${parts.map((p) => `- ${p.name}${p.what ? `: ${p.what}` : ""}`).join("\n")}\nAlso leave any other part you are not confident you can get right.` : "Leave to Claude any part you are not confident you can get right.";
  return `${text}

---
How to do this: write every part you can do well, complete and runnable. Claude, a larger model, will write the hardest parts afterwards, so leave those to it instead of guessing.
${named}
For each part you leave to Claude:
1. Begin your answer by saying in a sentence or two which parts you are leaving to Claude and why.
2. In the code, write a stub with the exact name, parameters and return value that the rest of your code calls. Its body is a comment that starts with "HANDOFF TO CLAUDE: <the part's name>", followed by a method description: what it must do, its inputs and outputs, the edge cases, and how your code uses it.
3. Call the stub from your code as if it already worked, so that the program runs once Claude fills it in.`;
}
// Under a request sent this way: what Claude named, and the words the model got.
function showHandoff(el, m) {
  el.parentElement?.querySelector(`.handoff-note[data-for="${CSS.escape(String(m.content).slice(0, 40))}"]`)?.remove();
  const d = document.createElement("details");
  d.className = "handoff-note muted small";
  d.dataset.for = String(m.content).slice(0, 40);
  const parts = m.handoff?.parts ?? [];
  const summary = document.createElement("summary");
  summary.textContent = parts.length ? `Claude named the parts to leave to it: ${parts.map((p) => p.name).join(", ")}` : m.handoff?.why ? `Claude could not read the request (${m.handoff.why}); the model was asked to leave what it is unsure of` : "Claude found nothing this model should leave to it; the model may still leave what it is unsure of";
  const body = document.createElement("div");
  body.className = "handoff-body";
  body.textContent = `${parts.map((p) => `${p.name}: ${p.what}${p.why ? ` (${p.why})` : ""}`).join("\n")}${parts.length ? "\n\n" : ""}What the model was sent:\n${m.sent ?? m.content}`;
  d.append(summary, body);
  el.after(d);
}
const hasCode = (text) => /```|HANDOFF TO CLAUDE/i.test(String(text ?? ""));

// A reply's thinking, folded above its answer: the summary says how much,
// and opening it shows the text (the last part of it while it streams).
// Whether it is open is remembered for the next one.
function thinkingFold(text, live) {
  const d = document.createElement("details");
  d.className = "thinking";
  d.open = Boolean(state.showThinking);
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const summary = document.createElement("summary");
  summary.textContent = `${live ? "Thinking" : "Thought it through"} · about ${words.toLocaleString()} words`;
  const body = document.createElement("div");
  body.className = "thinking-text";
  body.textContent = live && text.length > 8000 ? `…${text.slice(-8000)}` : text;
  d.append(summary, body);
  d.addEventListener("toggle", () => (state.showThinking = d.open));
  if (live) requestAnimationFrame(() => (body.scrollTop = body.scrollHeight));
  return d;
}

// How far along a reply is. A model does not say how long its answer will
// be, so the share is a guess from this model's own past replies at this
// effort (the length it used, learned as it goes), with a first guess
// before there are any; the rate and the count are exact. Waiting with no
// first word is said too, with the way to free a machine held up by an
// earlier reply.
const CHAT_EXPECT = { quick: 350, standard: 2500, thorough: 6000 };
function chatMeter(model, effort) {
  const key = `chatTokens:${model}:${effort}`;
  let expected = 0;
  try {
    expected = Number(localStorage.getItem(key)) || 0;
  } catch {
    expected = 0;
  }
  const learned = expected > 0;
  if (!learned) expected = CHAT_EXPECT[effort] ?? 2500;
  let started = 0;
  let first = 0;
  let tokens = 0;
  let thought = 0;
  let phase = "thinking";
  let timer = null;
  let note = "";
  const draw = () => {
    const box = $("#chat-progress");
    if (!box) return;
    box.hidden = false;
    const now = performance.now();
    const text = box.querySelector(".progress-text");
    const fill = box.querySelector(".fill");
    const held = box.querySelector(".chat-held");
    if (!tokens) {
      const waited = (now - started) / 1000;
      fill.style.width = "0%";
      text.textContent = note ? `${note}, ${Math.round(waited)} s` : waited < 3 ? "Sending" : `Waiting for the model to start, ${Math.round(waited)} s`;
      if (!note && waited > 30 && held.hidden) chatHeld(held);
      return;
    }
    held.hidden = true;
    const secs = (now - first) / 1000;
    const rate = secs > 0.5 ? tokens / secs : 0;
    const over = tokens >= expected;
    const pct = over ? 97 : Math.min(97, Math.round((tokens / expected) * 100));
    fill.style.width = `${pct}%`;
    const left = !over && rate ? (expected - tokens) / rate : null;
    const what = phase === "thinking" ? "Thinking" : `Writing the answer${thought ? ` after ${thought.toLocaleString()} tokens of thinking` : ""}`;
    text.textContent = `${what} · ${tokens.toLocaleString()} tokens${rate ? `, ${Math.round(rate)} a second` : ""} · about ${pct}%${left != null ? `, ${shortDuration(left)} left` : ", longer than its replies usually run"}${learned ? "" : " (a first guess; it learns this model's lengths)"}`;
  };
  return {
    start() {
      started = performance.now();
      draw();
      timer = setInterval(draw, 500);
    },
    // Something before the model starts (Claude reading the request): said
    // in the row, and the wait for the model counted from its end.
    note(text) {
      note = text;
      if (!text) started = performance.now();
      draw();
    },
    token(kind) {
      if (!tokens) first = performance.now();
      tokens++;
      if (kind === "thinking") thought++;
      phase = kind;
    },
    finish(count, how = "done") {
      clearInterval(timer);
      const n = Number(count) || tokens;
      if (how === "done" && n > 0) {
        try {
          localStorage.setItem(key, String(learned ? Math.round(expected * 0.6 + n * 0.4) : n));
        } catch {
          // no storage: the first guess stays
        }
      }
      const box = $("#chat-progress");
      if (box) box.hidden = true;
    },
  };
}
// The model has not started: on a rented machine that is almost always an
// earlier reply still going there (the page that asked for it left, or it
// thinks at length), since Ollama answers one request at a time.
function chatHeld(held) {
  const r = state.rental;
  const rented = Boolean(r?.rented);
  const canFree = rented && r.agent && Number(r.agentVersion) >= 23;
  held.hidden = false;
  held.innerHTML = `<p class="muted small">${rented ? "The model has not started on this yet. The machine is most likely still busy with an earlier reply, one left running or a long think: it answers one request at a time. A model loading for the first time also takes a minute." : "The model has not started on this yet: it may be loading, or busy with an earlier reply."}</p>${canFree ? `<button class="ghost" id="chat-free">Free the machine</button>` : rented ? `<p class="muted small">To clear it, Stop and then Start the machine from the bar; its models stay.</p>` : ""}`;
  held.querySelector("#chat-free")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "Freeing the machine";
    const res = await fetch(`${r.agent}/ollama/restart`, { method: "POST", headers: agentHeaders() }).catch(() => null);
    held.innerHTML = `<p class="muted small">${res?.ok ? "Freed: the machine's chat server was restarted and every reply on it dropped, this one too. Send your message again." : `Could not free it (${res ? `HTTP ${res.status}` : "no answer"}). Stop and then Start the machine from the bar.`}</p>`;
  });
}

// On the hosted site the browser talks to the rented GPU itself, so what is
// said to the model never passes through the site; on a computer the app's
// own server relays to Ollama.
// Ollama's own errors, in the words of what to do about them.
function plainOllamaError(text) {
  const m = /request \((\d+) tokens\) exceeds the available context size \((\d+) tokens\)/i.exec(String(text));
  if (m) return `This conversation comes to about ${Number(m[1]).toLocaleString()} tokens and the model holds ${Number(m[2]).toLocaleString()} at most. That is the model's own limit, and the window is already set as large as it goes, so the conversation has to get smaller: start a new chat with fewer or smaller files, or ask a model with a longer context (the model's card says how long).`;
  return String(text);
}
function chatDirect() {
  return Boolean(state.hosted && state.chatServer?.direct && state.chatServer.url);
}
// From image 28 the machine's agent carries the chat to Ollama, the
// request base64-wrapped: the proxy in front of a machine's addresses
// (Cloudflare, for RunPod's) blocks a plain request whose words look like
// attack code to a web firewall, as a binary file's strings do.
const CHAT_VIA_AGENT = 28;
function chatViaAgent() {
  // The rental's agent even when the site holds no chat address for the
  // machine. The agent's version is known once the machine has been
  // asked; until then the agent is tried, and an older image says 404.
  if (!state.hosted) return "";
  const agent = state.chatServer?.agent || (state.rental?.rented ? state.rental.agent : "") || "";
  const v = state.rental?.agentVersion;
  return agent && (v == null || Number(v) >= CHAT_VIA_AGENT) ? agent : "";
}
// On the hosted site a chat has to reach the machine itself; without an
// address for it the site's own route would only say so in a bare line.
function noChatRoute() {
  const r = state.rental;
  if (!r?.rented) return "No machine is rented, and the hosted site runs no models itself. Rent a GPU from the model's window, or run HuggingFound on your own computer.";
  return `The site has no address for the chat server on your machine (${r.id ?? "?"}, ${r.status ?? "status unknown"}${r.ready === false ? ", Ollama not answering the site's check" : ""}). Reload the page; if this stays, stop and start the machine from the bar, which saves its addresses again, or replace it.`;
}
function base64Utf8(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
// What a 403 on the way to the machine means, from its body: a web
// firewall's page (Cloudflare's) means the request never reached the
// machine, most likely over an attached file's contents; anything else
// is Ollama refusing a page from an address it was not rented for.
function refusedByMachine(why = "", files = []) {
  if (/cloudflare|ray id|attention required|<html/i.test(why)) {
    const named = files.length ? `most likely over ${files.slice(0, 3).map((f) => f.name).join(", ")}${files.length > 3 ? " and the others" : ""}: a binary file's strings, or code, read like attack payloads to it, and the files go with every later message of the conversation` : "most likely over something in the conversation that read like an attack payload to it";
    return `The proxy in front of the machine (a web firewall, Cloudflare's) blocked this request before it reached the machine: HTTP 403, ${named}.${chatViaAgent() ? " Even carried by the machine's agent it was blocked; start a new chat without that file." : " A machine on the current image carries chats past that filter: replace the machine from the bar. Until then, start a new chat without that file."}`;
  }
  const site = state.siteOrigin && state.siteOrigin !== location.origin ? state.siteOrigin : "";
  return `The machine refused this page's address, ${location.origin} (HTTP 403 from Ollama there). A machine answers only the addresses it was rented for.${site ? ` This site's own address is ${site}: open it there and try again, or` : " It was rented before this address was allowed:"} replace the machine from the bar, and the new one accepts this address too.`;
}
function chatRequest(body, signal = null) {
  const direct = chatDirect();
  // The site is told only that the machine is in use, so it is not stopped as idle mid-conversation.
  if (direct) api.post("/api/rent/touch", {}).catch(() => {});
  const plain = () => fetch(direct ? `${state.chatServer.url}/api/chat` : "/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, stream: true }), ...(signal ? { signal } : {}) });
  const agent = chatViaAgent();
  if (!agent && state.hosted && !direct) return Promise.reject(new Error(noChatRoute()));
  if (!agent) return plain();
  // An agent from before image 28 has no chat route: the plain way then.
  // A reply the browser could not read at all (the agent down, or the
  // proxy in front of it answering with a page of its own) is tried the
  // plain way too, when there is one; otherwise it is said for what it is.
  return fetch(`${agent}/chat`, { method: "POST", headers: { "Content-Type": "application/json", ...agentHeaders() }, body: JSON.stringify({ b64: base64Utf8(JSON.stringify({ ...body, stream: true })) }), ...(signal ? { signal } : {}) })
    .then((res) => (res.status === 404 || res.status === 405 ? plain() : res))
    .catch((err) => {
      if (signal?.aborted) throw err;
      if (direct) return plain().catch(() => Promise.reject(new Error(machineUnreachable(err))));
      throw new Error(machineUnreachable(err));
    });
}
function machineUnreachable(err) {
  return `The browser could not reach the machine (${err?.message || "no answer"}). Either the agent on it is not answering, or the proxy in front of the machine answered with a page of its own that the browser may not read: an outage, a block, or its limit of 100 seconds without a word. Open the Machine report from the bar; if the agent is not answering, stop and start the machine there.`;
}

// Hands the browser a file to save: a conversation, a transcript.
function saveText(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// "Made by A, revised by Claude (shorter), edited by B (darker sky)".
function chainText(first, chain) {
  return [`Made by ${first}`, ...chain.map((c) => `${c.verb ?? "revised"} by ${c.by}${c.request ? ` (${c.request})` : ""}`)].join(", ");
}

// Whether video models, LoRAs and adult models are on show: always on your
// own copy; on the hosted site once signed in, or a guest with an Anthropic
// key. The server decides and filters; the page only hides what it offers.
function fullAccess() {
  return !state.hosted || Boolean(state.access?.full);
}

// Whether Claude can be asked right now: a key in Settings, a saved key on
// the account, or one typed into the hosted checker.
function claudeAvailable() {
  if (!state.hosted) return Boolean(state.claudeReady);
  return Boolean(state.claudeHosted?.saved) || Boolean(hostedCredentials());
}
