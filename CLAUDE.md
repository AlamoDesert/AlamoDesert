# CLAUDE.md

## Projekt

Digitale Abhak-Checkliste für Früh- und Spätschicht an der Rezeption (Vorlage: Papier-Aushang „Checkliste neue Rezeption").

- Quellcode in `app/app.js` (+ `app/app.css`): `mount(container, opts)` rendert die App in einen Shadow-Root, `createSpDb(opts)` ist der SharePoint-Speicher. **Nicht `index.html` bearbeiten** – `node tools/build.mjs` erzeugt daraus `index.html` (eigenständig: Mac lokal / claude.ai-Artifact) und `sharepoint/src/webparts/rezeption/app.gen.ts`.
- Speicher-Modi (`opts.mode`): `auto` (claude.ai-DB falls vorhanden, sonst `localStorage` `rz2*` mit Sicherung per File System Access in einen gewählten Ordner), `sharepoint` (JSON-Dateien in der Dokumentbibliothek `RezeptionDaten`: `config/plan.json`, `days/JJJJ-MM/JJJJ-MM-TT.json`; Schreiben per Lesen-Mergen-Schreiben mit ETag/If-Match, Abgleich per Abfrage alle 15 s; Versionsverlauf der Bibliothek = Sicherung). Import einer lokalen Sicherung schreibt in SharePoint und überschreibt vorhandenes Team/PIN nicht.
- SharePoint-Webpart: `sharepoint/` (SPFx 1.23.2, ohne Framework). Bauen: `node tools/build.mjs && cd sharepoint && npm install && npm run build` → `sharepoint/sharepoint/solution/rezeption-checkliste.sppkg` (wird committet). Admin-Anleitung: `sharepoint/ANLEITUNG-ADMIN.md`. Neue Version: `version` in `sharepoint/config/package-solution.json` erhöhen.
- Monatsplan-Import (Dienstplan › Bearbeiten): liest .pdf (pdf.js 4.4.168 dynamisch von jsDelivr, `opts.pdfjsUrl` überschreibt) und .xlsx (eigener ZIP/XML-Leser, `DecompressionStream`). Aufbau: `OKT | Tag | Vormittags | Uhrzeit | Anmerkung | Nachmittags/Abends | Uhrzeit | Anmerkung`, Namen in den Vormittags-/Nachmittags-Spalten. `findColumns` sucht die Kopfzeile, Zellen werden per Position (PDF: x, Excel: Spalte) zugeordnet. Der Import ersetzt pro Tag Einteilung, `times` (überschreiben Schichtbeginn/-ende via `withRosterTimes`) und `notes` (nur Anzeige); unbekannte Namen werden als Personen angelegt. Monat aus der Kopfzelle (z. B. „OKT“) bzw. dem Dateinamen.
- Personen ohne Login: Team (`cfg.people`) und Dienstplan (`cfg.roster[datum] = {frueh, spaet, times?, notes?}`) in der Konfiguration; zu Schichtbeginn Namensauswahl, aktive Person pro Gerät in `rz2who`. `by` in Haken/Notizen/Logs = Personen-ID.
- Verwaltung, Aufgaben-Plan und Dienstplan-Bearbeitung hinter Leitungs-PIN (`cfg.adminPin`, FNV-Hash) – nur Schutz vor versehentlichen Änderungen, keine echte Zugriffskontrolle.
- `DEFAULT_PLAN` im Script ist der Ausgangsplan (Aushang). Unter Verwaltung › Aufgaben-Plan lässt er sich ändern; welcher Plan gilt, entscheidet `resolvePlan`: Tagesanpassung (`days/<datum>.plan`) > Wochentag-Vorlage (`config/plan.weekday["0"-"6"]`, 0 = Sonntag) > Standard (`config/plan.base`) > `DEFAULT_PLAN`. Alles aus der DB läuft durch `normalizePlan`.
- Item-IDs (`f_*`, `s_*`, neue `*_x…`) sind Schlüssel für die Haken – nie umbenennen. Daueraufgaben (`always`) sind beliebig oft abhakbar: jeder Tipp ist ein Eintrag in `logs`; optional `every` (Minuten) für Fälligkeit, z. B. Rundgang = 60.
- Ansichten: Übersicht (Jetzt dran, Schichtplan + Dienst heute, Immer im Blick, Übergabe), Früh/Spät (Fahrplan: chronologische Liste, erledigte Abschnitte als eine Zeile, aktueller hervorgehoben; im Querformat zweispaltig), Dienstplan (Woche), Monat, Verwaltung (Team, Aufgaben-Plan, Datensicherung, PIN). Im Querformat ≥ 900 px passt alles auf einen Bildschirm, nur Karten scrollen intern.
- Datenmodell: ein Dokument pro Tag `days/YYYY-MM-DD` = `{ month: "YYYY-MM", checks: { <itemId>: { s: "done"|"na", by: <userId>, at: <ISO> } | null }, notes: { frueh|spaet: { text, by, at } }, logs: { frueh|spaet: { <alwaysId>: { <key>: { at, by } | null } } }, plan?: Plan|null }`. Die Frühschicht liest die Spät-Notiz vom Vortag.

## Courtside (`courtside/`)

Eigene Web-App (PWA, kein Build) für Turniere in Padel (Schwerpunkt), Pickleball und Tennis. Unabhängig von der Checkliste. Netlify-Basisverzeichnis ist `courtside/` (`netlify.toml`).

Live unter https://courtside-turniere.netlify.app (Netlify-Site-ID `5bae8eb4-f745-4e26-83f0-40e6d65e26ac`, nur die Produktion ist öffentlich, Vorschauen brauchen Netlify-Login). Neu veröffentlichen: Netlify-Connector `deploy-site` mit dieser `siteId`, den gelieferten Befehl im Ordner `courtside/` ausführen. Die Cloud-Umgebung darf Netlify nicht erreichen; der Befehl läuft deshalb in einer Sitzung auf dem Raspberry Pi des Nutzers.

- `public/` – die App. `engine.js` ist reine Logik ohne DOM: vier Modi (Americano, Mexicano, King of the Court, Team-Turnier) auf zwei Motoren (`rotation`, `ladder`), Spielstärke (`LEVELS`, Playtomic 0–7 hat Vorrang), Teambildung (`buildTeams`: `similar` = gut mit gut, `balanced` = gut mit schwächer), Tabellen und `next()` = „Was kommt als Nächstes“.
- `public/app.js` – Oberfläche, Speicher (`localStorage` `courtside.v1`, Spieler-Links in `courtside.me`), Undo per Snapshot, Timer, Navigation mit History-API. Turniere mit `status: 'draft'` sind offene Online-Anmeldungen; erst beim Start entsteht daraus ein Engine-Turnier.
- Spielerseite: `?anmeldung=<eventId>` (gemeinsamer Link), persönlicher Link zusätzlich `&ich=<playerId>#k=<token>`.
- `netlify/functions/api/` – Anmelde-API unter `/api/*`: `core.mts` ist die Logik mit austauschbarem Speicher, `api.mts` bindet Netlify Blobs an (Region `eu-central-1`). Jede Anmeldung ist ein eigener Blob-Schlüssel (`e/<id>/p/<pid>`), Admin- und Spieler-Schlüssel liegen nur als SHA-256 vor.
- `public/index.html` – CSS mit zwei Designsprachen über `html[data-platform="ios"|"android"]`. Spielfelder im echten Seitenverhältnis (Padel 20 × 10 m).
- `public/sw.js` – Offline-Cache, `/api/*` geht immer ans Netz. Bei Änderungen an Dateien `CACHE` hochzählen.
- `public/vendor/qrcode.js` – QR-Code-Generator (Kazuhiko Arase, MIT), unverändert.

## Verfügbarkeiten (`verfuegbarkeit/index.html`)

Eigenständiges Werkzeug (eine HTML-Datei, kein Build) zum Ausfüllen des monatlichen Arbeitsplans (.xlsx, gleicher Aufbau wie beim Monatsplan-Import). Monatsliste (eine Zeile pro Tag, Wochen getrennt, Schichten nebeneinander mit Uhrzeit) und unten eine Farbauswahl („Pinsel“): Verfügbar (grün), Vielleicht (gelb, eingeschränkt/unsicher), Kann nicht (rot), Leeren. Feld antippen färbt es, nochmal mit derselben Farbe macht es frei; Tag antippen färbt beide Schichten; Maus kann über Felder ziehen. Bewusst keine Vorauswahlen nach Wochentag/Spalte (Verfügbarkeit ist jeden Monat individuell). ✎ öffnet die Anmerkungen der Zeile. Beim Speichern steht in der Zelle der Text aus `STATUS` („verfügbar“, „unter Vorbehalt“, „nicht verfügbar“) plus Füllfarbe: `styleWriter` klont pro (Ausgangsformat, Farbe) das Zellformat in `styles.xml` mit neuer Füllung, Rahmen bleiben; gespeichert wird aus einer Kopie des Blatts, damit mehrfaches Speichern keine Formate stapelt. Text als Inline-String, Spalten werden bei Bedarf breiter, ZIP neu gebaut. Beim Öffnen erkennt `statusOf` vorhandene Texte (auch ja/nein/?). Als claude.ai-Artifact (https://claude.ai/artifact/85iSmTxfp5UkMaMfoMo9dV) speichert es über die Capability `downloads`, lokal per Download-Link. Die eingebettete Vorlage (`SAMPLE`) ist der November-Plan.

## Testen

Checkliste: kein automatisiertes Test-Setup. Lokal: `index.html` im Browser öffnen. SharePoint ohne Tenant: `node tools/sp-mock.mjs 8899` startet einen Nachbau der genutzten REST-Endpunkte und liefert `http://localhost:8899/sites/rez/test.html` (App im SharePoint-Modus, Abgleich jede Sekunde). `/__dump` zeigt die gespeicherten Dateien, `/__fail?n=3` lässt die nächsten Schreibzugriffe scheitern. Mit `PDFJS_DIR=<pdfjs-dist>/build` liefert der Nachbau pdf.js lokal aus (für PDF-Import-Tests ohne Internet).

Courtside (im Ordner `courtside/`): `npm test` prüft Engine und API. `npm run dev` startet `dev/server.mjs` auf Port 8888: liefert `public/` aus und beantwortet `/api/*` mit einem Speicher im Arbeitsspeicher, so lässt sich die Online-Anmeldung lokal mit mehreren Browserfenstern durchspielen.
