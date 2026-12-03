// HuggingFound's page, part 7 of 21: files and folders attached to a chat message.

// ---- files for a chat model ------------------------------------------------
// Code or text files go with a message, each under its name in a fenced
// block, so a coding model reads the project it is asked about. Binary
// files, build output and the like are left out; the message is capped so
// it still fits a window a model can hold.
const MAX_FILES = 60;
const MAX_FILE_BYTES = 400 * 1024;
const MAX_FILES_CHARS = 600 * 1000;
const SKIP_DIRS = /(^|\/)(node_modules|\.git|\.hg|\.svn|dist|build|out|target|coverage|\.next|\.nuxt|\.cache|\.venv|venv|env|__pycache__|\.idea|\.vscode|vendor|Pods|DerivedData)\//;
// Pictures, sound, archives, documents, fonts and model weights are left
// out; executables and other binaries are read, not run: their header and
// the readable strings inside them go to the model.
const MEDIA_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|icns|svgz?|mp[34]|m4[av]|wav|flac|ogg|webm|mov|avi|mkv|zip|gz|bz2|xz|7z|rar|tar|tgz|pdf|docx?|xlsx?|pptx?|ttf|otf|woff2?|eot|safetensors|gguf|ckpt|pt|pth|onnx|sqlite|db|lock|DS_Store)$/i;
const EXEC_EXT = /\.(exe|dll|sys|so(\.\d+)*|dylib|bin|elf|o|a|lib|class|pyc|pyo|wasm|dex|apk|ipa|efi|com|msi|out|dat)$/i;
const MAX_BINARY_BYTES = 64 * 1024 * 1024;
const ELF_MACHINES = { 3: "x86", 62: "x86-64", 40: "ARM", 183: "ARM64", 243: "RISC-V", 8: "MIPS", 20: "PowerPC", 21: "PowerPC64", 22: "s390" };
const PE_MACHINES = { 0x14c: "x86", 0x8664: "x86-64", 0x1c0: "ARM", 0xaa64: "ARM64", 0x200: "Itanium" };
function binaryDigest(bytes) {
  const b = bytes;
  const u16 = (i) => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8);
  const u32 = (i) => ((b[i] ?? 0) | ((b[i + 1] ?? 0) << 8) | ((b[i + 2] ?? 0) << 16) | ((b[i + 3] ?? 0) << 24)) >>> 0;
  const starts = (...xs) => xs.every((x, i) => b[i] === x);
  let format = "not a known executable format";
  if (starts(0x7f, 0x45, 0x4c, 0x46)) {
    const type = { 1: "relocatable object", 2: "executable", 3: "shared library", 4: "core dump" }[u16(16)] ?? `type ${u16(16)}`;
    format = `ELF ${b[4] === 2 ? 64 : 32}-bit ${type}, ${ELF_MACHINES[u16(18)] ?? `machine ${u16(18)}`}, ${b[5] === 2 ? "big" : "little"}-endian`;
  } else if (starts(0x4d, 0x5a)) {
    const pe = u32(60);
    if (pe + 26 < b.length && b[pe] === 0x50 && b[pe + 1] === 0x45) format = `Windows PE${u16(pe + 24) === 0x20b ? "32+" : ""} ${u16(pe + 22) & 0x2000 ? "DLL" : "executable"}, ${PE_MACHINES[u16(pe + 4)] ?? `machine 0x${u16(pe + 4).toString(16)}`}, ${u16(pe + 6)} sections`;
    else format = "DOS MZ executable";
  } else if (starts(0xcf, 0xfa, 0xed, 0xfe) || starts(0xce, 0xfa, 0xed, 0xfe)) format = `Mach-O ${b[0] === 0xcf ? 64 : 32}-bit`;
  else if (starts(0xca, 0xfe, 0xba, 0xbe)) format = u32(4) < 0x100000 && b[7] <= 0x20 ? "Mach-O universal binary" : "Java class file";
  else if (starts(0x00, 0x61, 0x73, 0x6d)) format = "WebAssembly module";
  else if (starts(0x64, 0x65, 0x78, 0x0a)) format = "Android DEX";
  else if (starts(0x50, 0x4b)) format = "ZIP archive (a JAR, APK or wheel, say)";
  const dump = [];
  for (let i = 0; i < Math.min(b.length, 128); i += 16) dump.push(`${i.toString(16).padStart(8, "0")}  ${Array.from(b.slice(i, i + 16), (x) => x.toString(16).padStart(2, "0")).join(" ")}  ${Array.from(b.slice(i, i + 16), (x) => (x >= 32 && x < 127 ? String.fromCharCode(x) : ".")).join("")}`);
  // Every readable run, once each; then the ones worth a model's reading
  // (paths, names, messages, keys) within a budget a model's window holds,
  // in the order they appear.
  const seen = new Set();
  const all = [];
  let run = "";
  for (let i = 0; i <= b.length; i++) {
    const c = b[i];
    if (i < b.length && c >= 32 && c < 127) {
      run += String.fromCharCode(c);
      continue;
    }
    if (run.length >= 6 && !seen.has(run)) {
      seen.add(run);
      all.push(run);
    }
    run = "";
  }
  const scored = all.map((text, at) => ({ text, at, score: stringScore(text) })).filter((x) => x.score > 0);
  scored.sort((x, y) => y.score - x.score || x.at - y.at);
  const kept = [];
  let chars = 0;
  for (const x of scored) {
    if (chars + x.text.length > MAX_STRINGS_CHARS) continue;
    chars += x.text.length + 1;
    kept.push(x);
  }
  kept.sort((x, y) => x.at - y.at);
  return `Executable or binary file, not run: read as its header and the readable strings inside it.\nFormat: ${format}\nSize: ${b.length} bytes\nFirst bytes:\n${dump.join("\n")}\nStrings (${kept.length} kept of ${all.length} distinct${kept.length < all.length ? ": the ones that read as words, names, paths, addresses, keys and messages; the rest look like data" : ""}):\n${kept.map((x) => x.text).join("\n")}`;
}
// How much a string from a binary is worth reading: nothing for letter
// salad and symbol soup; more for paths, addresses, registry keys, file
// names, API names, format strings, messages with words in them, and
// anything about hardware, licences, keys and identity.
const MAX_STRINGS_CHARS = 40000;
function stringScore(s) {
  const alnum = (s.match(/[A-Za-z0-9]/g) ?? []).length;
  if (alnum / s.length < 0.55) return 0;
  const letters = (s.match(/[A-Za-z]/g) ?? []).length;
  const vowels = (s.match(/[aeiouAEIOU]/g) ?? []).length;
  if (letters >= 10 && vowels / letters < 0.24) return 0;
  if (/^[A-Za-z0-9+/=_-]{32,}$/.test(s) && !/\s/.test(s) && !/[\\/.]/.test(s)) return 0;
  // Letters and digits mixed in one run, no separators: a hash, a key, a code.
  if (/^[A-Za-z0-9]{12,}$/.test(s) && /\d/.test(s) && /[A-Za-z]/.test(s)) return 0;
  let score = 1;
  if (/[\\/]|https?:|www\.|\.(dll|exe|sys|so|dylib|ini|cfg|conf|json|xml|txt|log|dat|db|pdb|key|pem|lic)\b|HKEY_|SOFTWARE\\|CurrentVersion/i.test(s)) score += 3;
  if (/^_?[A-Za-z][a-z0-9]*(?:[A-Z][a-z0-9]+){1,}[AWEx]{0,2}$/.test(s) || /^[a-z_]+(?:_[a-z0-9]+)+$/.test(s)) score += 2;
  if (/hwid|hardware|serial|machine|guid|uuid|licen[cs]e|activation|expire|trial|register|token|auth|login|password|volume|bios|motherboard|wmi|Win32_|cpuid|mac ?address|fingerprint|identif/i.test(s)) score += 4;
  if (/\s/.test(s) && vowels >= 3) score += 2;
  if (/%[sdxulc]|\{\d\}|\{\}/.test(s)) score += 1;
  if (s.length > 240) score -= 1;
  return score;
}
// A token count near enough to plan a window by: words and runs of
// symbols each cost about a token, so a binary's strings, which are
// mostly symbols and letter salad, count far more than prose would.
function tokensOf(text) {
  const t = String(text ?? "");
  return Math.ceil(0.85 * (t.match(/[A-Za-z]{1,6}|\d{1,3}|[^\sA-Za-z\d]/g) ?? []).length + t.length / 50);
}
function sizeText(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} B`;
}
async function readAttachments(list, folder) {
  const files = [];
  const skipped = [];
  let chars = 0;
  for (const file of Array.from(list ?? [])) {
    const name = file.webkitRelativePath || file.name;
    if (folder && SKIP_DIRS.test(name)) continue;
    if (folder && /(^|\/)\./.test(name) && !/\.(env\.example|gitignore|editorconfig|prettierrc|eslintrc)/.test(name)) continue;
    if (MEDIA_EXT.test(name)) {
      if (!folder) skipped.push(`${name} is not a text file`);
      continue;
    }
    if (files.length >= MAX_FILES) {
      skipped.push(`${name}: at most ${MAX_FILES} files at once`);
      continue;
    }
    // An executable (by its name, or by the bytes a text file never has)
    // is read as a digest: header and strings, nothing run.
    let text;
    let binary = false;
    if (EXEC_EXT.test(name) || (file.size <= MAX_FILE_BYTES && /\u0000/.test((text = await file.text()).slice(0, 8192)))) {
      if (folder && !EXEC_EXT.test(name)) continue;
      if (file.size > MAX_BINARY_BYTES) {
        skipped.push(`${name} is ${sizeText(file.size)}, more than ${sizeText(MAX_BINARY_BYTES)}`);
        continue;
      }
      text = binaryDigest(new Uint8Array(await file.arrayBuffer()));
      binary = true;
    } else if (file.size > MAX_FILE_BYTES) {
      skipped.push(`${name} is ${sizeText(file.size)}, more than ${sizeText(MAX_FILE_BYTES)}`);
      continue;
    }
    if (chars + text.length > MAX_FILES_CHARS) {
      skipped.push(`${name}: the files together would pass ${sizeText(MAX_FILES_CHARS)} of text`);
      continue;
    }
    chars += text.length;
    files.push({ name, size: file.size, text, ...(binary ? { binary: true } : {}) });
  }
  return { files, skipped };
}
function withFiles(text, files) {
  const blocks = files.map((f) => {
    const body = typeof f.text === "string" ? f.text : "(the contents were not kept)";
    const fence = "`".repeat(Math.max(3, (body.match(/`+/g) ?? []).reduce((n, run) => Math.max(n, run.length + 1), 0)));
    return `### ${f.name}${f.binary ? " (an executable, read as its header and strings; not run)" : ""}\n${fence}${f.binary ? "text" : ((f.name.match(/\.(\w+)$/) ?? [])[1] ?? "")}\n${body}\n${fence}`;
  });
  return `Files attached (${files.length}):\n\n${blocks.join("\n\n")}\n\n${text}`;
}
// The window Ollama should hold for this request: nothing when its usual
// 4096 tokens do, otherwise the conversation and the answer's room, in
// steps of 4096 so the model is not reloaded for every message.
function contextFor(messages, answerTokens) {
  const tokens = messages.reduce((n, m) => n + tokensOf(m.content), 0) + 64;
  if (tokens + Math.min(answerTokens, 2048) <= 4096) return null;
  return Math.min(131072, Math.ceil(((tokens + answerTokens) * 1.15) / 4096) * 4096);
}
// A user bubble's files, folded under its words.
function showFiles(el, files) {
  const row = document.createElement("div");
  row.className = "msg-files";
  for (const f of files) {
    const d = document.createElement("details");
    d.className = "msg-file";
    const sm = document.createElement("summary");
    sm.textContent = `${f.name} · ${sizeText(f.size)}${f.binary ? " · read as header and strings" : ""}`;
    d.append(sm);
    const pre = document.createElement("pre");
    pre.textContent = typeof f.text === "string" ? f.text : "(the contents were not kept in this browser)";
    d.append(pre);
    row.append(d);
  }
  el.append(row);
}

// Scrolls a box to its end only when the reader was already there, so
// scrolling up through earlier messages is not undone by every new token.
function nearBottom(el) {
  return el.scrollHeight - el.scrollTop - el.clientHeight < 48;
}
