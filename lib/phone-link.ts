import "server-only";
import { spawn, type ChildProcess } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";

// Kept on globalThis, so a reload of this file during development doesn't lose the running one.
const held = globalThis as { lunarPhoneLink?: { child: ChildProcess; text: string } };
const running = () => { const c = held.lunarPhoneLink?.child; return !!c && c.exitCode === null && c.signalCode === null; };
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** The https address phones can open, whether the ERP or "npm run phone-link" made it. */
export async function phoneLink() {
  const [url = "", pid = ""] = (await readFile(path.join(process.cwd(), ".phone-address"), "utf8").catch(() => "")).trim().split(" ");
  const ok = /^https:\/\/[a-z0-9.-]+$/.test(url) && Number(pid) > 0 && alive(Number(pid));
  const last = held.lunarPhoneLink?.text.trim().split("\n").pop()?.trim() ?? "";
  return { url: ok ? url : "", starting: !ok && running(), byErp: running(), problem: !ok && /could not connect|ssh was not found/i.test(last) ? last : "" };
}

export async function openPhoneLink(port: string) {
  if (running() || (await phoneLink()).url) return;
  const child = spawn(process.execPath, [path.join(/* turbopackIgnore: true */ process.cwd(), "scripts", "phone-link.mjs"), port, "--with-erp"], { cwd: process.cwd(), stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  const link = (held.lunarPhoneLink = { child, text: "" });
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => { link.text = (link.text + d).slice(-2000); });
  child.on("error", (e) => { link.text += `\nCould not connect. ${e.message}`; });
}

/** Closing its input makes the script shut ssh down and remove the address. */
export const closePhoneLink = () => { held.lunarPhoneLink?.child.stdin?.end(); };
