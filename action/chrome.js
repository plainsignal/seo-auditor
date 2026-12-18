// Starts headless Chrome and talks to it over the DevTools protocol on a pipe,
// so the action needs no dependencies and no free port.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CANDIDATES = {
  linux: ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome"],
  darwin: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium"],
  win32: [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"
  ]
};

function onPath(name) {
  if (path.isAbsolute(name)) return fs.existsSync(name) ? name : "";
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    const file = path.join(dir, name);
    if (fs.existsSync(file)) return file;
  }
  return "";
}

// The chrome-path input, then CHROME_BIN (set on GitHub's runners), then the usual places.
function findChrome(preferred) {
  for (const name of [preferred, process.env.CHROME_BIN, ...(CANDIDATES[process.platform] || [])].filter(Boolean)) {
    const found = onPath(name);
    if (found) return found;
  }
  throw new Error("Chrome was not found. GitHub's hosted runners include it; elsewhere, install it " +
    "(for example with browser-actions/setup-chrome) and pass its path as chrome-path.");
}

class Browser {
  static async launch(executable) {
    // Snap's Chromium can only write to its own folder.
    const snap = fs.realpathSync(executable).startsWith("/snap/") || executable.startsWith("/snap/");
    const tmp = snap ? path.join(os.homedir(), "snap/chromium/common") : os.tmpdir();
    const profile = fs.mkdtempSync(path.join(tmp, "seo-auditor-"));
    const args = [
      "--headless", "--remote-debugging-pipe", `--user-data-dir=${profile}`,
      "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--disable-extensions",
      "--disable-background-networking", "--disable-component-update", "--disable-sync",
      "--mute-audio", "--hide-scrollbars", "--window-size=1280,800", "about:blank"
    ];
    // Runners are throwaway machines, and Ubuntu's user namespace rules stop Chrome's sandbox there.
    if (process.env.GITHUB_ACTIONS && process.platform === "linux") args.push("--no-sandbox");
    const child = spawn(executable, args, { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] });
    const browser = new Browser(child, profile);
    let log = "";
    child.stderr.on("data", chunk => { log = (log + chunk).slice(-4000); });
    await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", code => reject(new Error(`Chrome exited with code ${code}.\n${log}`)));
      browser.send("Browser.getVersion").then(resolve, reject);
    });
    child.removeAllListeners("exit");
    // If Chrome dies later, every call still waiting fails instead of hanging the job.
    child.once("exit", code => browser.fail(new Error(`Chrome exited with code ${code}.\n${log}`)));
    return browser;
  }

  constructor(child, profile) {
    this.child = child;
    this.profile = profile;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Set();
    let buffer = "";
    child.stdio[4].on("data", chunk => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf("\0")) !== -1) {
        const message = JSON.parse(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        this.receive(message);
      }
    });
  }

  receive(message) {
    if (message.id && this.pending.has(message.id)) {
      const { resolve, reject, method } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) reject(new Error(`${method}: ${message.error.message}`));
      else resolve(message.result);
      return;
    }
    for (const listener of this.listeners) listener(message);
  }

  fail(error) {
    this.dead = error;
    for (const { reject } of this.pending.values()) reject(error);
    this.pending.clear();
  }

  send(method, params = {}, sessionId) {
    if (this.dead) return Promise.reject(this.dead);
    const id = this.nextId++;
    const message = { id, method, params };
    if (sessionId) message.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.child.stdio[3].write(JSON.stringify(message) + "\0");
    });
  }

  // Calls listener(params) for each event of one session; returns a function that stops it.
  on(sessionId, method, listener) {
    const handler = message => { if (message.sessionId === sessionId && message.method === method) listener(message.params); };
    this.listeners.add(handler);
    return () => this.listeners.delete(handler);
  }

  async newPage() {
    const { targetId } = await this.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await this.send("Target.attachToTarget", { targetId, flatten: true });
    return { targetId, sessionId, send: (method, params) => this.send(method, params, sessionId) };
  }

  // Waits for Chrome to exit before removing its profile, which it writes to until then.
  async close() {
    const exited = this.child.exitCode !== null || this.child.signalCode !== null
      ? Promise.resolve()
      : new Promise(resolve => this.child.once("exit", resolve));
    if (!this.dead) this.send("Browser.close").catch(() => {});
    const timer = setTimeout(() => this.child.kill("SIGKILL"), 5000);
    await exited;
    clearTimeout(timer);
    fs.rmSync(this.profile, { recursive: true, force: true, maxRetries: 3 });
  }
}

module.exports = { Browser, findChrome };
