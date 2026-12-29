// The moving examples on the How to use page. Each picture is a piece of the
// real page with made-up contents, played on a loop. The page's own markup
// holds one finished example of each, which is what shows without scripts
// and for anyone who has asked for less motion.
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function type(el, words, ms = 38) {
  for (let i = 0; i <= words.length; i++) {
    el.textContent = words.slice(0, i);
    await wait(ms);
  }
}
async function forever(list, play) {
  for (let i = 0; ; i++) await play(list[i % list.length]);
}

// Step 1: searches typed into the bar, some with a file attached.
const SEARCHES = [
  ["fix the failing tests in my python project"],
  ["a ten second clip of the first snow"],
  ["brighten this photo", "garden.jpg"],
  ["transcribe a meeting", "meeting.m4a"],
  ["turn this clip into slow motion", "surf.mp4"],
  ["find the bug in this code", "server.py"],
];
function searchShot() {
  const shot = $("#shot-search");
  const typed = $(".typed", shot);
  const file = $(".shot-file", shot);
  return forever(SEARCHES, async ([words, attached]) => {
    typed.textContent = "";
    file.hidden = !attached;
    if (attached) file.textContent = attached;
    await wait(attached ? 700 : 300);
    await type(typed, words);
    await wait(1800);
  });
}

// Step 2: result cards, with each part pointed out in turn.
const PARTS = {
  makes: "<b>What it makes.</b> Text, images, video or a transcript.",
  reads: "<b>What it reads.</b> A chat model says whether it was trained on code.",
  fast: "<b>How quick it is.</b> A fast model makes a picture in four steps.",
  local: "<b>Where it runs.</b> No tag means it is small enough for a personal computer.",
  rented: "<b>Where it runs.</b> This one is too big for a personal computer, so it runs on a GPU you rent here.",
  said: "<b>What users say.</b> One or two lines from the model's discussions on Hugging Face.",
  stats: "<b>The numbers.</b> Downloads and likes on Hugging Face, and the size of the download.",
  counts: "<b>The numbers.</b> Downloads and likes on Hugging Face.",
};
const CARDS = [
  {
    name: "Qwen2.5-Coder-7B-Instruct-GGUF",
    tags: [["makes", "makes", "Text only, no pictures"], ["reads", "reads", "Trained on code"]],
    said: ["Found the failing test and fixed it on the first try.", "Quick on a 16 GB laptop, and the code it writes runs."],
    stats: ["412k downloads", "1.9k likes", "about 4.2 GB"],
    order: ["makes", "reads", "said", "stats"],
  },
  {
    name: "SDXL-Lightning",
    tags: [["makes", "makes", "Makes images"], ["fast", "fast", "Fast, 4 steps"]],
    said: ["Clean, sharp pictures in a few seconds.", "Faces and hands come out right more often than not."],
    stats: ["1.2M downloads", "2.4k likes", "about 6.9 GB"],
    order: ["makes", "fast", "said", "stats"],
  },
  {
    name: "Wan2.2-TI2V-5B",
    tags: [["makes", "makes", "Makes video"], ["rented", "runs-at", "Runs on a rented GPU"]],
    said: ["Smooth motion, and it follows the prompt closely.", "The best open video model I have tried so far."],
    stats: ["96k downloads", "2.3k likes"],
    order: ["makes", "rented", "said", "counts"],
  },
];
function cardsShot() {
  const shot = $("#shot-cards");
  const card = $(".model", shot);
  const note = $(".shot-note", shot);
  return forever(CARDS, async (c) => {
    card.classList.remove("pointing");
    card.innerHTML = `<div class="name">${esc(c.name)}</div>
      <div class="meta tags">${c.tags.map(([part, cls, text]) => `<span class="pill ${cls}" data-part="${part}">${esc(text)}</span>`).join("")}</div>
      <div class="said" data-part="said">${c.said.map((line) => `<div class="line"><b>Users</b><span>${esc(line)}</span></div>`).join("")}</div>
      <div class="meta stats" data-part="${c.stats.length > 2 ? "stats" : "counts"}">${c.stats.map((n) => `<span>${esc(n)}</span>`).join("")}</div>`;
    note.textContent = "Every result is a card, and every card is laid out the same way.";
    await wait(1400);
    card.classList.add("pointing");
    for (const part of c.order) {
      for (const el of card.querySelectorAll("[data-part]")) el.classList.toggle("lit", el.dataset.part === part);
      note.innerHTML = PARTS[part];
      await wait(2800);
    }
  });
}

