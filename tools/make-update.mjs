// Erzeugt eine unterschriebene Update-Datei für die Mac-App (Verwaltung › App-Update › Update-Datei einspielen).
// Aufruf: node tools/make-update.mjs mit RZ_UPDATE_KEY_PEM (Umgebungsvariable) oder RZ_UPDATE_KEY=/pfad/rezeption-update-key.pem
// Ergebnis: mac/dist/Rezeption-<version>.rzupdate (Version aus mac/package.json, nicht committet).
// Enthält nur index.html und checkin.html; Hülle, pdf.js und SheetJS kommen aus der installierten App.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const upd = require(join(repo, "mac/update-format.js"));

// Schlüssel: entweder als Datei (RZ_UPDATE_KEY=/pfad/…pem bzw. 1. Argument) oder direkt als Umgebungsvariable
// RZ_UPDATE_KEY_PEM (in den Einstellungen der Cloud-Umgebung hinterlegt, dann ist kein Hochladen mehr nötig).
// RZ_UPDATE_KEY_PEM darf die ganze PEM-Datei enthalten (Zeilenumbrüche auch als \n) oder nur die Base64-Zeile dazwischen.
function loadKey() {
  const raw = (process.env.RZ_UPDATE_KEY_PEM || "").trim();
  if (raw) {
    const txt = raw.replace(/\\n/g, "\n");
    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(txt)) return txt.endsWith("\n") ? txt : txt + "\n";
    const b64 = txt.replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/=]+$/.test(b64)) { console.error("RZ_UPDATE_KEY_PEM ist kein gültiger Schlüssel."); process.exit(1); }
    return `-----BEGIN PRIVATE KEY-----\n${b64.match(/.{1,64}/g).join("\n")}\n-----END PRIVATE KEY-----\n`;
  }
  const keyPath = process.env.RZ_UPDATE_KEY || process.argv[2];
  if (keyPath && existsSync(keyPath)) return readFileSync(keyPath, "utf8");
  console.error("Privater Update-Schlüssel fehlt: RZ_UPDATE_KEY_PEM (Umgebungsvariable) oder RZ_UPDATE_KEY=/pfad/rezeption-update-key.pem setzen.");
  process.exit(1);
}
const keyPem = loadKey();
const { version } = JSON.parse(readFileSync(join(repo, "mac/package.json"), "utf8"));

execFileSync(process.execPath, [join(repo, "tools/build.mjs")], { stdio: "inherit" });
const files = { "index.html": readFileSync(join(repo, "index.html")), "checkin.html": readFileSync(join(repo, "checkin.html")) };
const text = upd.create({ version, files }, keyPem);

// Gegenprobe mit dem öffentlichen Schlüssel aus main.js – sonst würde die App die Datei ablehnen.
const pub = readFileSync(join(repo, "mac/main.js"), "utf8").match(/UPDATE_PUBKEY = "([^"]+)"/);
if (!pub) { console.error("UPDATE_PUBKEY in mac/main.js nicht gefunden"); process.exit(1); }
const check = upd.verify(text, pub[1].replace(/\\n/g, "\n"));
if (!check.ok) { console.error("Gegenprobe fehlgeschlagen:", check.error, "– passt der Schlüssel zu UPDATE_PUBKEY?"); process.exit(1); }

const out = join(repo, "mac/dist", `Rezeption-${version}.rzupdate`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, text);
console.log(`fertig: ${out} (${(text.length / 1024 / 1024).toFixed(1)} MB, Version ${version})`);
