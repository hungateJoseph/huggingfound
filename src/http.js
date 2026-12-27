import fs from "node:fs";
import path from "node:path";

// Reading a request and writing an answer, for the server and its routes.

// Every answer says what it is and is taken at its word; a page is shown
// in no other site's frame, and tells other sites only where a visitor
// came from, not the page (which can carry a payment's id). A browser that
// has met the site over https keeps to https for a year (it takes no
// notice of this over plain http, as on this computer), and no page is
// let near the camera, the microphone or where the visitor is: nothing
// here asks for them.
//
// Scripts are to come from the site, from Google for its sign-in button
// and from jsDelivr for the libraries the demo page runs a model with,
// and from nowhere else: a script that got into a page by way of a
// model's name or a post would then not run. For now that rule is only
// reported (the browser says in its console what it would have stopped
// and stops nothing), until a while of the daily checks has shown that
// it stops nothing the site needs. What it would have stopped is sent to
// the site as well (routes/state.js writes it to the log): Safari takes
// no notice of a rule that is only reported unless it is told where to.
const SCRIPTS_FROM = "script-src 'self' https://accounts.google.com https://cdn.jsdelivr.net 'wasm-unsafe-eval'; object-src 'none'; base-uri 'self'; report-uri /api/csp-report";
const NO_SNIFF = { "X-Content-Type-Options": "nosniff" };
const PAGE_HEADERS = {
  "X-Frame-Options": "SAMEORIGIN",
  "Content-Security-Policy": "frame-ancestors 'self'",
  "Content-Security-Policy-Report-Only": SCRIPTS_FROM,
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

export function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...NO_SNIFF });
  res.end(JSON.stringify(body));
}

// A request that cannot be read is the asker's mistake: answered 400 (or 413), not as a fault of the site.
export class BadRequest extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// A request's body as it came, byte for byte: a webhook's signature is over exactly that.
export function rawBody(req, limit = 512 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size <= limit) return chunks.push(chunk);
      // Past the limit nothing more is kept; far past it, the connection is cut.
      chunks.length = 0;
      reject(new BadRequest("Body too large", 413));
      if (size > limit * 4) req.destroy();
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

export function json(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let data = "";
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size <= limit) return (data += chunk);
      // Past the limit nothing more is kept, however much is sent; far past it, the connection is cut.
      data = "";
      reject(new BadRequest("Body too large", 413));
      if (size > limit * 4) req.destroy();
    });
    req.on("end", () => {
      if (size > limit) return;
      try {
        // A body is an object of named things: null, a list or a bare word is none.
        // Nothing sent may stand in for an object's own way of becoming text: read as text later, it would break the reading.
        const body = data ? JSON.parse(data, (key, value) => (key === "toString" || key === "valueOf" ? undefined : value)) : {};
        if (body === null || typeof body !== "object" || Array.isArray(body)) throw new Error("not an object");
        resolve(body);
      } catch {
        reject(new BadRequest("Bad JSON"));
      }
    });
    req.on("error", reject);
  });
}

export function stream(res, run) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
  const write = (line) => res.write(`data: ${JSON.stringify(line === null ? { done: true, status: run.status, result: run.result ? path.basename(run.result) : null } : { line })}\n\n`);
  for (const line of run.lines) write(line);
  if (run.status !== "running") {
    write(null);
    return res.end();
  }
  const listener = (line) => {
    write(line);
    if (line === null) {
      run.listeners.delete(listener);
      res.end();
    }
  };
  run.listeners.add(listener);
  res.on("close", () => run.listeners.delete(listener));
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2" };

export function serveFile(res, file, root) {
  if ((root && !file.startsWith(root)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", ...NO_SNIFF }).end("Not found");
    return;
  }
  const type = TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
  res.writeHead(200, { "Content-Type": type, ...NO_SNIFF, ...(type.startsWith("text/html") ? PAGE_HEADERS : {}), "Cache-Control": file.includes(`${path.sep}fonts${path.sep}`) || file.includes(`${path.sep}demo${path.sep}`) || file.endsWith(`${path.sep}og.png`) ? "public, max-age=31536000, immutable" : "no-store" });
  fs.createReadStream(file).pipe(res);
}

// Whether a request's Origin is a page on this computer: the app's own, by
// name or by number. The host is read whole, so an address that only
// begins like one (localhost.example.com) is another site.
export function localOrigin(origin) {
  try {
    const u = new URL(origin);
    return /^https?:$/.test(u.protocol) && !u.username && !u.password && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

// Whether a request's Origin names the host the page was served from.
export function sameHost(origin, host) {
  try {
    return Boolean(host) && new URL(origin).host === host;
  } catch {
    return false;
  }
}
