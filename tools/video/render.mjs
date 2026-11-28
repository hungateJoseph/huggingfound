// Renders demo-video.html frame by frame with Playwright's Chromium and
// joins the frames into an MP4 (and a WebM) with ffmpeg.
//   node tools/video/render.mjs                  the whole film, 30 fps
//   node tools/video/render.mjs --stills 1000,5000   one PNG per time, for a look
// ffmpeg: FFMPEG=/path/to/ffmpeg, or the one imageio-ffmpeg installs.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const stillsArg = args.includes("--stills") ? args[args.indexOf("--stills") + 1] : null;
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : path.join(process.env.HOME, "Desktop", "HuggingFound-demo");
const fps = Number(args.includes("--fps") ? args[args.indexOf("--fps") + 1] : 30);
const frames = fs.mkdtempSync(path.join(os.tmpdir(), "huggingfound-video-"));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
await page.goto(`${pathToFileURL(path.join(here, "demo-video.html")).href}?still=0`);
await page.evaluate(() => document.fonts.ready);
const duration = await page.evaluate(() => window.DURATION);

if (stillsArg) {
  for (const t of stillsArg.split(",").map(Number)) {
    await page.evaluate((ms) => window.seek(ms), t);
    await page.screenshot({ path: path.join(frames, `still-${t}.png`) });
  }
  console.log(`stills in ${frames}`);
  await browser.close();
  process.exit(0);
}

const total = Math.round((duration / 1000) * fps);
const t0 = Date.now();
for (let i = 0; i < total; i++) {
  await page.evaluate((ms) => window.seek(ms), (i / fps) * 1000);
  await page.screenshot({ path: path.join(frames, `f${String(i).padStart(4, "0")}.png`) });
  if (i % 100 === 0) console.log(`${i}/${total} frames, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
await browser.close();

const ffmpeg = process.env.FFMPEG || execFileSync("python3", ["-c", "import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())"]).toString().trim();
const input = ["-y", "-framerate", String(fps), "-i", path.join(frames, "f%04d.png")];
execFileSync(ffmpeg, [...input, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", "-preset", "slow", "-movflags", "+faststart", `${out}.mp4`], { stdio: "inherit" });
execFileSync(ffmpeg, [...input, "-c:v", "libvpx-vp9", "-pix_fmt", "yuv420p", "-b:v", "0", "-crf", "32", "-row-mt", "1", `${out}.webm`], { stdio: "inherit" });
fs.rmSync(frames, { recursive: true, force: true });
console.log(`wrote ${out}.mp4 and ${out}.webm in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
