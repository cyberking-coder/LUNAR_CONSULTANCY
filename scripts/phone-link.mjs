// Gives this computer's ERP a temporary https address, so a phone can open it from anywhere (also on mobile data).
// Uses ssh, which Git Bash and Windows already have, and the free localhost.run service. Nothing to install.
import { spawn } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";

const port = process.argv[2] ?? "3000", file = ".phone-address";
const forget = () => rmSync(file, { force: true });
let child, stopping = false;

function connect() {
  let found = false;
  child = spawn("ssh", ["-o", "StrictHostKeyChecking=accept-new", "-o", "ServerAliveInterval=20", "-o", "ExitOnForwardFailure=yes", "-R", `80:localhost:${port}`, "nokey@localhost.run"], { stdio: ["ignore", "pipe", "pipe"] });
  let text = "", errors = "";
  child.stdout.on("data", (d) => {
    text = (text + d).slice(-8000);
    const url = text.match(/tunneled with tls[^\n]*?(https:\/\/[a-z0-9.-]+)(?=\s)/i)?.[1] ?? text.match(/https:\/\/[a-z0-9-]+\.lhr\.(?:life|rocks|pro)(?=\s)/i)?.[0];
    if (!url) return;
    text = ""; found = true;
    writeFileSync(file, `${url} ${process.pid}`); // the number shows the ERP that this is still running
    console.log(`\n  Your ERP is open at:  ${url}\n\n  In the ERP: Vehicle Details > Connect phone GPS, and scan the code.\n  Keep this window open. Press Ctrl+C to close the address.\n`);
  });
  child.stderr.on("data", (d) => { errors = (errors + d).slice(-500); });
  child.on("error", () => { console.error("ssh was not found on this computer. Start the ERP from Git Bash."); stopping = true; forget(); process.exit(1); });
  child.on("exit", () => {
    forget();
    if (stopping) return;
    console.log(found ? "The connection dropped. Getting a new address: scan the new code after it appears." : `Could not connect. Trying again. ${errors.trim().split("\n").pop() ?? ""}`);
    setTimeout(connect, 4000);
  });
}
const stop = () => { stopping = true; child?.kill(); forget(); process.exit(0); };
// Started by the ERP itself: close together with it.
if (process.argv.includes("--with-erp")) process.stdin.on("end", stop).on("error", stop).resume();
process.on("SIGINT", stop); process.on("SIGTERM", stop);
console.log(`Opening a secure address for http://localhost:${port} ...`);
connect();
