# Quellen- und Lizenzhinweise

## Open Food Facts / Open Beauty Facts
Produktdaten werden zur Laufzeit von https://world.openfoodfacts.org bzw. https://world.openbeautyfacts.org abgerufen.
Datenbank: Open Database License (ODbL) 1.0 – https://opendatacommons.org/licenses/odbl/1-0/
Einzelne Inhalte: Database Contents License – https://opendatacommons.org/licenses/dbcl/1-0/
Bilder: Creative Commons BY-SA.

## Bundeslebensmittelschlüssel (data/bls.json, data/bls-meta.json)
Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0. Karlsruhe.
DOI: 10.25826/Data20251217-134202-0 – https://blsdb.de
Lizenz: Creative Commons Namensnennung 4.0 International (CC BY 4.0) – https://creativecommons.org/licenses/by/4.0/deed.de
Änderungen: aus BLS_4_0_Daten_2025_DE.xlsx in ein kompaktes JSON-Format umgewandelt (Auswahl von Nährstoffspalten, Zubereitungsart aus dem Namen abgeleitet, heuristische Vegan-Einschätzung ergänzt). Nährwerte unverändert.

## PETA-Liste (data/cruelty-free-peta.json)
PETA Deutschland e. V.: „Firmen, die nicht an Tieren testen“, Stand 11.02.2025,
https://tierversuchsfrei.peta-approved.de/wp-content/uploads/firmen-die-nicht-an-tieren-testen.pdf
Firmennamen, Websites und Kennzeichnungen wurden für die private, nicht-kommerzielle Nutzung in JSON übertragen. Keine Verbindung zu PETA; der aktuelle Stand kann abweichen.

## Eigene Markenliste (data/cruelty-free.json, data/cruelty-free-meta.json)
Eigene Zusammenstellung (Stand 13.12.2026, geprüft 14.12.2026) mit Quellenlinks je Marke. Marken- und Siegelnamen gehören ihren Inhabern.

## USDA FoodData Central (optional)
U.S. Department of Agriculture, Agricultural Research Service – Public Domain (CC0). Nur mit eigenem API-Schlüssel des Nutzers.

## Bibliotheken (zur Laufzeit von cdn.jsdelivr.net geladen)
- ZXing `@zxing/library` 0.21.3 – Apache License 2.0
- Tesseract.js – Apache License 2.0