// Step 3: the two places a model runs, each with its own picture.
const LOCAL = { rows: [["ok", "Ollama is installed"], ["load", "Downloading Qwen2.5-Coder-7B, 4.2 GB", "Qwen2.5-Coder-7B downloaded, 4.2 GB"], ["ok", "Ready to use"]] };
const RENTED = {
  sizes: [["24 GB", "most chat and picture models", "$0.34 an hour"], ["48 GB", "video and the larger chat models", "$0.69 an hour"], ["80 GB", "the largest models", "$1.59 an hour"]],
  pick: 1,
  rows: [["ok", "Machine started"], ["load", "Downloading Wan2.2-TI2V-5B onto it", "Wan2.2-TI2V-5B downloaded"], ["ok", "Ready to use, in this same window"]],
};
function runShot(id, run) {
  const shot = $(id);
  const body = $(".run-body", shot);
  const add = async (html, cls = "") => {
    const row = document.createElement("div");
    row.className = `run-row new ${cls}`;
    row.innerHTML = html;
    body.append(row);
    await wait(30);
    row.classList.remove("new");
    return row;
  };
  return forever([run], async () => {
    body.innerHTML = "";
    if (run.sizes) {
      const rows = [];
      for (const [gb, what, price] of run.sizes) rows.push(await add(`<span><b>${gb}</b> <span class="muted">${what}</span></span><span>${price}</span>`));
      await wait(1100);
      rows[run.pick].classList.add("pick");
      await wait(1300);
      body.innerHTML = "";
      const [gb, , price] = run.sizes[run.pick];
      await add(`<span><b>${gb}</b> <span class="muted">example price</span></span><span>${price}</span>`, "pick");
    }
    for (const [kind, text, after] of run.rows) {
      await wait(500);
      if (kind === "ok") {
        await add(esc(text), "ok");
        continue;
      }
      const row = await add(`<span style="flex:1">${esc(text)}<div class="run-track" style="margin-top:8px"><i></i></div></span>`);
      await wait(60);
      $("i", row).style.width = "100%";
      await wait(1900);
      row.className = "run-row ok";
      row.textContent = after;
    }
    await wait(2400);
  });
}

// Step 4: what using each kind of model looks like.
const tiles = (set) => `<div class="use-tiles">${[1, 2, 3, 4].map((n) => `<img src="demo/${set}-${n}.jpg" alt="" width="256" height="256">`).join("")}</div>`;
const USES = [
  { tab: 0, file: "test_orders.py", ask: "why does this test fail?", answer: "The test compares 0.1 + 0.2 to 0.3 with ==, and floats don't add up exactly. Allow a small tolerance in the comparison and it passes.", note: "<b>Chat and code.</b> Type a message, and attach code or text files if you need to." },
  { tab: 1, ask: "the first snow on a quiet street", html: tiles("winter"), note: "<b>Pictures.</b> Describe the picture and choose Fast, Default or Max." },
  { tab: 2, ask: "robins in the garden, ten seconds", html: `<div class="use-clip"><img src="demo/birds-2.jpg" alt="" width="256" height="256"><span>10 second clip, with sound</span></div>`, note: "<b>Video.</b> Describe the clip and choose its length and quality." },
  { tab: 3, file: "meeting.m4a", ask: "", answer: "Thanks, everyone. First item: the release moves to Thursday so the fix can go in with it.", note: "<b>Speech.</b> Choose a recording and get the transcript back." },
];
function useShot() {
  const shot = $("#shot-use");
  const tabs = [...shot.querySelectorAll(".use-tabs span")];
  const file = $(".shot-file", shot);
  const typed = $(".typed", shot);
  const out = $(".use-out", shot);
  const note = $(".shot-note", shot);
  return forever(USES, async (use) => {
    tabs.forEach((t, i) => t.classList.toggle("on", i === use.tab));
    note.innerHTML = use.note;
    out.innerHTML = "";
    typed.textContent = "";
    file.hidden = !use.file;
    if (use.file) file.textContent = use.file;
    await wait(500);
    await type(typed, use.ask);
    await wait(600);
    if (use.answer) {
      const p = document.createElement("p");
      out.append(p);
      await type(p, use.answer, 18);
    } else {
      out.innerHTML = use.html;
      for (const img of out.querySelectorAll(".use-tiles img")) {
        await wait(250);
        img.classList.add("in");
      }
    }
    await wait(2600);
  });
}

// The rating under a picture: a number is chosen, a note typed, and it is saved.
const RATINGS = [
  ["winter-1", 9, "Got the light on the snow just right."],
  ["coast-3", 8, "Lovely colours, and the waves look real."],
  ["dogs-2", 10, "Exactly what I asked for."],
];
function rateShot() {
  const shot = $("#shot-rate");
  const img = $("img", shot);
  const numbers = [...shot.querySelectorAll(".rate-n")];
  const typed = $(".typed", shot);
  const said = $(".rate-said", shot);
  return forever(RATINGS, async ([picture, n, words]) => {
    img.src = `demo/${picture}.jpg`;
    said.classList.remove("in");
    typed.textContent = "";
    for (const b of numbers) b.removeAttribute("aria-checked");
    await wait(900);
    for (let i = 0; i < n; i++) {
      numbers.forEach((b, j) => b.classList.toggle("over", j === i));
      await wait(170);
    }
    numbers[n - 1].classList.remove("over");
    numbers[n - 1].setAttribute("aria-checked", "true");
    await wait(500);
    await type(typed, words);
    await wait(500);
    said.innerHTML = `Saved. You gave this <b>${n}</b> out of 10.`;
    said.classList.add("in");
    await wait(2600);
  });
}

if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
  searchShot();
  cardsShot();
  runShot("#shot-local", LOCAL);
  runShot("#shot-rented", RENTED);
  useShot();
  rateShot();
}
