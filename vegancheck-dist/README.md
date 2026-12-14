# VeganCheck

Kostenloser Barcode-Scanner fürs Handy: Produkt scannen und sehen, ob es **vegan** ist – plus Abgleich mit deinen **Allergien/Unverträglichkeiten**, Nährwert-Ampel, **Tierversuche**-Hinweis bei Kosmetik und eine Suche für Lebensmittel ohne Barcode (Bundeslebensmittelschlüssel).
Ohne Konto, ohne Credits, ohne Abo, ohne eigenen Server. Nur für die private, nicht-kommerzielle Nutzung.

## Kostenlos online stellen

Die Kamera funktioniert nur über **HTTPS** – beide Wege liefern das automatisch.

**A) Netlify Drop (am schnellsten)**
1. `VeganCheck.zip` entpacken.
2. <https://app.netlify.com/drop> öffnen und den **entpackten Ordner** `vegancheck-dist` auf die Fläche ziehen.
3. Die angezeigte Adresse (`https://….netlify.app`) auf dem Handy öffnen. Mit kostenlosem Konto („Claim site“) bleibt die Seite dauerhaft.

**B) GitHub Pages (dauerhaft)**
1. Auf <https://github.com> ein Repository anlegen (Public), „uploading an existing file“ wählen.
2. **Den Inhalt** des entpackten Ordners (alle Dateien und die Ordner `data/`, `icons/`) hineinziehen → „Commit changes“.
3. *Settings → Pages → Deploy from a branch → main / (root) → Save*. Nach 1–2 Minuten erscheint die Adresse `https://NAME.github.io/REPO/`.

Updates: Dateien erneut hochladen; danach die App einmal schließen und neu öffnen.

## Aufs Handy installieren

- **iPhone (Safari):** Adresse in Safari öffnen → Teilen-Symbol → „Zum Home-Bildschirm“ → Hinzufügen. Beim ersten Scan Kamera erlauben (sonst: *Einstellungen › Apps › Safari › Kamera*).
- **Android (Chrome):** Adresse in Chrome öffnen → Menü ⋮ → „App installieren“ bzw. „Zum Startbildschirm hinzufügen“.

Nach dem ersten Öffnen funktionieren App, Verlauf, Lebensmittelsuche und schon gescannte Produkte auch offline.

## Deine Daten

Profil (Allergien/Unverträglichkeiten), Verlauf, Favoriten, eigene Marken-Einträge und ein optionaler USDA-Schlüssel werden **nur lokal im Browser** gespeichert und nie an einen VeganCheck-Server übertragen (es gibt keinen). Gescannte Barcodes gehen an Open Food Facts (bei Bedarf an UPCitemdb bzw. – nur mit deinem Schlüssel – an USDA). Fotos für die Texterkennung bleiben auf dem Gerät.

## Datenquellen & Lizenzen

- **Open Food Facts / Open Beauty Facts** – Datenbank: Open Database License (ODbL), Inhalte: Database Contents License, Bilder: CC BY-SA. <https://world.openfoodfacts.org>
- **Bundeslebensmittelschlüssel:** Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0. Karlsruhe. Lizenz CC BY 4.0, DOI 10.25826/Data20251217-134202-0, <https://blsdb.de>. Die Daten wurden in ein kompaktes JSON-Format umgewandelt (`data/bls.json`), Werte unverändert.
- **PETA Deutschland – „Firmen, die nicht an Tieren testen“** (PDF, Stand **11.02.2025**, 1.104 Firmen), eingelesen in `data/cruelty-free-peta.json` – **nur für die private, nicht-kommerzielle Nutzung**; der aktuelle Stand kann abweichen.
- **Eigene Markenliste** (`data/cruelty-free.json`, 130 Marken, Stand 13.12.2026) mit Quellenlinks (PETA, Cruelty Free International/Leaping Bunny, Cruelty-Free Kitty, Herstellerseiten).
- **USDA FoodData Central** (optional, eigener kostenloser API-Schlüssel) – Public Domain.
- Bibliotheken (zur Laufzeit von jsDelivr geladen): ZXing `@zxing/library` (Apache-2.0), Tesseract.js (Apache-2.0).

Details: `LICENSES.md`.

## Haftungsausschluss

Alle Einschätzungen erfolgen automatisch und **ohne Gewähr**. Rezepturen ändern sich, Datenbankeinträge können fehlen, veraltet oder falsch sein. VeganCheck **ersetzt keine ärztliche Beratung** – bei Allergien gilt immer die Zutatenliste auf der Packung. „Cruelty-free“ heißt nicht „vegan“. Marken- und Siegelnamen gehören ihren Inhabern; keine Verbindung zu Open Food Facts, dem Max Rubner-Institut oder PETA.
