// Both daily jobs are started by launchd, which starts a job it missed the
// next time the Mac stirs. With the lid shut that is a few seconds of wake
// every quarter of an hour: a run begun then sees a site that stops
// answering mid-click, and takes hours to say so. So a run asks the Mac to
// stay awake, begins only once it has been awake for a while, and knows
// when it slept all the same.
import { spawn } from "node:child_process";

// Keeps the Mac from sleeping for as long as this process lives:
// caffeinate ends when the process does, however that happens. On mains
// power a Mac woken with its lid shut stays up for it; on its battery
// macOS may sleep it whatever is asked, which is what the watch is for.
export function stayAwake(pid = process.pid) {
  if (process.platform !== "darwin") return;
  spawn("caffeinate", ["-i", "-s", "-w", String(pid)], { stdio: "ignore" }).on("error", () => {}).unref();
}

// Sleep is seen on the clock: a look that should come every second and
// comes much later was held up by the computer sleeping. `awakeSince` is
// when the computer is known to have been awake from; a run that cannot
// know passes the time it began, and so waits before it starts.
export function sleepWatch({ every = 1000, late = 10000, awakeSince = 0, now = Date.now } = {}) {
  let last = now();
  let woke = awakeSince;
  let naps = 0;
  const look = () => {
    const at = now();
    if (at - last > every + late) {
      naps++;
      woke = at;
    }
    last = at;
  };
  const timer = setInterval(look, every);
  timer.unref();
  return {
    // How many times the computer has slept since the watch began.
    naps() {
      look();
      return naps;
    },
    // Comes back once the computer has been awake for `ms` without a break.
    async steady(ms = 30000) {
      for (look(); now() - woke < ms; look()) await new Promise((r) => setTimeout(r, every));
    },
    stop: () => clearInterval(timer),
  };
}
