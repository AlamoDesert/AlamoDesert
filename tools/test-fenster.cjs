// Prüft alle Eingabefenster der Rezeption auf die typischen Fehler beim Neuzeichnen:
// Enter speichert und schließt, Eingaben überleben Neuzeichnen und PIN-Sperre, kein doppeltes Anlegen.
// Aufruf: node tools/build.mjs && node tools/test-fenster.cjs   (braucht Playwright mit Chromium)
"use strict";
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const srv = http.createServer((q, r) => {
  const f = path.join(ROOT, decodeURIComponent(q.url.split("?")[0]));
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { "content-type": f.endsWith(".html") ? "text/html" : "text/javascript" }); fs.createReadStream(f).pipe(r);
});
const q = (p, sel) => p.locator("#rz-host " + sel);
function f1(pin) { let h = 0x811c9dc5; for (const ch of "rezeption:" + pin) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return "f1:" + h.toString(16); }
let fails = 0;
const check = (ok, name) => { console.log(`${ok ? "ok  " : "FEHLER"} ${name}`); if (!ok) fails++; };

srv.listen(0, async () => {
  const url = `http://localhost:${srv.address().port}/index.html`;
  const b = await chromium.launch(); const errs = [];
  const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  p.on("pageerror", (e) => errs.push(e.message));
  await p.clock.install({ time: new Date(2026, 10, 24, 16, 0, 0) });
  await p.addInitScript((pin) => {
    if (localStorage.getItem("__t")) return; localStorage.setItem("__t", "1");
    localStorage.setItem("rz2cfg", JSON.stringify({ people: [{ id: "pa", name: "Test Anna" }], roster: {}, weekday: {}, base: null, adminPin: pin }));
    localStorage.setItem("rz2:2026-11-23", JSON.stringify({ month: "2026-11", time: { t1: { pid: "pa", role: "frueh", in: "08:00", out: null, pause: null, at: "2026-11-23T08:00:00Z" } } }));
  }, f1("1234"));
  await p.goto(url); await p.waitForTimeout(800);
  const step = async (ms = 5) => { await p.clock.runFor(ms); await p.waitForTimeout(60); };

  // Einchecken: Nachtragen-Grund überlebt Rollenwechsel
  await q(p, '[data-pick="pa"]').click(); await step();
  await q(p, "#ci-staler-0").fill("vergessen"); await q(p, "#ci-staleskip-0").check();
  await q(p, '[data-cirole="spaet"]').click(); await step();
  check(await q(p, "#ci-staler-0").inputValue() === "vergessen" && await q(p, "#ci-staleskip-0").isChecked(), "Einchecken: Nachtragen bleibt beim Rollenwechsel");
  await q(p, '[data-ci="ok"]').click(); await step(300);
  if (await q(p, "#remind [data-hlater]").count()) { await q(p, "#remind [data-hlater]").click(); await step(); }

  // Eigene Erinnerung: Neuzeichnen beim Tippen + Klick, dann Enter
  await q(p, "[data-remadd]").click(); await q(p, "#rp-t").fill("Erste"); await step(31000);
  const bb = await q(p, "#rempop button[type=submit]").boundingBox();
  await p.mouse.move(bb.x + 20, bb.y + 10); await p.mouse.down(); await step(); await p.mouse.up(); await step(300);
  check(await q(p, "#rempop").count() === 0 && await q(p, ".tlrchip.own").count() === 1, "Erinnerung: Speichern trotz Neuzeichnen");
  await q(p, "[data-remadd]").click(); await step();
  check(await q(p, "#rp-t").inputValue() === "", "Erinnerung: zweites Fenster startet leer");
  await q(p, "#rp-t").fill("Zweite"); await q(p, "#rp-t").press("Enter"); await step(300);
  check(await q(p, "#rempop").count() === 0 && await q(p, ".tlrchip.own").count() === 2, "Erinnerung: Enter speichert und schließt");
  check(await q(p, ".tllane .tlrchip.own").count() === 2 && await q(p, "#phase-own").count() === 0, "Erinnerung: eigener Bereich rechts im Tagesablauf");
  await q(p, "[data-remadd]").click(); await q(p, "#rp-t").fill("Dritte"); await q(p, "#rp-at").fill("16:20"); await q(p, "#rp-t").press("Enter"); await step(300);
  // Erinnerung antippen = ändern: Fenster mit Text und Uhrzeit vorbelegt, Speichern ändert dieselbe Erinnerung
  await q(p, ".tlrchip.own").filter({ hasText: "Zweite" }).locator("[data-remedit]").click(); await step(100);
  check((await q(p, "#rp-title").textContent()) === "Erinnerung ändern" && (await q(p, "#rp-t").inputValue()) === "Zweite", "Erinnerung: Antippen öffnet „Erinnerung ändern“ mit Text");
  await q(p, "#rp-t").fill("Zweite geändert"); await q(p, "#rp-at").fill("17:40"); await q(p, "#rp-t").press("Enter"); await step(300);
  check(await q(p, ".tlrchip.own").count() === 3 && await q(p, ".tlrchip.own").filter({ hasText: "17:40 Zweite geändert" }).count() === 1 && await q(p, ".tlrchip.own").filter({ hasText: /Zweite$/ }).count() === 0, "Erinnerung: Ändern speichert Text und Uhrzeit, keine neue");
  // Zeitgenau: 16:20 liegt im Abschnitt 16:00–16:30 → Glocke bei ca. zwei Dritteln seiner Höhe, Karte rechts daneben
  const sec = await p.locator("#rz-host .tlrow").filter({ has: p.locator("#phase-start") }).boundingBox();
  const bell = await q(p, '.tlbell[data-at="980"]').boundingBox(), chip = await q(p, ".tlrchip").filter({ hasText: "Dritte" }).boundingBox();
  const rel = bell && sec ? (bell.y + bell.height / 2 - sec.y) / sec.height : -1;
  check(rel > 0.55 && rel < 0.8 && chip && Math.abs((chip.y + chip.height / 2) - (bell.y + bell.height / 2)) < 30 && chip.x > sec.x + sec.width - 300, "Erinnerung: Glocke und Karte stehen auf der Höhe ihrer Uhrzeit (" + rel.toFixed(2) + ")");
  // Trennlinie verschieben: 80 px nach links → Bereich breiter, gespeichert
  const sp = await q(p, ".tlsplit").boundingBox();
  await p.mouse.move(sp.x + 6, sp.y + 40); await p.mouse.down(); await p.mouse.move(sp.x - 74, sp.y + 40, { steps: 4 }); await p.mouse.up(); await step(300);
  const lw = await p.evaluate(() => { const l = JSON.parse(localStorage.getItem("rz2layout") || "{}"); return (l.pa || l._ || {}).remw; });
  check(lw >= 310 && lw <= 350, "Erinnerung: Trennlinie verschiebbar, Breite gespeichert (" + lw + ")");

  // Flexible Zeiten: Beginn aus dem Einchecken, Schluss heute ändern, Sonnenuntergang
  const bTxt = await q(p, ".tlrow.is-bound").first().innerText();
  check(/16:00/.test(bTxt) && /Beginn/.test(bTxt) && /eingecheckt/.test(bTxt), "Tagesablauf: Beginn = Einchecken (16:00) – " + bTxt.replace(/\s+/g, " "));
  check(await q(p, ".jetzt").count() === 0 && await q(p, ".tiles").count() === 0 && await q(p, "#tl-now").count() === 1, "Tagesablauf: keine Jetzt-Leiste, keine Kacheln, Jetzt-Linie da");
  check(await q(p, ".tlsun").count() === 1, "Tagesablauf: Sonnenuntergang als Zeile");
  const rowOf = (id) => p.locator("#rz-host .tlrow").filter({ has: p.locator("#" + id) });
  const g0 = (await rowOf("phase-start").getAttribute("class")) || "";
  check(/is-now/.test(g0) && await q(p, ".stop.is-now:not(.soon) .pill.ok").count() === 1, "Farbe: im Zeitrahmen grün");
  check(await q(p, ".tllater").count() >= 3, "Tagesablauf: spätere Abschnitte als eine Zeile");
  const rb = await rowOf("phase-start").boundingBox(), nb = await q(p, "#tl-now").boundingBox();
  check(rb && nb && nb.y >= rb.y && nb.y <= rb.y + rb.height * 0.3, "Tagesablauf: Uhrzeit läuft im laufenden Abschnitt mit (oben, kurz nach Beginn)");
  await q(p, '[data-adj="spaet:end"]').click(); await step();
  await q(p, '[data-adjq="-30"]').click(); await q(p, "#ad-r").fill("letzte Buchung"); await step(31000);
  await q(p, "#ad-r").press("Enter"); await step(300);
  const adj = await p.evaluate(() => (JSON.parse(localStorage.getItem("rz2:2026-11-24")).adj || {}).spaet);
  check(await q(p, "#adjpop").count() === 0 && adj && adj.end.t === "22:30" && adj.end.reason === "letzte Buchung" && adj.end.by === "pa", "Flexibel: Schluss −30 mit Grund gespeichert");
  const rows = (await q(p, ".tlrow").allInnerTexts()).map(t => t.replace(/\s+/g, " ").trim());
  check(rows.some(t => /^22:00 Abschließen/.test(t)) && rows.some(t => /^22:30 Schluss geändert von Test Anna: letzte Buchung/.test(t)), "Flexibel: Abschließen zieht mit – " + rows.join(" | "));

  // Leitung: Aufgabe mit Enter, kein Doppel
  await q(p, '[data-view="admin"]').click(); await q(p, "#pin-in").fill("1234"); await q(p, "#pinform button[type=submit]").click(); await step(800);
  await q(p, '[data-act2="open-plan"]').click(); await step();
  await q(p, "[data-edadd]").first().click(); await q(p, "#ed-new").fill("Testaufgabe"); await q(p, "#ed-new").press("Enter"); await step(300);
  await q(p, "#ed-new").press("Enter"); await step(300);
  const n = await p.evaluate(() => JSON.parse(localStorage.getItem("rz2cfg")).master.plan.frueh.phases.flatMap(x => x.items).filter(i => i.t === "Testaufgabe").length);
  check(await q(p, ".edlist li").filter({ hasText: "Testaufgabe" }).count() === 1 && n === 1 && await q(p, "#ed-new").inputValue() === "", "Aufgaben-Plan: Enter zeigt Aufgabe, leert Feld, kein Doppel");

  // Aufgaben-Fenster: Eingaben überleben PIN-Sperre
  await q(p, "[data-editem]").first().click(); await q(p, "#ep-t").fill("Geändert"); await q(p, "#ep-imp").check();
  for (let i = 0; i < 9; i++) { await p.clock.runFor(60000); await q(p, "#ep-s").type("x"); }
  await step(120000);
  check(await q(p, "#edpop").count() === 1, "Leitung: Tippen hält die Sperre fern");
  await p.clock.runFor(11 * 60000); await q(p, "#edpop button[type=submit]").click(); await step(400);
  await q(p, "#pin-in").fill("1234"); await q(p, "#pinform button[type=submit]").click(); await step(800);
  check(await q(p, "#ep-t").inputValue().catch(() => "") === "Geändert" && await q(p, "#ep-imp").isChecked().catch(() => false), "Leitung: Eingaben überleben die PIN-Abfrage");
  await q(p, "#edpop button[type=submit]").click(); await step(300);

  // Abschnitt: Bezug wählen (nach Beginn → vor Schluss), Uhrzeiten rechnen sich aus dem Schluss
  await q(p, "[data-edphase]").first().click(); await step();
  check(await q(p, "#ep-p-anc").inputValue() === "r" && await q(p, "#ep-aref").inputValue() === "s" && await q(p, ".edpop .tgrid").isHidden(), "Editor: vorderer Abschnitt hängt an Beginn");
  await q(p, "#ep-p-anc").selectOption("t"); await step();
  check(await q(p, ".edpop .tgrid").isVisible(), "Editor: feste Uhrzeit zeigt Zeitfelder");
  await q(p, "#ep-p-anc").selectOption("r"); await q(p, "#ep-aref").selectOption("e"); await q(p, "#ep-bref").selectOption("e"); await q(p, "#ep-a").selectOption("105"); await q(p, "#ep-b").selectOption("15"); await q(p, "#ep-t").press("Enter"); await step(300);
  const ph = await p.evaluate(() => JSON.parse(localStorage.getItem("rz2cfg")).master.plan.frueh.phases.find(x => x.anc === "e" && x.a === 105));
  check(ph && ph.b === 15 && ph.from === "13:45" && ph.to === "15:15" && await q(p, ".edtoggle").filter({ hasText: "1¾–¼ Std. vor Schluss" }).count() === 1, "Editor: vor Schluss 1¾–¼ Std. (15-Min-Schritte) gespeichert");

  // Sonnenuntergang als Bezug: Abschnitt (30 Min. vorher bis 15 Min. danach) und Aufgaben-Erinnerung (zum Sonnenuntergang)
  await q(p, "[data-edphase]").nth(1).click(); await step();
  await q(p, "#ep-p-anc").selectOption("r"); await step();
  await q(p, "#ep-a").selectOption("30"); await q(p, "#ep-aref").selectOption("u-"); await q(p, "#ep-b").selectOption("60"); await q(p, "#ep-bref").selectOption("u+");
  await q(p, "#edpop button[type=submit]").click(); await step(300);
  const su = await p.evaluate(() => JSON.parse(localStorage.getItem("rz2cfg")).master.plan.frueh.phases.find(x => x.anc === "u"));
  check(su && su.a === -30 && su.b === 60 && await q(p, ".edtoggle").filter({ hasText: "½ Std. vor Sonnenuntergang" }).count() === 1, "Editor: Abschnitt am Sonnenuntergang");
  // Gemischt (ab 1.28.5): von 1 Std. nach Beginn bis 1 Std. vor Sonnenuntergang; „vor Beginn“/„nach Schluss“ gibt es nicht
  await q(p, "[data-edphase]").nth(2).click(); await step();
  const refs = await q(p, "#ep-aref option").allInnerTexts();
  check(refs.length === 4 && !refs.some(x => /vor Beginn|nach Schluss/.test(x)), "Editor: Bezüge ohne „vor Beginn“/„nach Schluss“");
  await q(p, "#ep-p-anc").selectOption("r"); await q(p, "#ep-a").selectOption("60"); await q(p, "#ep-aref").selectOption("s"); await q(p, "#ep-b").selectOption("60"); await q(p, "#ep-bref").selectOption("u-");
  await q(p, "#edpop button[type=submit]").click(); await step(300);
  const mx = await p.evaluate(() => JSON.parse(localStorage.getItem("rz2cfg")).master.plan.frueh.phases.find(x => x.anc === "m"));
  check(mx && mx.aa === "s" && mx.a === 60 && mx.ba === "u" && mx.b === -60 && await q(p, ".edtoggle").filter({ hasText: "von 1 Std. nach Beginn bis 1 Std. vor Sonnenuntergang" }).count() === 1, "Editor: von nach Beginn bis vor Sonnenuntergang");
  await q(p, "[data-edopen]").first().click(); await step();
  await q(p, "[data-editem]").first().click(); await step();
  check(await q(p, '[data-remfor="ep-rem"]').isHidden(), "Editor: Erinnerungs-Einstellungen ohne Haken ausgeblendet");
  await q(p, "#ep-rem").check(); await step();
  check(await q(p, '[data-remfor="ep-rem"]').isVisible(), "Editor: Haken „Erinnern“ zeigt die Einstellungen");
  await q(p, "#ep-r-anc").selectOption("u"); await q(p, "#ep-r-um").fill("0");
  await q(p, "#edpop button[type=submit]").click(); await step(300);
  const ri = await p.evaluate(() => JSON.parse(localStorage.getItem("rz2cfg")).master.plan.frueh.phases.flatMap(x => x.items).find(i => i.ra === "u"));
  check(ri && ri.rm === 0 && await q(p, ".badge.rem").filter({ hasText: "zum Sonnenuntergang" }).count() >= 1, "Editor: Erinnerung zum Sonnenuntergang");

  // Link an einer Aufgabe (ab 1.28): ungültig → Fehler, ohne https:// wird ergänzt, im Plan als Zeichen sichtbar
  await q(p, "[data-editem]").first().click(); await step();
  await q(p, "#ep-link").fill("javascript:alert(1)"); await q(p, "#edpop button[type=submit]").click(); await step(200);
  const linkErr = (await q(p, "#ep-err, .perr").first().innerText().catch(() => "")).includes("Web-Adresse");
  await q(p, "#ep-link").fill("drive.google.com/file/d/test"); await q(p, "#edpop button[type=submit]").click(); await step(300);
  const li = await p.evaluate(() => JSON.parse(localStorage.getItem("rz2cfg")).master.plan.frueh.phases.flatMap(x => x.items).find(i => i.link));
  check(linkErr && li && li.link === "https://drive.google.com/file/d/test" && await q(p, ".edlink").count() >= 1, "Editor: Link an Aufgabe speichern (nur Web-Adressen)");
  // Unterpunkte (ab 1.28.8): eine Zeile = ein Punkt, gleicher Text behält seine ID, leer = keine Unterpunkte
  const subOf = () => p.evaluate(() => JSON.parse(localStorage.getItem("rz2cfg")).master.plan.frueh.phases.flatMap(x => x.items).find(i => i.link).sub);
  // Zeilen: „+ Unterpunkt“, Enter = neue Zeile, leere Zeile + Rücktaste = weg, × entfernt
  await q(p, "[data-editem]").first().click(); await step(); await q(p, "[data-subadd]").click(); await step();
  await q(p, '[data-subi="0"]').pressSequentially("Halle"); await q(p, '[data-subi="0"]').press("Enter"); await step();
  await q(p, '[data-subi="1"]').pressSequentially("Lounge"); await q(p, '[data-subi="1"]').press("Enter"); await step();
  await q(p, '[data-subi="2"]').press("Backspace"); await step();
  const rowsOk = await q(p, "[data-subi]").count() === 2 && await q(p, "#edpop").count() === 1;
  // Sortieren (ab 1.28.11): Alt+↑ und Ziehen am Griff
  await q(p, '[data-subi="1"]').press("Alt+ArrowUp"); await step();
  const altOk = await q(p, '[data-subi="0"]').inputValue() === "Lounge";
  { const g = await q(p, '[data-subgrip="0"]').boundingBox(), t = await q(p, '[data-subi="1"]').boundingBox();
    await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2); await p.mouse.down(); await p.mouse.move(g.x + 5, t.y + t.height - 2, { steps: 6 }); await p.mouse.up(); await step(); }
  check(altOk && await q(p, '[data-subi="0"]').inputValue() === "Halle" && await q(p, '[data-subi="1"]').inputValue() === "Lounge", "Editor: Unterpunkte sortieren (Alt+↑, Ziehen am Griff)");
  await q(p, "#edpop button[type=submit]").click(); await step(300);
  const su1 = await subOf();
  await q(p, "[data-editem]").first().click(); await step(); await q(p, '[data-subdel="0"]').click(); await step(); await q(p, "[data-subadd]").click(); await q(p, '[data-subi="1"]').pressSequentially("Außen"); await q(p, "#edpop button[type=submit]").click(); await step(300);
  const su2 = await subOf();
  check(rowsOk && su1 && su1.length === 2 && su1[1].t === "Lounge" && su2 && su2.length === 2 && su2[0].id === su1[1].id && su2[1].id !== su1[0].id && await q(p, ".edsubs").count() >= 1, "Editor: Unterpunkte als Zeilen (Enter, Rücktaste, ×), IDs bleiben");
  await q(p, "[data-editem]").first().click(); await step(); await q(p, '[data-subdel="1"]').click(); await step(); await q(p, '[data-subdel="0"]').click(); await step(); await q(p, "#edpop button[type=submit]").click(); await step(300);
  check(!(await subOf()), "Editor: leere Unterpunkte entfernen sie");

  // Abschnitt in die andere Schicht verschieben (und zurück), Abschnitt ausblenden
  const master = () => p.evaluate(() => JSON.parse(localStorage.getItem("rz2cfg")).master.plan);
  await q(p, '[data-edphase="orga"]').click(); await step(); await q(p, "#ep-shift-spaet").check(); await q(p, "#ep-t").press("Enter"); await step(300);
  let mp = await master();
  const movedOk = mp.spaet.phases.some(x => x.id === "orga") && !mp.frueh.phases.some(x => x.id === "orga") && mp.spaet.phases.find(x => x.id === "orga").items.length === 2;
  await q(p, '[data-edshift="spaet"]').click(); await step();
  await q(p, '[data-edphase="orga"]').click(); await step(); await q(p, "#ep-shift-frueh").check(); await q(p, "#ep-t").press("Enter"); await step(300);
  mp = await master();
  check(movedOk && mp.frueh.phases.some(x => x.id === "orga") && !mp.spaet.phases.some(x => x.id === "orga"), "Editor: Abschnitt Früh → Spät und zurück, Aufgaben bleiben");
  await q(p, '[data-edphase="plaetze"]').click(); await step(); await q(p, "#ep-off").check(); await q(p, "#ep-t").press("Enter"); await step(300);
  mp = await master();
  check(mp.spaet.phases.find(x => x.id === "plaetze").off === true && await q(p, ".edphase.off").count() === 1, "Editor: Abschnitt ausgeblendet (bleibt im Plan)");
  await q(p, '[data-edshift="frueh"]').click(); await step();
  // Beide Schichten (ab 1.28.6): einmal im Plan, Kopie mit eigenen IDs in der anderen Schicht, Spät-Editor zeigt Verweis
  await q(p, '[data-edphase="orga"]').click(); await step(); await q(p, "#ep-shift-both").check(); await q(p, "#ep-t").press("Enter"); await step(300);
  { const cfg = await p.evaluate(() => JSON.parse(localStorage.getItem("rz2cfg")));
    const o = cfg.master.plan.frueh.phases.find(x => x.id === "orga"), cp = cfg.base.spaet.phases.find(x => x.mirror === "orga");
    check(o && o.both === true && !cfg.master.plan.spaet.phases.some(x => x.mirror) && cp && cp.id === "orga__2" && cp.items.length === o.items.length && cp.items.every(i => i.id.endsWith("__2")) && cfg.weekday["6"].spaet.phases.some(x => x.mirror === "orga"), "Beide Schichten: Kopie mit eigenen IDs in der Spät-Vorlage (Mo–Fr und Sa+So)"); }
  await q(p, '[data-edshift="spaet"]').click(); await step();
  check(await q(p, ".edphase.mirror").count() === 1, "Beide Schichten: Spät-Editor zeigt den Abschnitt");
  // Direkt in der Spätschicht bearbeiten (ab 1.28.10): kein Wechsel zur Frühschicht, Änderung landet im Original
  await q(p, '.edphase.mirror [data-edphase="orga"]').click(); await step(); await q(p, "#ep-t").fill("Orga beide"); await q(p, "#ep-t").press("Enter"); await step(300);
  check(await q(p, '[data-edshift="spaet"]').getAttribute("aria-pressed") === "true" && (await master()).frueh.phases.find(x => x.id === "orga").title === "Orga beide", "Beide Schichten: in der Spätschicht bearbeiten, ohne Wechsel");
  await q(p, '.edphase.mirror [data-edopen="orga"]').click(); await step(); await q(p, '.edphase.mirror [data-edadd="orga"]').click(); await q(p, "#ed-new").fill("Aus Spät angelegt"); await q(p, "#ed-new").press("Enter"); await step(300);
  check((await master()).frueh.phases.find(x => x.id === "orga").items.some(i => i.t === "Aus Spät angelegt"), "Beide Schichten: Aufgabe in der Spätschicht anlegen");
  await q(p, '[data-edshift="frueh"]').click(); await step();
  // „Gilt für“ (ab 1.28.15): Aufgabe nur in der Spätschicht
  { const it = (await master()).frueh.phases.find(x => x.id === "orga").items.find(i => i.t === "Aus Spät angelegt");
    await q(p, '[data-edopen="orga"]').count() && !(await q(p, `[data-editem="${it.id}"]`).count()) && await q(p, '[data-edopen="orga"]').first().click(); await step();
    await q(p, `[data-editem="${it.id}"]`).click(); await step();
    await q(p, "#ep-only-spaet").check(); await q(p, "#edpop button[type=submit]").click(); await step(300);
    const cfg = await p.evaluate(() => JSON.parse(localStorage.getItem("rz2cfg")));
    const fr = cfg.base.frueh.phases.find(x => x.id === "orga"), sp = cfg.base.spaet.phases.find(x => x.mirror === "orga");
    check(cfg.master.plan.frueh.phases.find(x => x.id === "orga").items.find(i => i.id === it.id).only === "spaet" && !fr.items.some(i => i.id === it.id) && sp.items.some(i => i.id === it.id + "__2") && await q(p, ".edlist .sk.spaet").count() >= 1, "Gilt für: Aufgabe nur in der Spätschicht"); }
  await q(p, '[data-edphase="orga"]').click(); await step(); await q(p, "#ep-shift-frueh").check(); await q(p, "#ep-t").press("Enter"); await step(300);
  check(!(await p.evaluate(() => JSON.parse(localStorage.getItem("rz2cfg")).base.spaet.phases.some(x => x.mirror))), "Beide Schichten: zurück auf eine Schicht entfernt die Kopie");
  // Ab 1.28.12 nur regelmäßige Erinnerungen unter „Immer im Blick“; Pflicht/Hinweis bleiben gespeichert, aber unsichtbar
  { const al = (await master()).always.frueh, rh = al.filter(a => a.kind === "rhythm").length;
    await q(p, "[data-ednewalways]").click(); await step();
    check(al.length > rh && await q(p, ".edalways .edlist > li").count() === rh && await q(p, "select#ep-kind").count() === 0 && await q(p, "#ep-every").isVisible(), "Editor: nur regelmäßige Erinnerungen, ohne Art-Auswahl");
    await q(p, "[data-epcancel], #edpop .btn.ghost").first().click(); await step(); }
  // Regelmäßige Erinnerung in beiden Schichten (ab 1.28.13): Kopie in der Spät-Vorlage, im Spät-Editor direkt bearbeitbar
  { const rid = (await master()).always.frueh.find(a => a.kind === "rhythm").id;
    await q(p, `[data-edalways="${rid}"]`).click(); await step(); await q(p, "#ep-ashift-both").check(); await q(p, "#edpop button[type=submit]").click(); await step(300);
    const cfg = await p.evaluate(() => JSON.parse(localStorage.getItem("rz2cfg")));
    const okCopy = cfg.master.plan.always.frueh.find(a => a.id === rid).both === true && cfg.base.always.spaet.some(a => a.mirror === rid && a.id === rid + "__2");
    await q(p, '[data-edshift="spaet"]').click(); await step();
    await q(p, `[data-edalways="${rid}"][data-edhome="frueh"]`).click(); await step(); await q(p, "#ep-every").fill("45"); await q(p, "#edpop button[type=submit]").click(); await step(300);
    check(okCopy && await q(p, '[data-edshift="spaet"]').getAttribute("aria-pressed") === "true" && (await master()).always.frueh.find(a => a.id === rid).every === 45, "Regelmäßig: beide Schichten, in der Spätschicht bearbeitbar");
    await q(p, `[data-edalways="${rid}"][data-edhome="frueh"]`).click(); await step(); await q(p, "#ep-ashift-frueh").check(); await q(p, "#edpop button[type=submit]").click(); await step(300);
    await q(p, '[data-edshift="frueh"]').click(); await step(); }
  // Aufgabe in einen anderen Abschnitt ziehen (ab 1.28.19): auf den Kopf eines zugeklappten Abschnitts und zurück in eine offene Liste
  { const drag = async (from, toBox, dy = 0) => { const g = await from.boundingBox(); await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2); await p.mouse.down(); await p.mouse.move(toBox.x + 40, toBox.y + toBox.height / 2 + dy, { steps: 8 }); await p.mouse.up(); await step(300); };
    const cards = q(p, ".edcol > .edphase"), c0 = cards.nth(0), c1 = cards.nth(1);
    if (!(await c0.locator("ul.edlist").count())) { await c0.locator("[data-edopen]").click(); await step(); }
    if (await c1.locator("ul.edlist").count()) { await c1.locator("[data-edopen]").click(); await step(); }
    const p0 = await c0.getAttribute("data-pid"), p1 = await c1.getAttribute("data-pid"), iid = await c0.locator("ul.edlist > li").first().getAttribute("data-id");
    await drag(c0.locator("ul.edlist > li [data-grip]").first(), await c1.locator(".edhead").boundingBox());
    const mp1 = (await master()).frueh.phases;
    const inNew = mp1.find(x => x.id === p1).items.some(i => i.id === iid) && !mp1.find(x => x.id === p0).items.some(i => i.id === iid);
    // zurück: Ziel-Liste ist jetzt offen, Aufgabe an den Anfang des ersten Abschnitts ziehen
    const row = q(p, `.edphase[data-pid="${p1}"] ul.edlist > li[data-id="${iid}"] [data-grip]`);
    await drag(row, await q(p, `.edphase[data-pid="${p0}"] ul.edlist > li`).first().boundingBox(), -12);
    const mp2 = (await master()).frueh.phases;
    check(inNew && mp2.find(x => x.id === p0).items[0].id === iid && !mp2.find(x => x.id === p1).items.some(i => i.id === iid), "Editor: Aufgabe in anderen Abschnitt ziehen und zurück"); }
  // Schnell löschen (ab 1.28.21): × fragt „Löschen?“, erst der zweite Tipp löscht; Tipp daneben bricht ab
  { await q(p, "[data-edadd]").first().click(); await q(p, "#ed-new").fill("Wegwerf-Aufgabe"); await q(p, "#ed-new").press("Enter"); await step(300); await q(p, "[data-edaddclose]").click().catch(() => {}); await step();
    const row = () => q(p, "ul.edlist > li").filter({ hasText: "Wegwerf-Aufgabe" });
    await row().locator("[data-eddel]").click(); await step();
    const asked = (await row().locator("[data-eddel]").innerText()).includes("Löschen?");
    await q(p, ".edtop h2").click(); await step();
    const cancelled = (await row().locator("[data-eddel]").innerText()).trim() === "×";
    await row().locator("[data-eddel]").click(); await step(); await row().locator("[data-eddel]").click(); await step(300);
    check(asked && cancelled && await row().count() === 0 && !JSON.stringify(await master()).includes("Wegwerf-Aufgabe"), "Editor: × löscht erst nach zweitem Tipp"); }

  // Team: Enter legt an, Feld wird leer
  await q(p, '[data-view="admin"]').click(); await step();
  await q(p, '[data-adminpop="team"]').click(); await q(p, "#newperson").fill("Test Ben"); await q(p, "#newperson").press("Enter"); await step(300);
  check(await p.evaluate(() => localStorage.getItem("rz2cfg").includes("Test Ben")) && await q(p, "#newperson").inputValue() === "", "Team: Enter legt an und leert das Feld");
  await q(p, "[data-adminpop-close]").click(); await step();

  // Monatsstatistik → Tag → „Zurück zur Monatsstatistik“
  const closePops = async () => { for (let i = 0; i < 6 && await q(p, "#remind .overlay").count(); i++) { await q(p, "#remind button").last().click(); await step(200); } };
  await closePops();
  await q(p, '[data-act2="open-month"]').click(); await step(300); await closePops();
  await q(p, ".mcell").first().click(); await step(300);
  const hasBack = await q(p, ".backbar [data-backto]").count() === 1;
  await q(p, "[data-backto]").click(); await step(300);
  check(hasBack && await q(p, "#mprev").count() === 1, "Statistik: Tag öffnen und mit einem Klick zurück");
  if (await q(p, "#today").isVisible()) { await q(p, "#today").click(); await step(); }
  await q(p, '[data-view="admin"]').click(); await step();

  // Arbeitszeiten: Enter im Korrektur-Fenster speichert
  await q(p, '[data-act2="open-times"]').click(); await step(300);
  await q(p, '[data-act2="t-add"]').click(); await q(p, "#te-note").fill("per Enter"); await q(p, "#te-note").press("Enter"); await step(300);
  check(await q(p, "#teform").count() === 0, "Arbeitszeiten: Enter speichert und schließt");

  // Puffer: Schichtstart (ca. 16:00–16:30) wird erst 15 Min. nach dem Ende rot
  await p.evaluate(() => { const d = JSON.parse(localStorage.getItem("rz2:2026-11-24")); d.rem = {}; localStorage.setItem("rz2:2026-11-24", JSON.stringify(d)); });
  while (await q(p, "#remind [data-stillok], #remind [data-hlater]").count()) { await q(p, "#remind [data-stillok], #remind [data-hlater]").first().click(); await step(); }
  await q(p, '[data-view="schicht"]').click(); await step();
  check(await q(p, ".tllater").filter({ hasText: "Plätze" }).count() === 0 && await q(p, ".tllater").filter({ hasText: "Abbau" }).count() === 1, "Tagesablauf: ausgeblendeter Abschnitt erscheint nicht");
  const tsegState = async () => (await p.locator("#rz-host .tlrow").filter({ has: p.locator("#phase-start") }).getAttribute("class")) || "";
  const nowMs = await p.evaluate(() => Date.now()), at = (h, m) => new Date(2026, 10, 24, h, m).getTime() - nowMs;
  // Farben: grün solange Zeit ist, orange ab 15 Min. vor Ende (knapp) bis zum Puffer, dann rot
  await p.clock.runFor(Math.max(0, at(16, 40))); await step(300);
  const s1 = await tsegState();
  await p.clock.runFor(6 * 60000); await step(300);
  check(/is-soon/.test(s1), "Farbe: knapp orange – " + s1);
  check(/is-late/.test(await tsegState()), "Puffer: rot erst 15 Min. nach der Zeit");
  // Erledigtes klappt zusammen: Schichtstart abhaken → eine grüne Zeile, aufklappen zeigt ihn klein
  for (let i = 0; i < 5 && await q(p, "#remind .overlay").count(); i++) { await q(p, "#remind button").last().click(); await step(200); }
  await q(p, "#phase-start .items button").first().click(); await step(300);
  const dn = await q(p, ".tldone").innerText().catch(() => "");
  await q(p, ".tldone").click().catch(() => {}); await step(200);
  check(/^✓ 1 Abschnitt erledigt/.test(dn) && !/Erinnerung/.test(dn) && await q(p, ".tllane .tlrchip.own.done").count() === 0 && await q(p, "#phase-start").count() === 0 && await q(p, ".tlsmall").filter({ hasText: "Schichtstart" }).count() === 1, "Tagesablauf: Erledigtes zusammengeklappt – " + dn);
  // Ab 1.28.14 hakt ein Tipp auf den Text der Erinnerung ab (wie bei Aufgaben)
  { const n0 = await q(p, ".tllane .tlrchip.own:not(.done)").count(); await q(p, ".tllane .tlrchip.own:not(.done) .rtxt").first().click(); await step(200);
    check(n0 >= 1 && await q(p, ".tllane .tlrchip.own:not(.done)").count() === n0 - 1 && await q(p, "#rempop").count() === 0, "Erinnerung: Tipp auf den Text hakt ab"); }
  await q(p, ".tlrdone").click(); await step(200);
  const nd = await q(p, ".tllane .tlrchip.own.done").count();
  await q(p, ".tlrdone").click(); await step(200);
  check(nd >= 1 && await q(p, ".tllane .tlrchip.own.done").count() === 0, "Erinnerung: erledigte nur nach Klick auf „erledigte“ sichtbar");

  // Dicht beieinander liegende Erinnerungen: nur eine sichtbare Glocke/Linie mit Anzahl (ab 1.27.1)
  { const vis = await p.evaluate(() => { const tl = document.querySelector("#rz-host").shadowRoot.querySelector(".tl"); const b = [...tl.querySelectorAll(".tlbell")].filter(x => !x.hidden).map(x => parseFloat(x.style.top)).sort((a, c) => a - c); return b.every((y, i) => !i || y - b[i - 1] >= 18) && [...tl.querySelectorAll(".tlconn")].filter(x => !x.hidden).length === b.length; });
    check(vis, "Erinnerungen: dicht beieinander nur eine Glocke und eine Linie"); }
  // Heute ohne rechte Spalte (ab 1.27): Rundgänge im Erinnerungs-Bereich, Pflicht vor Schluss, Übergabe unten rechts
  check(await q(p, "#side-next").count() === 0 && await q(p, ".hdock [data-noteedit]").count() === 1 && await q(p, "#pinbar .pin").count() === 0 && await q(p, ".hintbtn").count() === 0 && await q(p, "#tl-confirm").count() === 0, "Heute: keine rechte Spalte, keine Pflicht-Leiste und keine Hinweise (ab 1.28.12), Übergabe unten rechts");
  const pin0 = q(p, "#pinbar .pin.open .pintap, #pinbar .pin.soon .pintap").first();
  if (await pin0.count()) { await pin0.click(); await step(200); const okN = await q(p, "#pinbar .pin.ok").count(); await q(p, "#pinbar .pin.ok .pintap").first().click(); await step(200);
    check(okN >= 1 && await q(p, "#pinbar .pin.ok").count() === okN - 1 && await q(p, "#pinbar .pinundo").count() === 0, "Heute: Pflicht in der Leiste bestätigen und per Haken zurücknehmen"); }
  const rh0 = q(p, ".tlrchip.rh").first();
  if (await rh0.count()) {
    const name = (await rh0.innerText()).replace(/^\S+\s*/, "").slice(0, 12), at0 = +(await rh0.getAttribute("data-at"));
    await rh0.locator("[data-log]").click(); await step(200);
    const rh1 = q(p, ".tlrchip.rh").filter({ hasText: name });
    check(await rh1.count() === 0 || +(await rh1.first().getAttribute("data-at")) > at0, "Heute: Rundgang abhaken rückt den nächsten Termin nach");
  } else check(false, "Heute: Rundgang-Karte im Erinnerungs-Bereich fehlt");
  // Regelmäßige Erinnerung (ab 1.28.4): Popup zur fälligen Zeit, ohne Häkchen im Plan; kein Zähler
  check(await q(p, ".always .cnt").count() === 0, "Rundgang: kein Zähler mehr");
  { let rhPop = null;
    for (let n = 0; n < 30 && !rhPop; n++) {
      await step(5 * 60000);
      if (await q(p, '#remind [data-trkind="rhythm"]').count()) rhPop = await q(p, "#remind .trhead").innerText();
      else if (await q(p, "#remind [data-trsnooze]").count()) await q(p, "#remind [data-trsnooze]").click();
      else if (await q(p, "#remind [data-hlater]").count()) await q(p, "#remind [data-hlater]").click();
      else if (await q(p, "#remind [data-stillok]").count()) await q(p, "#remind [data-stillok]").click();
    }
    check(!!rhPop && /^Fällig/i.test(rhPop.trim()), "Rundgang: Popup kommt, sobald fällig");
    if (rhPop) { await q(p, '#remind [data-trkind="rhythm"]').click(); await step(200); check(await q(p, '#remind [data-trkind="rhythm"]').count() === 0, "Rundgang: Erledigt im Popup schließt es"); } }

  // Kopfzeile ab 1.26: Datum unter der Uhr öffnet den eigenen Kalender direkt darunter, anderer Tag = orange mit ↩ Heute
  check(/^\w+, \d\d\.\d\d\.$/.test(await q(p, "#datelabel").innerText()) && await q(p, "#dnmore").isHidden(), "Kopf: Datum mit Wochentag, heute ohne Pfeile");
  await q(p, "#datebtn").click(); await step(100);
  const db = await q(p, "#datebtn").boundingBox(), cb = await q(p, "#calpop").boundingBox();
  check(cb && cb.y >= db.y + db.height - 8 && cb.y < db.y + db.height + 30 && Math.abs(cb.x - db.x) < 40, "Kopf: Kalender öffnet direkt unter dem Datum");
  await q(p, '#calpop [data-calday]').filter({ hasText: /^20$/ }).click(); await step(200);
  check((await q(p, "#datelabel").innerText()).includes("20.11.") && await q(p, "#dnmore").isVisible() && /otherday/.test(await q(p, "header.top").getAttribute("class")) && await q(p, "#calpop").isHidden(), "Kopf: anderer Tag orange mit Pfeilen");
  await q(p, "#today").click(); await step(200);
  check(await q(p, "#dnmore").isHidden() && !(await q(p, "#datelabel").innerText()).includes("20.11."), "Kopf: ↩ Heute zurück");
  await q(p, "#datebtn").click(); await step(100); await p.keyboard.press("Escape"); await step(100);
  check(await q(p, "#calpop").isHidden(), "Kopf: Esc schließt den Kalender");

  // Schriftgröße stufenlos: Regler 130 % vergrößert die Ansicht, Trennlinie ziehen rechnet in CSS-Pixeln, 100 % setzt zurück
  const zf = () => p.evaluate(() => getComputedStyle(document.querySelector("#rz-host").shadowRoot.querySelector(".wrap")).zoom);
  await q(p, "#fontbtn").click(); await step(200);
  check(await q(p, "#fontpop").isVisible(), "Schrift: Fenster mit Regler öffnet");
  await q(p, "#fzrange").fill("130"); await step(200);
  const lay130 = await p.evaluate(() => JSON.parse(localStorage.getItem("rz2layout")));
  check(String(await zf()) === "1.3" && Object.values(lay130).some(l => l.fz === 130) && (await q(p, "#fzval").innerText()) === "130 %", "Schrift: 130 % gespeichert und angewendet – " + await zf());
  await q(p, '#fontpop [data-fzstep="5"]').click(); await step(100);
  check((await q(p, "#fzval").innerText()) === "135 %", "Schrift: A+ geht 5 % weiter");
  await p.keyboard.press("Escape"); await step(100);
  check(!(await q(p, "#fontpop").isVisible()), "Schrift: Escape schließt das Fenster");
  const spl = q(p, '.tlsplit[data-split="remw"]');
  if (await spl.count()) {
    const bb = await spl.boundingBox();
    const tx = bb.x + bb.width / 2 + 120;
    await p.mouse.move(bb.x + bb.width / 2, bb.y + 40); await p.mouse.down(); await p.mouse.move(tx, bb.y + 40, { steps: 4 }); await p.mouse.up(); await step(200);
    const nb = await q(p, '.tlsplit[data-split="remw"]').boundingBox();
    check(Math.abs(nb.x + nb.width / 2 - tx) <= 14, `Schrift: Trennlinie bei 135 % bleibt unter der Maus (${Math.round(nb.x + nb.width / 2)} / ${Math.round(tx)})`);
  }
  await q(p, "#fontbtn").click(); await step(100); await q(p, "#fzreset").click(); await step(100);
  check(String(await zf()) === "1", "Schrift: „Zurück auf 100 %“");
  await p.mouse.click(5, 5); await step(100);
  check(!(await q(p, "#fontpop").isVisible()), "Schrift: Klick daneben schließt das Fenster");

  // Monatsplan einlesen und übernehmen (1.28.24: „Übernehmen“ war seit 1.17 wirkungslos – Namensgleichheit mit der Sicherungs-Übernahme)
  { const XLSX = require(path.join(ROOT, "mac/node_modules/xlsx")), os = require("os");
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["DEZ", "Tag", "Vormittags", "Uhrzeit", "Anmerkung", "Nachmittags/Abends", "Uhrzeit", "Anmerkung"],
      [1, "Di", "Test Anna", "08:00-15:30", "", "Test Plan", "15:30-23:00", "Turnier"]]), "Plan");
    const f = path.join(os.tmpdir(), "rz-test-plan-dez.xlsx"); XLSX.writeFile(wb, f);
    await q(p, '.tab[data-view="dienst"]').click(); await step(200);
    await q(p, '[data-act2="roster-edit"]').click(); await step(200);
    if (await q(p, "#pin-in").count()) { await q(p, "#pin-in").fill("1234"); await q(p, "#pinform button[type=submit]").click(); await step(800); }
    await q(p, "#rzfile").setInputFiles(f); await p.waitForTimeout(1500); await step(100);
    const prev = await q(p, ".card.imp").count();
    await q(p, '[data-act2="import-apply"]').click(); await p.waitForTimeout(800); await step(100);
    const cfg = await p.evaluate(() => JSON.parse(localStorage.getItem("rz2cfg")));
    const d = cfg.roster["2026-12-01"], ben = cfg.people.find(x => x.name === "Test Plan");
    check(prev === 1 && d && d.frueh.includes("pa") && ben && d.spaet.includes(ben.id) && d.notes && d.notes.spaet === "Turnier" && await q(p, ".card.imp").count() === 0, "Dienstplan: Monatsplan einlesen und „Übernehmen“ trägt ihn ein");
    try { fs.unlinkSync(f); } catch {} }

  // Check-ins (ab 1.28.28 wieder eingebaut): Reiter einmalig eingeschaltet, Seite lädt
  { const tab = q(p, '.tab[data-view="erstattung"]'); const vis = await tab.isVisible();
    await tab.click(); await p.waitForTimeout(1200);
    const fr = p.frames().find(f => /checkin\.html/.test(f.url()));
    check(vis && !!fr && await fr.locator("#runBtn").count() === 1, "Check-ins: Reiter sichtbar, Seite lädt");
    // Nachnamen (ab 1.28.29): sicher nur, wenn der Nachname stimmt; Vor-/Nachname auch aus zwei Spalten
    const T = path.join(__dirname, "../testdaten/checkins"), rd = n => fs.readFileSync(path.join(T, n), "utf8");
    const nm = await fr.evaluate(() => { const S = (a, b) => matchNames({ name: a, norm: normName(a) }, { name: b, norm: normName(b) });
      const P = t => parseCheckins(t, "USC", new Date(2026, 9, 23)).items.map(i => i.name).join("|"); const D = "23.10.2026\t09:52";
      return { safe: [["Max Müller", "max mueller"], ["Max Müller", "Max Muller"], ["Müller Max", "Max Müller"], ["Max Peter Müller", "Max Müller"], ["Lea Meyer-Schulz", "Lea Schulz"], ["Anna-Lena Müller", "Annalena Müller"]].filter(([a, b]) => S(a, b).score < 0.95),
        unsure: [["Anna Maria Müller", "Anna Maria", "fehlt"], ["Max", "Max", "fehlt"], ["Katharina Schmidt", "Katharina Schmid", "nachname"], ["Alexander Schmidt", "Alexandra Schmidt", "vorname"], ["Maximilian Müller", "Max Müller", "vorname"], ["Anton Müller", "Müller Toni", "vorname"], ["Max Müller", "M. Müller", "vorname"], ["Max Müller", "Max M.", "kurz"], ["Max Müller", "Max", "fehlt"]].filter(([a, b, w]) => { const r = S(a, b); return !(r.score > 0 && r.score < 0.95 && r.why === w); }),
        none: [["Max Müller", "Max Schulz"], ["Max", "Max Müller"], ["Moritz Sandmann", "Moritz Sandberg"], ["Christopher Meier", "Christopher Maurer"], ["Max Müller", "Erika Müller"], ["Max Müller", "Max S."], ["Max Meier", "Max Meierhofer"], ["Max Müller", "Paul"]].filter(([a, b]) => S(a, b).score > 0),
        read: [P("Max\tMuster\t" + D), P("Muster, Max\t" + D), P("Nachname\tVorname\tDatum\tZeit\nMuster\tMax\t" + D), P("Max;Muster;23.10.2026 09:52;Padel"), P("Max\nMuster\nPadel\n23. Okt. 2026 16:52"), P("Max Muster\nPadel\n23. Okt. 2026 16:52"), P("Max Muster\tPadel\t" + D), P("Max Muster\t" + D)].filter(x => x !== "Max Muster"),
        only: P("Max\tPadel\t" + D) }; });
    check(!nm.safe.length && !nm.unsure.length && !nm.none.length, "Check-ins: Nachname entscheidet über den Treffer " + JSON.stringify([nm.safe, nm.unsure, nm.none]));
    check(!nm.read.length && nm.only === "Max", "Check-ins: Vor- und Nachname aus getrennten Spalten/Zeilen " + JSON.stringify(nm.read));
    await fr.locator("#hfFile").setInputFiles(path.join(T, "hansefit-liste.csv")); await p.waitForTimeout(400);
    await fr.locator("#bookingFile").setInputFiles(path.join(T, "playtomic-export_2026-10-23.csv")); await p.waitForTimeout(500);
    const run = usc => fr.evaluate(t => { for (const k in t) document.querySelector("#paste-" + k).value = t[k]; runCheck(); return state.results.map(r => ({ n: r.ci.name, s: r.status, a: r.amount, w: r.reasons.join(" ") })); }, usc);
    const all = await run({ USC: rd("1-usc.txt"), Wellpass: rd("2-wellpass.txt"), Wellhub: rd("3-wellhub.txt"), Hansefit: rd("4-hansefit.txt") });
    const by = n => all.find(r => r.n === n) || {}, cnt = s => all.filter(r => r.s === s).length;
    check(all.length === 22 && cnt("ok") === 7 && cnt("review") === 9 && cnt("reject") === 6 && all.filter(r => r.s === "ok").reduce((x, r) => x + r.a, 0) === 58, "Check-ins: Testdaten 7/9/6, 58,00 €");
    check(by("Moritz Sandmann").s === "reject" && /Nachname weicht ab/.test(by("Emil Nordlicht").w) && /Nachname fehlt/.test(by("Anna Maria Winter").w) && by("Anton Meier").s === "ok", "Check-ins: anderer/fehlender Nachname wird nie automatisch erstattet");
    check(/Vorname weicht ab/.test(by("Maximilian Birke").w) && /Vorname weicht ab/.test(by("Peter Tanne").w) && by("Oskar Erle").s === "reject", "Check-ins: Kurzform des Vornamens gefunden, anderer Vorname nie automatisch erstattet");
    const two = await run({ USC: "Katharina Schmidt\t23.10.2026\t12:50\nKatharina Schmid\t23.10.2026\t12:58\nMax\t23.10.2026\t09:00\nMax\t23.10.2026\t09:05", Wellpass: "", Wellhub: "", Hansefit: "" });
    check(two[2].s === "reject" && two[3].s === "ok" && two[0].s === "review" && two[1].s === "review", "Check-ins: ähnlicher Name nimmt der richtigen Person nichts weg, „Max“ ohne Nachname → prüfen " + JSON.stringify(two));
    await q(p, '.tab[data-view="schicht"]').click(); await step(200); }

  check(!errs.length, "keine Skriptfehler" + (errs.length ? ": " + errs.join(" | ") : ""));
  await b.close(); srv.close();
  console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : "\nAlle Prüfungen bestanden");
  process.exit(fails ? 1 : 0);
});
