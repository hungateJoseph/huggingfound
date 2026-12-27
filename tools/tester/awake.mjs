// Both daily jobs are started by launchd, which starts a job it missed the
// next time the Mac stirs. With the lid shut that is a few seconds of wake
// every quarter of an hour: a run begun then sees a site that stops
// answering mid-click, and takes hours to say so. So a run asks the Mac to
// stay awake, begins only once it has been awake for a while, and knows
// when it slept all the same.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";

// Keeps the Mac from sleeping for as long as this process lives:
// caffeinate ends when the process does, however that happens. On mains
// power a Mac woken with its lid shut stays up for it; on its battery
// macOS may sleep it whatever is asked, which is what the watch is for.
export function stayAwake(pid = process.pid) {
  if (process.platform !== "darwin") return;
  spawn("caffeinate", ["-i", "-s", "-w", String(pid)], { stdio: "ignore" }).on("error", () => {}).unref();
}

// Whether a run begun now would be let finish. With its lid shut a Mac on
// its battery wakes for seconds at a time with the screen off, and sleeps
// again whatever is asked of it; on mains power, or woken by a person, it
// stays up. A computer that cannot be asked is taken to be up.
export function fullyAwake() {
  if (process.platform !== "darwin") return true;
  const ask = (...args) => execFileSync("pmset", args, { encoding: "utf8", timeout: 5000 });
  try {
    return /Capabilities are:.*Graphics/.test(ask("-g", "systemstate")) || /AC Power/.test(ask("-g", "batt"));
  } catch {
    return true;
  }
}

// The two daily jobs sign in with one account, and launchd starts both at
// once when the Mac wakes late: each then slowed the other's searches and
// changed the name the other was reading. So one runs at a time. The file
// holds the number of the process that has it; one left by a process that
// is gone is taken over, and after `patience` the wait is given up.
export async function oneAtATime(file, { patience = 2 * 3600e3, every = 5000, pid = process.pid } = {}) {
  const alive = (other) => {
    try {
      process.kill(other, 0);
      return true;
    } catch (err) {
      return err.code === "EPERM";
    }
  };
  const until = Date.now() + patience;
  for (;;) {
    try {
      fs.writeFileSync(file, String(pid), { flag: "wx" });
      break;
    } catch {
      let holder = 0;
      try {
        holder = Number(fs.readFileSync(file, "utf8").trim());
      } catch {
        // let go of just now
      }
      if (!holder || holder === pid || !alive(holder) || Date.now() > until) fs.rmSync(file, { force: true });
      else await new Promise((r) => setTimeout(r, every));
    }
  }
  const release = () => {
    try {
      if (fs.readFileSync(file, "utf8").trim() === String(pid)) fs.rmSync(file);
    } catch {
      // already gone
    }
  };
  process.once("exit", release);
  return release;
}

// Sleep is seen on the clock: a look that should come every second and
// comes much later was held up by the computer sleeping. `awakeSince` is
// when the computer is known to have been awake from; a run that cannot
// know passes the time it began, and so waits before it starts. `ready`
// is asked as well before a wait is over (fullyAwake, for a run).
export function sleepWatch({ every = 1000, late = 10000, awakeSince = 0, now = Date.now, ready = () => true } = {}) {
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
    // Comes back once the computer has been awake for `ms` without a break,
    // and is ready.
    async steady(ms = 30000) {
      for (look(); now() - woke < ms || !ready(); look()) await new Promise((r) => setTimeout(r, every));
    },
    stop: () => clearInterval(timer),
  };
}
