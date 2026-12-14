/*
 * health-engine.js – Gesundheits-Engine für VeganCheck
 *
 * (a) Allergien UND Unverträglichkeiten des Nutzers prüfen – inkl. der Frage,
 *     ob der Nutzer nur auf die ROHE Form reagiert oder auch auf die erhitzte.
 * (b) Allgemeine Ernährungshinweise (Nährwert-Ampel, Nutri-Score, NOVA, Anreicherung).
 *
 * Eingaben sind Produkte aus der Open-Food-Facts-API v2; alle Felder optional.
 * Keine Abhängigkeiten. Läuft im Browser (window.HealthEngine) und in Node (module.exports).
 *
 * Aufbau: 1. Daten (Katalog, Begriffslisten, Schwellenwerte)  2. Logik.
 * Alle Angaben sind Hinweise, keine medizinische Beratung.
 */
// Alles in einer Funktion gekapselt, damit im Browser keine globalen Namen
// mit anderen Skripten (vegan-engine.js, app.js …) kollidieren.
const { CATALOG, checkProduct, checkIngredientsText, detectProcessing, nutritionAdvice } = (function () {
'use strict';

/* =====================================================================
 * 1. DATEN
 * ===================================================================== */

// Wortgrenzen, die auch Umlaute korrekt behandeln (\b kennt keine Umlaute).
const L = '(?<!\\p{L})'; // links kein Buchstabe
const R = '(?!\\p{L})';  // rechts kein Buchstabe
const ENUM = (n) => L + 'e\\s?-?' + n + '(?!\\d)'; // E-Nummern: "E420", "E 420", "E-420"

/* ---------- Katalog (Auswahlliste in den Einstellungen) ---------- */
const CATALOG = [
  // --- Die 14 EU-Hauptallergene (+ einzelne Schalenfrüchte) ---
  { id: 'gluten', name: 'Glutenhaltiges Getreide (Weizen, Roggen, Gerste, Hafer, Dinkel …)', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Weitgehend hitzestabil – auch Backwaren, Nudeln und Gebäck lösen Reaktionen aus.', aliases: ['Weizen', 'Getreide', 'Gluten', 'Wheat'] },
  { id: 'krebstiere', name: 'Krebstiere', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Hitzestabil (Tropomyosin) – auch gekocht oder gebraten allergen; selbst Kochdämpfe können Reaktionen auslösen.', aliases: ['Garnelen', 'Shrimps', 'Krabben', 'Hummer'] },
  { id: 'ei', name: 'Eier', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Ovomukoid ist hitzestabil, Ovalbumin hitzelabil – manche vertragen durchgebackenes Ei (z. B. in Kuchen), aber nur nach ärztlicher Abklärung.', aliases: ['Hühnerei', 'Egg'] },
  { id: 'fisch', name: 'Fisch', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Hitzestabil (Parvalbumin) – auch gekocht, gebraten oder als Konserve allergen.', aliases: ['Fish', 'Lachs', 'Thunfisch'] },
  { id: 'erdnuss', name: 'Erdnüsse', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Hitzestabil – auch geröstet, gebacken oder gekocht allergen. Trockenes Rösten kann die IgE-Bindung (Ara h 1/2) sogar verstärken; Kochen in Wasser senkt sie nur teilweise.', aliases: ['Erdnuss', 'Peanut', 'Erdnussbutter'] },
  { id: 'soja', name: 'Soja', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Teilweise hitzestabil: Gly m 4 (birkenpollen-assoziiert) ist hitzelabil, bleibt aber in wenig erhitzten Produkten wie Sojadrinks und Proteinpulver aktiv; die Speicherproteine (Gly m 5/6) sind hitzestabil.', aliases: ['Soy', 'Tofu'] },
  { id: 'milch', name: 'Milch (Milcheiweiß-Allergie)', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Kasein ist hitzestabil, Molkenproteine teilweise hitzelabil. Viele (in Studien ca. 3 von 4) milchallergische Kinder vertragen stark durchgebackene Milch, z. B. im Kuchen – nur nach ärztlicher Abklärung.', aliases: ['Milcheiweiß', 'Kuhmilch', 'Milk', 'Kasein'] },
  { id: 'schalenfruechte', name: 'Schalenfrüchte (alle Nüsse)', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Überwiegend hitzestabil (Speicherproteine) – Rösten oder Backen macht Nüsse meist nicht verträglich.', aliases: ['Nüsse', 'Nuss', 'Tree nuts'] },
  { id: 'haselnuss', name: 'Haselnuss', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Cor a 1 (birkenpollen-assoziiert) ist hitzelabil – geröstete Haselnüsse werden dann oft vertragen; die Speicherproteine (Cor a 9, Cor a 14) sind hitzestabil und für schwere Reaktionen verantwortlich.', aliases: ['Hazelnut', 'Nuss'] },
  { id: 'mandel', name: 'Mandel', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Speicherproteine (Pru du 6) sind weitgehend hitzestabil – auch geröstet oder gebacken (Marzipan) allergen.', aliases: ['Almond', 'Marzipan'] },
  { id: 'walnuss', name: 'Walnuss', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Hitzestabil (Jug r 1, Jug r 2) – auch in Backwaren allergen.', aliases: ['Walnut', 'Baumnuss'] },
  { id: 'cashew', name: 'Cashew', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Hitzestabil (Ana o 1–3) – auch geröstet allergen; oft schwere Reaktionen.', aliases: ['Cashewkerne'] },
  { id: 'pistazie', name: 'Pistazie', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Hitzestabil – Kreuzreaktion mit Cashew häufig.', aliases: ['Pistachio'] },
  { id: 'pekannuss', name: 'Pekannuss', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Hitzestabil; eng verwandt mit Walnuss (häufige Kreuzreaktion).', aliases: ['Pecan'] },
  { id: 'paranuss', name: 'Paranuss', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Hitzestabil (2S-Albumin Ber e 1).', aliases: ['Brazil nut'] },
  { id: 'macadamia', name: 'Macadamia', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Weitgehend hitzestabil – Datenlage begrenzt, auch geröstet als allergen betrachten.', aliases: ['Queenslandnuss'] },
  { id: 'sellerie', name: 'Sellerie', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Teilweise hitzestabil – Api g 1 wird beim Kochen abgebaut, andere Sellerieallergene nicht; auch gekocht oder als Gewürz oft problematisch.', aliases: ['Celery', 'Knollensellerie', 'Staudensellerie'] },
  { id: 'senf', name: 'Senf', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Hitzestabil (2S-Albumin Sin a 1) – auch in gekochten Saucen allergen.', aliases: ['Mustard', 'Senfsaat'] },
  { id: 'sesam', name: 'Sesam', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Hitzestabil – auch geröstet (Sesamöl, Tahin) allergen.', aliases: ['Sesame', 'Tahin'] },
  { id: 'sulfite', name: 'Schwefeldioxid / Sulfite', group: 'eu14', defaultType: 'unvertraeglichkeit',
    heatInfo: 'Erhitzen reduziert Sulfite nur teilweise (SO₂ kann entweichen) – darauf ist kein Verlass.', aliases: ['Sulfit', 'E220', 'Schwefel'] },
  { id: 'lupine', name: 'Lupine', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Hitzestabil – auch in Backwaren allergen; Kreuzreaktion mit Erdnuss möglich.', aliases: ['Lupin', 'Lupinenmehl'] },
  { id: 'weichtiere', name: 'Weichtiere', group: 'eu14', defaultType: 'allergie',
    heatInfo: 'Hitzestabil (Tropomyosin) – auch gekocht allergen.', aliases: ['Muscheln', 'Tintenfisch', 'Schnecken'] },

  // --- Obst & Gemüse (oft pollenassoziierte Kreuzallergien) ---
  { id: 'apfel', name: 'Apfel', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Mal d 1 (Birkenpollen-assoziiert) wird beim Kochen/Backen meist zerstört – viele vertragen Apfelmus/Apfelkuchen. Bei LTP-Allergie (Mal d 3) sind auch erhitzte Äpfel problematisch.', aliases: ['Apple', 'Äpfel'] },
  { id: 'birne', name: 'Birne', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Pyr c 1 (Birkenpollen-assoziiert) ist hitzelabil – gekochte Birne/Kompott wird oft vertragen; bei LTP-Allergie nicht.', aliases: ['Pear'] },
  { id: 'pfirsich', name: 'Pfirsich / Nektarine', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Pru p 1 ist hitzelabil; Pru p 3 (LTP, v. a. in der Schale) ist hitzestabil – bei LTP-Allergie auch Saft und Konserven problematisch.', aliases: ['Peach', 'Nektarine'] },
  { id: 'kirsche', name: 'Kirsche', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Pru av 1 (Birkenpollen-assoziiert) ist hitzelabil – gekochte Kirschen werden oft vertragen; LTP (Pru av 3) ist hitzestabil.', aliases: ['Cherry', 'Sauerkirsche'] },
  { id: 'aprikose', name: 'Aprikose', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Pru ar 1 (Birkenpollen) ist hitzelabil; LTP (Pru ar 3) ist hitzestabil.', aliases: ['Marille', 'Apricot'] },
  { id: 'pflaume', name: 'Pflaume / Zwetschge', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Pru d 1 (Birkenpollen) ist hitzelabil – Pflaumenmus/-kuchen wird oft vertragen; LTP ist hitzestabil.', aliases: ['Zwetschge', 'Plum'] },
  { id: 'kiwi', name: 'Kiwi', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Act d 1 (Actinidin) wird durch Erhitzen weitgehend inaktiviert, andere Kiwi-Allergene (z. B. Act d 2) sind stabiler – gekochte Kiwi wird nicht von allen vertragen.', aliases: [] },
  { id: 'karotte', name: 'Karotte / Möhre', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Dau c 1 (Birkenpollen) ist relativ hitzelabil, wird durch Kochen aber nicht immer vollständig zerstört – gekochte Karotten werden teils vertragen.', aliases: ['Möhre', 'Carrot'] },
  { id: 'tomate', name: 'Tomate', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Teils hitzelabil (Profilin, Bet-v-1-Homologe), teils hitzestabil (LTP Sola l 3) – gekochte Tomatenprodukte werden von manchen vertragen.', aliases: ['Tomato', 'Ketchup'] },
  { id: 'banane', name: 'Banane', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Profilin und Chitinasen (Latex-Frucht-Syndrom) sind weitgehend hitzelabil – gebackene/gekochte Banane wird oft besser vertragen.', aliases: ['Banana'] },
  { id: 'erdbeere', name: 'Erdbeere', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Fra a 1 (Birkenpollen) ist hitzelabil – Erdbeerkonfitüre wird oft besser vertragen; Reaktionen sind häufig pseudoallergisch (Histaminliberator).', aliases: ['Strawberry'] },
  { id: 'mango', name: 'Mango', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Teilweise hitzelabil (Profilin, Bet-v-1-Homologe); bei Kreuzreaktion mit Beifuß oder Latex auch verarbeitet möglich.', aliases: [] },
  { id: 'melone', name: 'Melone', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Profilin (Cuc m 2) ist hitzelabil – Reaktionen meist nur auf rohe Melone (Gräser-/Beifußpollen-assoziiert).', aliases: ['Melon', 'Wassermelone', 'Honigmelone'] },
  { id: 'paprika', name: 'Paprika', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Teilweise hitzelabil (Profilin, Bet-v-1-Homologe) – gekochter Paprika wird oft besser vertragen; Gewürzpaprika kann dennoch Reaktionen auslösen.', aliases: ['Bell pepper', 'Spitzpaprika'] },
  { id: 'kartoffel', name: 'Kartoffel', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Patatin (Sol t 1) ist hitzelabil – Reaktionen meist nur auf rohe Kartoffel (z. B. beim Schälen); gekochte wird meist vertragen.', aliases: ['Potato', 'Erdapfel'] },
  { id: 'avocado', name: 'Avocado', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Latex-assoziierte Allergene (Chitinasen) sind weitgehend hitzelabil – verarbeitete Avocado ist trotzdem nicht verlässlich verträglich.', aliases: [] },
  { id: 'litschi', name: 'Litschi', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Profilin (Lit c 1) ist hitzelabil – Reaktionen meist auf frische Litschi.', aliases: ['Lychee'] },
  { id: 'erbse', name: 'Erbse (inkl. Erbsenprotein)', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Speicherproteine (Vicilin, Convicilin) sind hitzestabil – auch gekocht und als Erbsenprotein allergen.', aliases: ['Pea', 'Erbsenprotein'] },
  { id: 'linse', name: 'Linse', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Hitzestabil (Len c 1) – Kochen reduziert die Allergenität kaum.', aliases: ['Lentil'] },
  { id: 'kichererbse', name: 'Kichererbse', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Weitgehend hitzestabil – auch gekocht (z. B. Hummus) allergen.', aliases: ['Chickpea', 'Hummus'] },
  { id: 'buchweizen', name: 'Buchweizen', group: 'obst-gemuese', defaultType: 'allergie',
    heatInfo: 'Hitzestabil (Fag e 2) – auch gekocht/gebacken oft schwere Reaktionen.', aliases: ['Buckwheat', 'Soba'] },

  // --- Unverträglichkeiten (dosisabhängig) ---
  { id: 'laktose', name: 'Laktoseintoleranz', group: 'unvertraeglichkeit', defaultType: 'unvertraeglichkeit',
    heatInfo: 'Erhitzen ändert den Laktosegehalt nicht.', aliases: ['Laktose', 'Milchzucker', 'Lactose'] },
  { id: 'fruktose', name: 'Fruktosemalabsorption', group: 'unvertraeglichkeit', defaultType: 'unvertraeglichkeit',
    heatInfo: 'Erhitzen ändert den Fruktosegehalt nicht – Trocknen konzentriert ihn sogar.', aliases: ['Fruktose', 'Fruchtzucker', 'Fructose'] },
  { id: 'sorbit', name: 'Sorbit / Zuckeralkohole', group: 'unvertraeglichkeit', defaultType: 'unvertraeglichkeit',
    heatInfo: 'Erhitzen baut Sorbit und andere Zuckeralkohole nicht ab.', aliases: ['Sorbitol', 'Polyole', 'E420', 'Xylit'] },
  { id: 'histamin', name: 'Histaminintoleranz', group: 'unvertraeglichkeit', defaultType: 'unvertraeglichkeit',
    heatInfo: 'Erhitzen baut Histamin nicht ab – Histamin ist hitzestabil.', aliases: ['Histamin', 'HIT'] },
  { id: 'gluten-sensitivitaet', name: 'Gluten-/Weizensensitivität (nicht-zöliakisch)', group: 'unvertraeglichkeit', defaultType: 'unvertraeglichkeit',
    heatInfo: 'Erhitzen ändert den Glutengehalt nicht.', aliases: ['Glutensensitivität', 'NCGS', 'Weizensensitivität'] },
  { id: 'zoeliakie', name: 'Zöliakie (Autoimmunerkrankung – streng glutenfrei)', group: 'unvertraeglichkeit', defaultType: 'allergie',
    heatInfo: 'Gluten ist hitzestabil – Backen oder Kochen macht es nicht verträglich; schon Spuren können schaden.', aliases: ['Zöliakie', 'Sprue', 'Celiac', 'glutenfrei'] },
  { id: 'glutamat', name: 'Glutamat-Empfindlichkeit', group: 'unvertraeglichkeit', defaultType: 'unvertraeglichkeit',
    heatInfo: 'Erhitzen ändert den Glutamatgehalt nicht.', aliases: ['Glutamat', 'MSG', 'Geschmacksverstärker', 'E621'] },
  { id: 'salicylate', name: 'Salicylat-Empfindlichkeit (optional)', group: 'unvertraeglichkeit', defaultType: 'unvertraeglichkeit',
    heatInfo: 'Erhitzen ändert den Salicylatgehalt kaum.', aliases: ['Salicylat', 'Salizylat'] },
  { id: 'fodmap', name: 'FODMAP-Hinweise (z. B. Reizdarm)', group: 'unvertraeglichkeit', defaultType: 'unvertraeglichkeit',
    heatInfo: 'Erhitzen ändert den FODMAP-Gehalt kaum (Kochwasser kann lösliche FODMAPs teilweise auslaugen).', aliases: ['FODMAP', 'Reizdarm', 'IBS'] }
];

/* ---------- Gemeinsame Begriffslisten (Regex-Quellen, Text wird kleingeschrieben) ---------- */

// Milch – Zutaten (DE/EN/FR/IT/NL)
const MILK_TERMS = [
  'milch', 'molke', 'sahne', 'rahm', 'butter', 'käse', 'kaese', 'joghurt', 'jogurt', 'yogh?urt', 'quark', 'schmand',
  'kefir', 'laktose', 'lactose', 'kasein', 'casein', 'whey', 'lactalbumin', 'laktalbumin', 'lactoglobulin', 'ghee',
  L + 'milk', L + 'cream', 'cheese', 'mascarpone', 'mozzarella', 'ricotta', 'parmesan', 'parmigiano', 'grana\\s+padano',
  'pecorino', 'emmentaler', 'gouda', 'cheddar', L + 'feta' + R, 'camembert', L + 'brie' + R, 'gorgonzola', 'skyr',
  'cr[èe]me\\s+fra[îi]che', L + 'lait' + R, L + 'laitier', L + 'latte' + R, 'lattosio', 'latticin', L + 'melk',
  L + 'kaas', 'fromage', 'formaggio', 'beurre', L + 'burro' + R, L + 'panna' + R, 'zuivel'
];
const PLANT_PREFIX = '(?:kokos(?:nuss)?|mandel|hafer|soja|reis|haselnuss|cashew|erbsen|pflanzen|dinkel|lupinen|hanf|macadamia|pistazien|walnuss|kichererbsen|pflanzlich\\p{L}*\\s+)';
const MILK_EXCLUDE = [
  PLANT_PREFIX + '[-\\s]?(?:milch|drink|sahne|joghurt|jogurt|butter|käse|kaese|quark|creme|crème|cuisine|rahm)',
  '(?:coconut|almond|oat|soy|soya|rice|cashew|plant|pea|hemp|hazelnut|nut)[-\\s]?(?:milk|cream|yogh?urt|butter|cheese|drink)',
  'kakaobutter', 'cocoa\\s?butter', 'shea\\s?butter', 'erdnussbutter', 'peanut\\s?butter', 'nussbutter', 'sesambutter',
  'butternut', 'butternuss', 'apfelbutter',
  // INCI (Kosmetik): "Butyrospermum Parkii (Shea) Butter", "Theobroma Cacao Seed Butter", "Mangifera Indica Seed Butter"
  '(?:parkii|butyrospermum|nucifera|indica|gratissima|europaea|argania|spinosa|murumuru|cupuacu|grandiflorum|kokum|illipe|shorea|garcinia|astrocaryum|irvingia|madhuca|orbignya|babassu|seed|kernel|fruit|mango|avocado|olive|aloe)\\s*(?:\\([\\p{L}\\s]+\\)\\s*)?butter',
  'milchs[äa]ure\\p{L}*', 'milchsaeure\\p{L}*', 'milchsauer\\p{L}*', 'lactic\\s+acid', 'acide\\s+lactique', 'acido\\s+lattico',
  'lait\\s+(?:de|d\')\\s*(?:coco|amande|soja|riz|avoine)', 'latte\\s+di\\s+(?:cocco|mandorla|soia|riso|avena)', 'kokosmelk',
  'milk\\s?thistle', 'cream\\s+of\\s+tartar', 'vegan\\p{L}*\\s+(?:käse|kaese|cheese|butter|joghurt)', 'käse-?(?:alternative|ersatz)',
  'cheese\\s+alternative', 'wasserkefir'
];
// Gereifter Hartkäse (praktisch laktosefrei) und Butter (wenig Laktose)
const HARD_CHEESE = 'parmesan|parmigiano|grana\\s+padano|pecorino|emmentaler|bergk(?:ä|ae)se|hartk(?:ä|ae)se|alter\\s+gouda|gouda,?\\s*(?:alt|mittelalt)|cheddar|gruy[èe]re|comt[ée]|appenzeller|manchego|sbrinz|tilsiter';
const BUTTER_FAT = 'butter(?!milch)|butterreinfett|butterschmalz|ghee|beurre|' + L + 'burro' + R;

// Präzisionsfermentation: tierfrei hergestellte, aber strukturgleiche Milch-/Ei-Proteine.
// Allergen bleibt erhalten (Milch-/Eiallergie → immer meiden), Laktose fehlt meist.
const PF_MARKER = 'tierfrei\\p{L}*|tierisch\\s*frei|animal[-\\s]?free|non[-\\s]?animal|pr(?:ä|ae)zisionsfermentation|precision[-\\s]?ferment\\p{L}*|(?:aus|durch|mittels)\\s+(?:pr(?:ä|ae)zisions)?fermentation|fermentativ\\s+hergestellt\\p{L}*|perfect\\s+day|every\\s+company|the\\s+every\\s+co|remilk|new\\s+culture|bon\\s+vivant|onego';
const PF_PROTEIN = 'molken?protein\\p{L}*|molke\\p{L}*|whey(?:\\s+protein)?|(?:β|beta)[-\\s]?lacto?globulin|lacto?globulin|kasein\\p{L}*|casein\\p{L}*|milchprotein\\p{L}*|milk\\s+protein|ovalbumin|eiwei(?:ß|ss)|egg\\s+(?:white\\s+)?protein';
const SOFT_PF_LACTOSE = {
  re: '(?:' + PF_PROTEIN + ')[^,;]{0,40}?(?:' + PF_MARKER + ')\\)?|(?:' + PF_MARKER + ')[^,;]{0,40}?(?:' + PF_PROTEIN + ')',
  level: 'info',
  reason: 'Tierfrei per Präzisionsfermentation hergestelltes Milchprotein – in der Regel laktosefrei (bei Milcheiweiß-Allergie trotzdem meiden).'
};

// Glutenhaltiges Getreide (ohne Hafer – der wird gesondert behandelt)
const GLUTEN_GRAIN_TERMS = [
  'weizen', 'roggen', 'gerste', 'dinkel', 'kamut', 'khorasan', 'gr[üu]nkern', 'gruenkern', L + 'emmer', 'einkorn', 'triticale',
  'malz', 'gluten', 'seitan', 'bulgur', 'couscous', 'paniermehl', 'semmelbr[öo]sel', 'semmelbroesel',
  L + 'wheat', 'barley', L + 'rye' + R, L + 'spelt', L + 'malt(?:ed)?' + R, 'durum', 'farro', L + 'bl[ée]' + R, L + 'orge' + R,
  'seigle', '[ée]peautre', 'frumento', L + 'grano' + R, L + 'orzo' + R, 'segale', L + 'tarwe', L + 'gerst', 'rogge'
];
const OAT_TERMS = ['hafer', L + 'oats?' + R, 'oatmeal', 'avoine', L + 'avena' + R, 'havermout', L + 'haver' + R];
const GLUTEN_EXCLUDE = ['buchweizen', 'buckwheat', 'bl[ée]\\s+noir', 'grano\\s+saraceno', 'boekweit', 'sarrasin'];
const SOFT_GLUTEN_EXEMPT = {
  re: '(?:glukose|glucose|dextrose)[-\\s]?sirup\\s*\\(?\\s*(?:aus|from)\\s+weizen\\)?|weizenglukosesirup|(?:dextrose|maltodextrin)\\s*\\(?\\s*(?:aus|from)\\s+weizen\\)?|(?:glucose\\s+syrup|maltodextrin|dextrose)\\s*\\(?\\s*(?:from\\s+)?wheat\\)?',
  level: 'info',
  reason: 'Glukosesirup/Dextrose/Maltodextrin auf Weizenbasis ist laut EU-Recht von der Allergenkennzeichnung ausgenommen (Gluten wird bei der Herstellung entfernt).'
};
const SOFT_GF_OATS = {
  re: 'glutenfrei\\p{L}*\\s+(?:hafer|haferflocken|oats?)\\p{L}*|gluten[-\\s]free\\s+oats?',
  level: 'info',
  reason: 'Glutenfreier Hafer – für die meisten Menschen mit Zöliakie geeignet.'
};

// Schalenfrüchte
const NUT_EXCLUDE = [
  'muskatn(?:uss|üsse|uesse)', 'muskat', 'nutmeg', 'noix\\s+de\\s+muscade', 'noce\\s+moscata', 'tigern(?:uss|üsse)', 'tiger\\s?nuts?',
  'erdmandel\\p{L}*', 'kolan(?:uss|üsse)', 'kola\\s?nuts?', 'pine\\s?nuts?', 'pinienkern\\p{L}*', 'butternuss\\p{L}*', 'butternut',
  'erdn(?:uss|üss|uess)\\p{L}*', 'peanuts?', 'arachid\\p{L}*'
];
const COCONUT = 'kokosn(?:uss|üsse|uesse)\\p{L}*|coconut|noix\\s+de\\s+coco|noce\\s+di\\s+cocco|kokosnoot';
const NUTS = {
  haselnuss: ['haseln(?:uss|üss|uess)', 'hazelnut', 'noisette', 'nocciol', 'hazelnoot', 'filbert', 'gianduja'],
  mandel: ['mandel', 'almond', 'amande', 'mandorl', 'amandel', 'marzipan'],
  walnuss: ['waln(?:uss|üss|uess)', 'walnut', 'noix\\s+de\\s+grenoble', L + 'noc[ei]' + R, 'walnoot', 'baumn(?:uss|üss)'],
  cashew: ['cashew', 'kaschu', 'cajou', 'anacard'],
  pistazie: ['pista(?:zie|chio|che|cchi)'],
  pekannuss: ['pekan', 'pecan', 'pacane'],
  paranuss: ['paran(?:uss|üss|uess)', 'brazil\\s?nuts?', 'noix\\s+du\\s+br[ée]sil', 'paranoot'],
  macadamia: ['macadamia', 'queensland\\s?nuts?']
};
const ALL_SPECIFIC_NUTS = [].concat(...Object.values(NUTS));
const GENERIC_NUT_WORDS = [
  'schalenfr(?:ü|u|ue)\\p{L}*', 'n(?:uss|üsse|uesse)', L + 'nuts?' + R, 'tree\\s?nuts?', 'fruits?\\s+[àa]\\s+coque', 'frutta\\s+a\\s+guscio',
  L + 'noten' + R, 'nougat', 'krokant', 'praliné'
];

// Zuckeralkohole (Polyole)
const POLYOL_TERMS = [
  'sorbit', ENUM('420'), 'mannit', ENUM('421'), 'isomalt', ENUM('953'), 'maltit', ENUM('965'), 'lactit', 'laktit', ENUM('966'),
  'xylit', ENUM('967'), 'erythrit', ENUM('968'), 'polyol', 'zuckeralkohol', 'sugar\\s+alcohol'
];
const POLYOL_EXCLUDE = ['sorbitan\\p{L}*'];

/* ---------- Muster je Katalogeintrag ----------
 * terms   : Haupttreffer (Zutat enthalten)
 * exclude : vorher ausgeblendet (falsche Treffer, z. B. Kokosmilch bei Milch)
 * soft    : abgeschwächte Treffer mit eigener Stufe/Begründung (z. B. raffiniertes Erdnussöl)
 * vague   : unspezifische Treffer, nur wenn kein Haupttreffer (z. B. "Nüsse" bei Haselnussallergie)
 * vagueBlank : vor "vague" ausgeblendet (andere, eindeutig benannte Sorten)
 * heatStable : true | 'teilweise' | false  (für "reagiert nur auf roh")
 * heatIrrelevant : Erhitzen spielt für diese Unverträglichkeit keine Rolle
 * strict  : immer wie Allergie behandeln (Zöliakie), Spuren = meiden
 * hintOnly: nur Hinweise (info), z. B. FODMAP
 * goodLabels / goodText : Kennzeichnung "frei von"
 */
const PATTERNS = {
  gluten: { terms: GLUTEN_GRAIN_TERMS.concat(OAT_TERMS), exclude: GLUTEN_EXCLUDE, soft: [SOFT_GLUTEN_EXEMPT], heatStable: true },
  krebstiere: {
    terms: ['krebs', 'garnele', 'shrimp', 'krabbe', 'hummer', 'languste', 'scampi', 'krill', L + 'crabs?' + R, 'lobster', 'prawn', 'crayfish',
      'crustace', 'krustentier', 'crevette', 'gamber', 'garnalen', 'langoustine'],
    heatStable: true
  },
  ei: {
    terms: [
      L + '(?:hühner|huhner|freiland|bodenhaltungs|bio|voll|trocken|flüssig|frisch)?ei(?:er|gelb|dotter|klar|weiß|weiss|pulver)?' + R,
      L + 'eier', 'vollei', 'eigelb', 'eiklar', 'hühnerei', 'eipulver', 'trockenei', 'ovalbumin', 'lysozym', L + 'eggs?' + R,
      'egg\\s+(?:white|yolk)', 'albumen', L + 'œufs?' + R, L + 'oeufs?' + R, L + 'uov[oa]' + R, L + 'eieren' + R
    ],
    exclude: ['eiersatz', 'ei-ersatz', 'egg\\s+(?:replacer|substitute)'],
    soft: [{ re: 'mayonnaise|mayo' + R, level: 'warn', reason: 'Mayonnaise enthält meist Ei – Zutatenliste der Mayonnaise prüfen.' }],
    heatStable: false, pfAllergen: true
  },
  fisch: {
    terms: [
      'fisch', L + 'lachs', 'seelachs', 'kabeljau', L + 'dorsch', 'hering', 'makrele', 'sardelle', 'sardine', 'anchovi', 'forelle', 'scholle',
      L + 'hecht', 'zander', 'tilapia', 'pangasius', 'surimi', 'heilbutt', 'barsch', 'karpfen', 'sprotte', 'kaviar', 'caviar', L + 'fish',
      'salmon', L + 'tuna' + R, L + 'cod' + R, 'anchov', 'haddock', 'mackerel', 'herring', 'trout', 'poisson', 'pesce', L + 'vis' + R,
      'saumon', L + 'thon' + R, 'tonno', 'merluzzo', 'acciugh', L + 'alici' + R
    ],
    exclude: ['tintenfisch\\p{L}*', 'shellfish', 'jellyfish', 'cuttlefish', 'crayfish', 'starfish', 'lachsschinken'],
    soft: [{ re: 'worcester\\p{L}*', level: 'warn', reason: 'Worcestersauce enthält meist Sardellen.' }],
    heatStable: true
  },
  erdnuss: {
    terms: ['erdn(?:uss|üss|uess)', 'peanut', 'arachid(?!on)', 'arachis', 'cacahu[èe]te', L + 'pinda', 'groundnut'],
    soft: [{
      re: '(?:hoch|voll)?raffiniert\\p{L}*\\s+erdn(?:uss|üss)(?:öl|oel|fett)|erdn(?:uss|üss)(?:öl|oel|fett)\\s*[(,]?\\s*(?:voll\\s*|hoch)?raffiniert\\p{L}*|refined\\s+peanut\\s+(?:oil|fat)|peanut\\s+oil\\s*[(,]?\\s*refined',
      level: 'info', reason: 'Hochraffiniertes Erdnussöl ist meist allergenarm (Eiweiß weitgehend entfernt) – bei schwerer Allergie trotzdem ärztlich abklären.'
    }],
    heatStable: true
  },
  soja: {
    terms: ['soja', L + 'soy', 'soya', 'tofu', 'tempeh', L + 'miso' + R, 'edamame', 'shoyu', 'tamari', L + 'soia' + R],
    soft: [
      { re: '(?:voll\\s*|hoch)?raffiniert\\p{L}*\\s+soja(?:öl|oel)|soja(?:öl|oel)|soy(?:bean|a)?\\s+oil|tocopherol\\p{L}*\\s*\\(?\\s*(?:aus\\s+)?soja\\)?', level: 'info', reason: 'Raffiniertes Sojaöl und Tocopherole aus Soja enthalten kaum Eiweiß (EU-rechtlich ausgenommen).' },
      { re: 'soja-?lecithin\\p{L}*|lecithin\\p{L}*\\s*\\(\\s*soja\\s*\\)|soy(?:a)?\\s+lecithin|lecithin\\p{L}*\\s*\\(\\s*soy\\p{L}*\\s*\\)|e\\s?322\\s*\\(\\s*soja\\s*\\)', level: 'warn', reason: 'Sojalecithin enthält nur sehr wenig Sojaeiweiß – wird von vielen vertragen, aber nicht von allen.' }
    ],
    heatStable: 'teilweise'
  },
  milch: { terms: MILK_TERMS, exclude: MILK_EXCLUDE, heatStable: false, pfAllergen: true },
  schalenfruechte: {
    terms: ALL_SPECIFIC_NUTS.concat(GENERIC_NUT_WORDS.filter((w) => !/nougat|krokant|praliné/.test(w))),
    exclude: NUT_EXCLUDE,
    soft: [{ re: COCONUT, level: 'info', reason: 'Kokosnuss zählt rechtlich nicht zu den Schalenfrüchten; Kokosallergie ist selten – bei Unsicherheit ärztlich abklären.' }],
    vague: ['nougat', 'krokant', 'praliné'],
    heatStable: true
  },
  sellerie: { terms: ['sellerie', 'celery', 'c[ée]leri', 'sedano', 'selderij', 'celeriac'], heatStable: 'teilweise' },
  senf: { terms: ['senf', 'mustard', 'moutarde', 'senape', 'mosterd'], heatStable: true },
  sesam: { terms: ['sesam', 'sesame', 'tahin', 'gomasio', 'gomashio', 's[ée]same', 'sesamzaad'], heatStable: true },
  sulfite: {
    terms: ['schwefeldioxid', 'sulfit', 'sulphit', 'disulfit', 'sulph?ur\\s+dioxide', 'sulfur\\s+dioxide', ENUM('22[0-8]'), 'geschwefelt',
      'solfit', 'anhydride\\s+sulfureux', 'schweflige\\s+s[äa]ure'],
    heatStable: true, heatIrrelevant: true
  },
  lupine: { terms: ['lupin'], heatStable: true },
  weichtiere: {
    terms: ['weichtier', 'muschel', 'auster', 'tintenfisch', 'kalmar', L + 'sepia', 'oktopus', 'octopus', 'krake', L + 'schnecke',
      'weinbergschnecke', 'abalone', 'mollus', 'mussel', 'oyster', L + 'clams?' + R, 'squid', 'scallop', 'calamar', 'vongole', 'cozze',
      L + 'moules?' + R, 'hu[îi]tre', 'escargot', 'cuttlefish'],
    exclude: ['muschelnudel\\p{L}*', 'austernpilz\\p{L}*', 'austernseitling\\p{L}*', 'oyster\\s+mushrooms?'],
    heatStable: true
  },

  // Obst & Gemüse
  apfel: {
    terms: ['apfel', 'äpfel', 'aepfel', L + 'apples?', L + 'pommes?' + R, L + 'mel[ae]' + R, L + 'appel'],
    exclude: ['granat(?:a|ä)pf\\p{L}*', 'erd(?:a|ä)pf\\p{L}*', 'pineapple\\p{L}*', 'pommes?\\s+de\\s+terre', 'pommes\\s+frites', 'apfelsine\\p{L}*'],
    soft: [
      { re: 'apfel(?:wein)?essig|apple\\s+cider\\s+vinegar|cider\\s+vinegar|vinaigre\\s+de\\s+cidre|aceto\\s+di\\s+mele', level: 'info', reason: 'Apfelessig ist stark verarbeitet – Apfelallergene sind darin praktisch nicht mehr enthalten.' },
      { re: 'apfelpektin|apple\\s+pectin|pektin\\s*\\(?\\s*aus\\s+(?:ä|a)pfeln\\)?', level: 'info', reason: 'Apfelpektin ist ein gereinigter Ballaststoff und praktisch eiweißfrei.' }
    ],
    heatStable: false
  },
  birne: { terms: ['birne', L + 'pears?' + R, L + 'poires?' + R, L + 'pera' + R, L + 'peren' + R], heatStable: false },
  pfirsich: { terms: ['pfirsich', 'nektarine', 'peach', 'nectarine', L + 'p[êe]ches?' + R, L + 'pesca' + R, L + 'pesche' + R, 'perzik'], heatStable: false },
  kirsche: {
    terms: ['kirsch', L + 'cherr(?:y|ies)', L + 'cerises?' + R, 'ciliegi', L + 'kersen'],
    exclude: ['kirschtomate\\p{L}*', 'cherry\\s?tomato\\p{L}*', 'cherrytomate\\p{L}*', 'kirschlorbeer\\p{L}*', 'kirschpaprika'],
    heatStable: false
  },
  aprikose: { terms: ['aprikose', 'marille', 'apricot', 'abricot', 'albicocc', 'abrikoos'], heatStable: false },
  pflaume: { terms: ['pflaume', 'zwetsch', 'mirabelle', 'reneklode', L + 'plums?' + R, L + 'prunes?' + R, L + 'prugn', 'pruim'], heatStable: false },
  kiwi: { terms: ['kiwi'], heatStable: false },
  karotte: { terms: ['karotte', 'm(?:ö|oe)hre', 'mohrr(?:ü|ue)be', 'r(?:ü|ue)ebli', 'gelbe\\s+r(?:ü|ue)be', L + 'carrots?', 'carotte', 'carota' + R, L + 'wortel'], heatStable: false },
  tomate: { terms: ['tomate', 'tomato', 'pomodor', 'ketchup', 'passata'], heatStable: false },
  banane: { terms: ['banane', 'banana'], heatStable: false },
  erdbeere: { terms: ['erdbeer', 'strawberr', 'fraise', 'fragol', 'aardbei'], heatStable: false },
  mango: { terms: ['mango(?!ld|stan|steen)', 'mangue'], heatStable: false },
  melone: { terms: ['melone', 'melon', 'cantaloup'], heatStable: false },
  paprika: {
    terms: ['paprika', 'bell\\s+peppers?', 'poivron', 'peperon'],
    soft: [{ re: 'paprikaextrakt|paprika\\s+extract|' + ENUM('160\\s?c') + '|oleoresin\\p{L}*', level: 'info', reason: 'Paprikaextrakt (Farbstoff E160c) enthält kaum Eiweiß – Reaktionen sind selten.' }],
    heatStable: false
  },
  kartoffel: {
    terms: ['kartoffel', 'erd(?:a|ä)pf', L + 'potato', 'pommes?\\s+de\\s+terre', L + 'patat', L + 'aardappel'],
    soft: [{ re: 'kartoffelst(?:ä|ae)rke|potato\\s+starch|f[ée]cule\\s+de\\s+pommes?\\s+de\\s+terre', level: 'info', reason: 'Kartoffelstärke ist weitgehend eiweißfrei – Reaktionen sind selten.' }],
    heatStable: false
  },
  avocado: { terms: ['avocado', L + 'avocats?' + R], heatStable: false },
  litschi: { terms: ['litschi', 'lychee', 'litchi', 'lichee'], heatStable: false },
  erbse: {
    terms: ['erbse', L + 'peas?' + R, 'pea\\s+protein', L + 'pois' + R, 'pisell', L + 'erwt'],
    exclude: ['kichererbse\\p{L}*', 'pois\\s+chiches?'],
    heatStable: true
  },
  linse: { terms: ['linse', 'lentil', 'lentille', 'lenticchi', L + 'linzen'], heatStable: true },
  kichererbse: { terms: ['kichererbse', 'chickpea', 'garbanzo', 'pois\\s+chiches?', L + 'ceci' + R, L + 'hummus', 'kikkererwt', L + 'besan' + R, 'gram\\s+flour'], heatStable: true },
  buchweizen: { terms: ['buchweizen', 'buckwheat', 'sarrasin', 'bl[ée]\\s+noir', 'grano\\s+saraceno', 'boekweit', L + 'soba' + R], heatStable: true },

  // Unverträglichkeiten
  laktose: {
    terms: MILK_TERMS, exclude: MILK_EXCLUDE,
    soft: [
      SOFT_PF_LACTOSE,
      { re: HARD_CHEESE, level: 'info', reason: 'Gereifter Hartkäse ist praktisch laktosefrei.' },
      { re: BUTTER_FAT, level: 'info', reason: 'Butter/Butterfett enthält nur wenig Laktose – in üblichen Mengen meist verträglich.' }
    ],
    goodLabels: ['en:lactose-free', 'en:no-lactose', 'en:lactosefree', 'de:laktosefrei'],
    goodText: 'laktosefrei|lactose[-\\s]?free|ohne\\s+laktose|sans\\s+lactose|senza\\s+lattosio',
    heatIrrelevant: true
  },
  fruktose: {
    terms: [
      'fruchtzucker', 'fruktose', 'fructose', 'fruttosio', 'isoglu[ck]ose', 'agave', 'honig', 'honey', L + 'miele?' + R, 'invertzucker',
      'invert\\s?sugar', 'apfel', 'äpfel', 'aepfel', L + 'apples?', 'birne', L + 'pears?' + R, 'mango(?!ld|stan)', 'trockenobst',
      'trockenfr(?:ü|u|ue)cht', 'getrocknete\\s+fr(?:ü|u|ue)chte', 'dried\\s+fruit', 'rosine', 'sultanine', 'korinthe', L + 'raisins?' + R,
      'dattel', 'feige', 'dicksaft', 'fruchts(?:ü|u)(?:ß|ss)e', 'fruchtsaftkonzentrat', 'fruit\\s+juice\\s+concentrate'
    ].concat(POLYOL_TERMS),
    exclude: ['apfel(?:wein)?essig', 'apple\\s+cider\\s+vinegar', 'apfelsine\\p{L}*', 'granat(?:a|ä)pf\\p{L}*', 'erd(?:a|ä)pf\\p{L}*', 'pineapple\\p{L}*', 'apfelpektin'].concat(POLYOL_EXCLUDE),
    heatIrrelevant: true
  },
  sorbit: {
    terms: POLYOL_TERMS.concat(['birne', L + 'pears?' + R, 'pflaume', 'zwetsch', L + 'prunes?' + R, 'trockenobst', 'trockenfr(?:ü|u|ue)cht', 'getrocknete\\s+fr(?:ü|u|ue)chte']),
    exclude: POLYOL_EXCLUDE.concat(['apfel(?:wein)?essig', 'apfelpektin', 'granat(?:a|ä)pf\\p{L}*', 'erd(?:a|ä)pf\\p{L}*', 'pineapple\\p{L}*', 'apfelsine\\p{L}*']),
    soft: [{ re: 'apfel|äpfel|aepfel|' + L + 'apples?|kirsch|' + L + 'cherr|aprikose|apricot|pfirsich|peach', level: 'info', reason: 'Kern-/Steinobst enthält natürliches Sorbit – mengenabhängig.' }],
    heatIrrelevant: true
  },
  histamin: {
    terms: [
      'rotwein', 'wei(?:ß|ss)wein', L + 'wein', 'balsam', 'essig', 'vinegar', L + 'aceto', L + 'vinaigre', 'sauerkraut', 'ferment', 'kimchi',
      L + 'miso' + R, 'tomate', 'tomato', 'pomodor', 'ketchup', 'passata', 'spinat', 'spinach', 'thunfisch', L + 'tuna' + R, L + 'thon' + R,
      'tonno', 'makrele', 'mackerel', 'sardelle', 'sardine', 'anchov', 'hering', 'herring', 'geräuchert', 'geraeuchert', 'räucher', 'raeucher',
      'smoked', 'salami', 'rohwurst', 'rohschinken', 'chorizo', 'parmaschinken', 'serrano', 'hefe-?extrakt', 'yeast\\s+extract',
      'extrait\\s+de\\s+levure', 'sojaso(?:ß|ss|s)e', 'sojasauce', 'soy\\s+sauce', 'shoyu', 'tamari', 'fischsauce', 'fish\\s+sauce',
      'schokolade', 'chocolate', 'kakao', 'cocoa', 'cacao', 'erdbeer', 'strawberr', 'zitrone', 'zitrus', 'citrus', L + 'orange', 'limette',
      'grapefruit', 'mandarine', L + 'lemon', L + 'bier' + R, L + 'sekt' + R, 'champagner',
      'parmesan', 'parmigiano', 'grana\\s+padano', 'pecorino', 'emmentaler', 'bergk(?:ä|ae)se', 'hartk(?:ä|ae)se', 'gouda', 'cheddar',
      'camembert', L + 'brie' + R, 'roquefort', 'gorgonzola', 'tilsiter', 'appenzeller', 'gruy[èe]re', 'raclette'
    ],
    exclude: [
      'zitronens(?:ä|ae)ure\\p{L}*', 'citric\\s+acid', 'acide\\s+citrique', 'acido\\s+citrico', 'citrat\\p{L}*', 'weins(?:ä|ae)ure\\p{L}*',
      'weinstein\\p{L}*', 'weintraube\\p{L}*', 'weinbeere\\p{L}*', 'essigs(?:ä|ae)ure\\p{L}*', 'acetic\\s+acid', 'kakaobutter', 'cocoa\\s+butter',
      'orangenfarb\\p{L}*', 'tomatenfarb\\p{L}*'
    ],
    soft: [
      { re: 'branntweinessig|spirit\\s+vinegar|essig\\s+aus\\s+branntwein', level: 'info', reason: 'Branntweinessig enthält meist deutlich weniger Histamin als Wein- oder Balsamessig.' },
      { re: L + 'k(?:ä|ae)se' + R + '|' + L + 'cheese' + R, level: 'info', reason: 'Käse: Der Histamingehalt steigt mit der Reifung – junge Sorten sind meist besser verträglich.' }
    ],
    heatIrrelevant: true
  },
  'gluten-sensitivitaet': {
    terms: GLUTEN_GRAIN_TERMS, exclude: GLUTEN_EXCLUDE,
    soft: [SOFT_GLUTEN_EXEMPT, SOFT_GF_OATS, { re: OAT_TERMS.join('|'), level: 'info', reason: 'Hafer enthält kaum Gluten, kann aber mit Weizen verunreinigt sein.' }],
    goodLabels: ['en:gluten-free', 'en:no-gluten', 'de:glutenfrei'],
    heatIrrelevant: true
  },
  zoeliakie: {
    terms: GLUTEN_GRAIN_TERMS, exclude: GLUTEN_EXCLUDE,
    soft: [SOFT_GLUTEN_EXEMPT, SOFT_GF_OATS, { re: OAT_TERMS.join('|'), level: 'warn', reason: 'Hafer ist bei Zöliakie nur als glutenfrei gekennzeichneter Hafer geeignet (normaler Hafer ist meist mit Weizen/Gerste verunreinigt).' }],
    goodLabels: ['en:gluten-free', 'en:no-gluten', 'de:glutenfrei'],
    heatStable: true, strict: true
  },
  glutamat: {
    terms: [ENUM('62[0-5]'), 'glutamat', 'glutamate', 'glutamins(?:ä|ae)ure', 'glutamic\\s+acid', L + 'msg' + R, 'hefe-?extrakt', 'yeast\\s+extract',
      'extrait\\s+de\\s+levure', 'estratto\\s+di\\s+lievito', 'gistextract'],
    soft: [{ re: 'geschmacksverst(?:ä|ae)rker|flavou?r\\s+enhancer|speisew(?:ü|ue)rze|' + L + 'w(?:ü|ue)rze' + R + '|hydrolys\\p{L}*|sojaso(?:ß|ss|s)e|sojasauce|soy\\s+sauce', level: 'info', reason: 'Geschmacksverstärker, Würze oder hydrolysiertes Eiweiß enthalten oft freies Glutamat.' }],
    heatIrrelevant: true
  },
  salicylate: {
    terms: ['salicyl', 'curry', 'zimt', 'cinnamon', 'paprikapulver', 'oregano', 'rosmarin', 'thymian', 'minze', 'honig', 'tomatenmark', 'rosine', 'kurkuma'],
    heatIrrelevant: true, hintOnly: true
  },
  fodmap: {
    terms: ['weizen', 'roggen', 'gerste', 'zwiebel', 'onion', 'knoblauch', 'garlic', 'inulin', 'oligofrukt', 'fruktose', 'fructose', 'honig', 'agave',
      'laktose', 'lactose', 'milch', 'bohne', 'linse', 'kichererbse', 'apfel', 'äpfel', 'birne', 'mango(?!ld)', 'cashew', 'pistazie'].concat(POLYOL_TERMS),
    exclude: MILK_EXCLUDE.concat(GLUTEN_EXCLUDE, POLYOL_EXCLUDE, ['kakaobohne\\p{L}*', 'kaffeebohne\\p{L}*', 'vanilleschote']),
    heatIrrelevant: true, hintOnly: true
  }
};
// Einzelne Schalenfrüchte: Hauptbegriffe + unspezifische Nuss-Begriffe als "vague"
for (const [id, terms] of Object.entries(NUTS)) {
  PATTERNS[id] = {
    terms, exclude: NUT_EXCLUDE.concat([COCONUT], id === 'walnuss' ? ['noce\\s+di\\s+cocco', 'noce\\s+moscata'] : []),
    vague: GENERIC_NUT_WORDS, vagueBlank: ALL_SPECIFIC_NUTS,
    heatStable: CATALOG.find((c) => c.id === id) && id !== 'haselnuss'
  };
}

/* ---------- Erkennung der Verarbeitung (roh/erhitzt) ---------- */
// Kategorien (Slug ohne Sprachpräfix). w = Gewicht (2 stark, 1 schwach), mild = schonend (Pasteurisierung)
const catRe = (words) => new RegExp('(?:^|-)(?:' + words + ')(?:$|-)');
const HEAT_CATEGORIES = [
  { re: catRe('biscuits?|cookies?|cakes?|breads?|brioches?|pastr(?:y|ies)|pies?|waffles?|crackers?|rusks?|gingerbreads?|muffins?|croissants?|viennoiseries?'), label: 'Backwaren', w: 2 },
  { re: catRe('jams?|marmalades?|jell(?:y|ies)|fruit-spreads?|konfitueren?'), label: 'Konfitüre', w: 2 },
  { re: catRe('compotes?|apple-?sauces?|fruit-purees?|purees?|mashed'), label: 'Kompott/Mus/Püree', w: 2 },
  { re: catRe('canned|tinned|sterili[sz]ed|jarred|canned-foods'), label: 'Konserve', w: 2 },
  { re: catRe('soups?'), label: 'Suppe', w: 2 },
  { re: catRe('cooked|baked|fried|roasted|toasted|grilled|precooked'), label: 'gegart/geröstet', w: 2 },
  { re: catRe('baby-foods?|babyfoods?'), label: 'Babynahrung (erhitzt)', w: 2 },
  { re: catRe('chips|crisps'), label: 'Chips', w: 2 },
  { re: catRe('from-concentrate|concentrated'), label: 'aus Konzentrat', w: 2 },
  { re: catRe('pasteuri[sz]ed|uht'), label: 'pasteurisiert/UHT', w: 2, mild: true },
  { re: catRe('juices?|nectars?'), label: 'Saft (meist pasteurisiert)', w: 2, mild: true },
  { re: catRe('pastas?|noodles?'), label: 'Teigwaren (gekocht verzehrt)', w: 2 },
  { re: catRe('ketchups?|tomato-sauces?|tomato-pastes?|passatas?'), label: 'Tomatenprodukt', w: 2 },
  { re: /hazelnuts?-spreads?|nut-butters?|peanut-butters?/, label: 'Nussaufstrich (geröstet)', w: 2 },
  { re: catRe('plant-based-milk-alternatives|plant-milks|milk-substitutes|non-dairy-milks|oat-based-drinks|soy-milks|almond-milks'), label: 'Pflanzendrink (UHT)', w: 2, mild: true },
  { re: catRe('chocolates?'), label: 'Schokolade', w: 1 }
];
const RAW_CATEGORIES_SPECIFIC = [
  { re: catRe('fresh-fruits?|fresh-vegetables?|fresh-herbs?|fresh-foods?'), label: 'frisches Obst/Gemüse', w: 2 },
  { re: /(?:^|-)raw(?:-|$)/, label: 'roh', w: 2 },
  { re: /^(?:green-|mixed-|leaf-|leafy-)?salads$/, label: 'Salat', w: 2 },
  { re: catRe('smoothies?'), label: 'Smoothie', w: 2 },
  { re: catRe('unpasteuri[sz]ed|cold-pressed'), label: 'unpasteurisiert/kaltgepresst', w: 3, override: true }
];
const RAW_CATEGORIES_GENERIC = [ // nur wenn keine Erhitzungs-Kategorie vorhanden
  { re: /^(?:nuts|tree-nuts|hazelnuts|almonds|walnuts|cashew-nuts|pistachios|peanuts|shelled-nuts|unshelled-nuts|nuts-and-seeds)$/, label: 'Nüsse (unbehandelt)', w: 2 },
  { re: catRe('dried-fruits?'), label: 'Trockenobst (getrocknet, nicht erhitzt im Sinne des Allergens)', w: 2 },
  { re: /^(?:fruits|vegetables)$/, label: 'Obst/Gemüse', w: 1 }
];
// Zutaten-/Namenstext
const RAW_TEXT = [
  { re: 'nicht\\s+erhitzt|unerhitzt|nicht\\s+pasteurisiert|unpasteurisiert|kalt\\s*gepresst|cold[-\\s]pressed|unpasteuri[sz]ed|not\\s+heated|non\\s+pasteuris[ée]|rohmilch|raw\\s+milk', label: 'ausdrücklich nicht erhitzt/kaltgepresst', w: 3, override: true },
  { re: L + 'roh(?:e|er|es|en)?' + R + '|rohkost|' + L + 'raw' + R + '|naturbelassen', label: '»roh«/»naturbelassen«', w: 2 },
  { re: L + 'frisch(?:e|er|es|en)?' + R + '|' + L + 'fresh' + R, label: '»frisch«', w: 1 },
  { re: 'getrocknet|' + L + 'dried' + R, label: '»getrocknet« (nicht erhitzt im Sinne des Allergens)', w: 1 }
];
const HEAT_TEXT = [
  { re: 'pasteuri[sz]\\p{L}*|ultrahoch\\s*erhitzt|' + L + 'uht' + R + '|' + L + 'h-milch', label: '»pasteurisiert/ultrahocherhitzt«', w: 2, mild: true },
  { re: 'gebacken|geröstet|geroestet|röst|roest|gekocht|gegart|frittiert|gebraten|sterilisiert|hitzebehandelt|eingekocht|' + L + 'erhitzt|' + L + 'baked|roasted|cooked|' + L + 'fried|toasted|sterili[sz]ed|' + L + 'grill', label: '»gebacken/geröstet/gekocht«', w: 2 },
  { re: 'kompott|konfit(?:ü|ue)re|marmelade|gelee|p(?:ü|u)ree|pur[ée]e|' + 'mus' + R + '|' + L + 'compote|' + L + 'jam' + R, label: '»Mus/Püree/Konfitüre«', w: 2 },
  { re: 'konzentrat|concentrate', label: '»aus Konzentrat«', w: 2 },
  { re: 'kuchen|geb(?:ä|ae)ck|keks|biskuit|zwieback|waffel|' + L + 'br(?:o|ö)t(?:chen)?' + R + '|kn(?:ä|ae)ckebrot|cracker|' + L + 'chips' + R + '|suppe|konserve|' + L + 'cakes?' + R + '|' + L + 'biscuits?' + R + '|' + L + 'cookies?' + R + '|' + L + 'bread' + R, label: 'Backware/Fertiggericht', w: 2 }
];
const INGREDIENT_PROCESSING = {
  heat: /roasted|cooked|baked|fried|toasted|pasteuri|smoked|grilled|concentrated|caramelized|caramelised|sterili|puree|blanched/,
  raw: /(?:^|:)raw$|fresh/,
  dried: /dried|dehydrated/
};

/* ---------- Nährwerte ---------- */
// UK-FSA-Ampel (Front-of-pack, 2016): [niedrig bis einschließlich, hoch ab über] je 100 g bzw. 100 ml
const FSA_THRESHOLDS = {
  food: { fat: [3, 17.5], 'saturated-fat': [1.5, 5], sugars: [5, 22.5], salt: [0.3, 1.5] },
  drink: { fat: [1.5, 8.75], 'saturated-fat': [0.75, 2.5], sugars: [2.5, 11.25], salt: [0.3, 0.75] }
};
const LEVEL_KEYS = [
  { key: 'fat', label: 'Fett' },
  { key: 'saturated-fat', label: 'gesättigte Fettsäuren' },
  { key: 'sugars', label: 'Zucker' },
  { key: 'salt', label: 'Salz' }
];
const WHO_FREE_SUGAR_MAX_G = 50; // <10 % der Energie bei 2000 kcal; idealerweise <5 % (~25 g)
const SALT_MAX_G = 5;            // WHO 5 g/Tag, DGE max. 6 g/Tag
const SATFAT_MAX_G = 22;         // <10 % der Energie bei 2000 kcal

const CALCIUM_RE = /calciumcarbonat|calcium\s+carbonate|carbonate\s+de\s+calcium|carbonato\s+di\s+calcio|tri-?calcium-?phosphat|tricalcium\s+phosphate|calciumphosphat|calcium\s+phosphate|calciumcitrat|calcium\s+citrate|lithotham|kalkalge|meeresalge\s*\(?lithotham|algae?\s+calcareous|calcareous\s+(?:sea)?weed|(?<!\p{L})e\s?170(?!\d)|(?<!\p{L})e\s?341(?!\d)|calcium\s*\)?\s*$/u;
const B12_RE = /vitamin\s*b\s?-?12|(?<!\p{L})b12(?!\d)|cyanocobalamin|methylcobalamin|cobalamin/u;
const VITD_RE = /vitamin\s*d\s?2?|cholecalciferol|ergocalciferol/u;
const IODINE_RE = /jodsalz|jodiert|iodi[sz]ed|kaliumjodat|kaliumiodat|kaliumjodid|kaliumiodid|potassium\s+iod|(?<!\p{L})jod(?!\p{L})|iodine/u;
const ENRICHED_NAME_RE = /angereichert|fortified|mit\s+vitamin\s*b\s?-?12|\+\s*b12/u;
const PLANT_ALT_CAT_RE = /plant-based-milk|plant-milks|milk-substitutes|dairy-substitutes|non-dairy|plant-based-beverages|oat-based-drinks|oat-drinks|soy-milks|soya-milks|almond-milks|rice-milks|plant-based-yogh?urts|meat-analogues|meat-substitutes|vegan-cheeses|plant-based-cheeses|cheese-substitutes|cream-substitutes/;
const PLANT_DRINK_CAT_RE = /plant-based-milk|plant-milks|milk-substitutes|non-dairy-milks|plant-based-beverages|oat-based-drinks|oat-drinks|soy-milks|soya-milks|almond-milks|rice-milks/;
const PLANT_DRINK_NAME_RE = /(?:hafer|soja|mandel|reis|kokos|erbsen|dinkel|cashew|haselnuss|lupinen|hanf)[-\s]?(?:drink|milch)|(?:oat|soy|soya|almond|rice|pea)[-\s]?(?:drink|milk)|pflanzendrink|barista/;

const DISCLAIMER = 'Allgemeine Hinweise, keine medizinische oder individuelle Ernährungsberatung.';

/* =====================================================================
 * 2. LOGIK
 * ===================================================================== */

const CATALOG_BY_ID = Object.fromEntries(CATALOG.map((c) => [c.id, c]));
const TYPE_LABEL = { allergie: 'Allergie', unvertraeglichkeit: 'Unverträglichkeit' };

/* ---------- Hilfsfunktionen ---------- */
function toRe(list) {
  if (!list || (Array.isArray(list) && !list.length)) return null;
  return new RegExp(Array.isArray(list) ? list.join('|') : list, 'giu');
}
const COMPILED = {};
for (const [id, p] of Object.entries(PATTERNS)) {
  COMPILED[id] = {
    terms: toRe(p.terms), exclude: toRe(p.exclude), vague: toRe(p.vague), vagueBlank: toRe(p.vagueBlank),
    soft: (p.soft || []).map((s) => ({ re: toRe(s.re), level: s.level || 'info', reason: s.reason })),
    goodText: p.goodText ? new RegExp(p.goodText, 'iu') : null,
    goodLabels: p.goodLabels || [],
    pfAllergen: !!p.pfAllergen, heatStable: p.heatStable, heatIrrelevant: !!p.heatIrrelevant, strict: !!p.strict, hintOnly: !!p.hintOnly
  };
}
const PF_MARKER_RE = new RegExp(PF_MARKER, 'iu');
const CAT_HEAT = HEAT_TEXT.map((x) => ({ ...x, re: toRe(x.re) }));
const CAT_RAW = RAW_TEXT.map((x) => ({ ...x, re: toRe(x.re) }));

function arr(v) { return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; }
function str(v) { return typeof v === 'string' ? v : ''; }
function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}
function fmt(n) {
  const r = Math.round(n * 10) / 10;
  return String(r).replace('.', ',');
}
function blank(text, re) {
  if (!re) return text;
  re.lastIndex = 0;
  return text.replace(re, (m) => ' '.repeat(m.length));
}
function slug(tag) { return str(tag).toLowerCase().replace(/^[a-z]{2,3}:/, ''); }

// Negation: "glutenfrei", "ohne Gluten", "frei von Milch", "gluten-free"
function isNegated(text, start, end) {
  const after = text.slice(end, end + 8);
  if (/^[-\s]?(?:frei(?!land)|free)/u.test(after)) return true;
  const before = text.slice(Math.max(0, start - 24), start);
  return /(?:ohne|frei\s+von|free\s+from|sans|senza|kein(?:e|en)?|without|zonder|no)\s+(?:zugesetzte[mnrs]?\s+|added\s+)?$/u.test(before);
}
function findFirst(text, re) {
  if (!re) return null;
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text))) {
    if (!m[0]) { re.lastIndex++; continue; }
    if (!isNegated(text, m.index, m.index + m[0].length)) return { start: m.index, end: m.index + m[0].length };
  }
  return null;
}
// ganzes Wort um den Treffer herum (Kompositum), in Originalschreibung
function wordAt(orig, start, end) {
  let s = start, e = end;
  while (s > 0 && /\p{L}/u.test(orig[s - 1])) s--;
  while (e < orig.length && /\p{L}/u.test(orig[e])) e++;
  return orig.slice(s, e).trim();
}

/* ---------- Zutatentext aufbereiten ---------- */
function flattenIngredients(list, out, depth) {
  if (!Array.isArray(list) || depth > 6) return out;
  for (const ing of list) {
    if (!ing || typeof ing !== 'object') continue;
    out.push(ing);
    if (Array.isArray(ing.ingredients)) flattenIngredients(ing.ingredients, out, depth + 1);
  }
  return out;
}
function ingredientsText(product) {
  const p = product || {};
  const texts = [];
  for (const k of ['ingredients_text_de', 'ingredients_text', 'ingredients_text_en']) {
    const t = str(p[k]).trim();
    if (t && !texts.includes(t)) texts.push(t);
  }
  if (texts.length) return texts.join(' | ');
  const flat = flattenIngredients(p.ingredients, [], 0);
  return flat.map((i) => str(i.text) || slug(i.id).replace(/-/g, ' ')).filter(Boolean).join(', ');
}

const TRACE_RE = /(?:kann|können|koennen)\s+(?:auch\s+)?spuren[^.;|]*|spuren\s+(?:von|an)[^.;|]*|enthält\s+möglicherweise[^.;|]*|may\s+(?:also\s+)?contain[^.;|]*|traces?\s+of[^.;|]*|peut\s+contenir[^.;|]*|può\s+contenere[^.;|]*|kan\s+sporen[^.;|]*|(?:hergestellt|produziert)\s+in\s+einem\s+betrieb[^.;|]*|in\s+einem\s+betrieb,?\s+(?:der|in\s+dem)[^.;|]*/giu;

function prepareText(raw) {
  const orig0 = str(raw).replace(/[_*]/g, ' ').replace(/­/g, '');
  let lower = orig0.toLowerCase();
  const orig = lower.length === orig0.length ? orig0 : lower;
  const traceParts = [];
  lower = lower.replace(TRACE_RE, (m) => { traceParts.push(m); return ' '.repeat(m.length); });
  return { orig, lower, traceText: traceParts.join(' ; ') };
}

/* ---------- Text gegen ein Muster prüfen ---------- */
function scan(lower, orig, P) {
  let t = blank(lower, P.exclude);
  const soft = [];
  for (const s of P.soft) {
    const hit = findFirst(t, s.re);
    if (hit) soft.push({ level: s.level, reason: s.reason, matched: wordAt(orig, hit.start, hit.end) || orig.slice(hit.start, hit.end) });
    t = blank(t, s.re);
  }
  let main = null;
  const h = findFirst(t, P.terms);
  if (h) main = wordAt(orig, h.start, h.end) || orig.slice(h.start, h.end);
  let vague = null, other = null;
  if (!main && P.vague) {
    const o = P.vagueBlank ? findFirst(t, P.vagueBlank) : null;
    if (o) other = wordAt(orig, o.start, o.end);
    const tv = blank(t, P.vagueBlank);
    const v = findFirst(tv, P.vague);
    if (v) vague = wordAt(orig, v.start, v.end);
  }
  return { main, soft, vague, other };
}
function scanTags(tags, P) {
  const res = { main: null, vague: null };
  for (const tag of tags) {
    const words = slug(tag).replace(/-/g, ' ');
    const r = scan(words, words, P);
    if (r.main && !res.main) res.main = tag;
    else if (r.vague && !res.vague) res.vague = tag;
  }
  return res;
}

/* ---------- detectProcessing ---------- */
function detectProcessing(product) {
  const p = product && typeof product === 'object' ? product : {};
  const cats = arr(p.categories_tags).map(slug);
  const signals = []; // {side:'heat'|'raw', w, label, mild, override}

  // Kategorien
  const heatCats = [];
  for (const c of cats) for (const h of HEAT_CATEGORIES) if (h.re.test(c) && !heatCats.includes(h)) heatCats.push(h);
  heatCats.forEach((h) => signals.push({ side: 'heat', w: h.w, label: 'Kategorie ' + h.label, mild: !!h.mild }));
  const rawSeen = new Set();
  for (const c of cats) {
    for (const r of RAW_CATEGORIES_SPECIFIC) if (r.re.test(c) && !rawSeen.has(r)) { rawSeen.add(r); signals.push({ side: 'raw', w: r.w, label: 'Kategorie ' + r.label, override: !!r.override }); }
    if (!heatCats.some((h) => h.w >= 2)) {
      for (const r of RAW_CATEGORIES_GENERIC) if (r.re.test(c) && !rawSeen.has(r)) { rawSeen.add(r); signals.push({ side: 'raw', w: r.w, label: 'Kategorie ' + r.label }); }
    }
  }

  // Text: Produktname + Zutaten
  const nameText = [p.product_name_de, p.product_name, p.generic_name_de, p.generic_name].map(str).filter(Boolean).join(' | ');
  let text = (nameText + ' | ' + ingredientsText(p)).toLowerCase();
  for (const r of CAT_RAW) {
    if (findFirst(text, r.re)) signals.push({ side: 'raw', w: r.w, label: r.label, override: !!r.override });
    text = blank(text, r.re); // "nicht erhitzt" darf nicht als "erhitzt" zählen
  }
  for (const h of CAT_HEAT) if (findFirst(text, h.re)) signals.push({ side: 'heat', w: h.w, label: h.label, mild: !!h.mild });

  // Verarbeitung einzelner Zutaten (OFF: ingredients[].processing)
  const flat = flattenIngredients(p.ingredients, [], 0);
  let ingHeat = false, ingRaw = false, ingDried = false;
  for (const i of flat) {
    const proc = str(i.processing).toLowerCase();
    if (!proc) continue;
    if (INGREDIENT_PROCESSING.heat.test(proc)) ingHeat = true;
    if (INGREDIENT_PROCESSING.raw.test(proc)) ingRaw = true;
    if (INGREDIENT_PROCESSING.dried.test(proc)) ingDried = true;
  }
  if (ingHeat) signals.push({ side: 'heat', w: 2, label: 'Zutaten als geröstet/gekocht markiert' });
  if (ingRaw) signals.push({ side: 'raw', w: 2, label: 'Zutaten als roh/frisch markiert' });
  if (ingDried) signals.push({ side: 'raw', w: 1, label: 'Zutaten als getrocknet markiert' });

  // NOVA als schwaches Signal
  const nova = num(p.nova_group);
  if (nova === 4) signals.push({ side: 'heat', w: 1, label: 'NOVA 4 (stark verarbeitet)' });
  if (nova === 1) signals.push({ side: 'raw', w: 1, label: 'NOVA 1 (unverarbeitet)' });

  // Ausdrückliche "nicht erhitzt"-Angabe schlägt schonende Standard-Annahmen (z. B. "Saft = pasteurisiert")
  const override = signals.some((s) => s.override);
  const used = override ? signals.filter((s) => !(s.side === 'heat' && s.mild)) : signals;
  const heat = used.filter((s) => s.side === 'heat');
  const raw = used.filter((s) => s.side === 'raw');
  const hw = heat.reduce((a, s) => a + s.w, 0);
  const rw = raw.reduce((a, s) => a + s.w, 0);
  const strongHeat = heat.some((s) => s.w >= 2);
  const strongRaw = raw.some((s) => s.w >= 2);
  const lbl = (list) => [...new Set(list.map((s) => s.label))].slice(0, 3).join(', ');
  const mildOnly = heat.length > 0 && heat.filter((s) => s.w >= 2).every((s) => s.mild);
  const mildNote = ' Pasteurisierung ist schonend – hitzelabile Allergene werden dabei evtl. nicht vollständig zerstört.';

  let state, reason;
  if (override && !heat.some((s) => s.w >= 2)) {
    state = 'roh'; reason = 'Vermutlich nicht erhitzt: ' + lbl(raw) + '.';
  } else if (strongHeat && strongRaw) {
    state = 'gemischt'; reason = 'Teils erhitzte, teils rohe Bestandteile: ' + lbl(heat) + ' / ' + lbl(raw) + '.';
  } else if (strongHeat || (hw >= 2 && rw === 0)) {
    state = 'erhitzt'; reason = 'Vermutlich erhitzt/verarbeitet: ' + lbl(heat) + '.' + (mildOnly ? mildNote : '');
  } else if (strongRaw || (rw >= 2 && hw === 0)) {
    state = 'roh'; reason = 'Vermutlich roh/unerhitzt: ' + lbl(raw) + '.';
  } else {
    state = 'unklar';
    reason = signals.length
      ? 'Nur schwache Hinweise (' + lbl(signals) + ') – ob das Produkt erhitzt wurde, ist unklar.'
      : 'Aus den Daten lässt sich nicht ablesen, ob das Produkt erhitzt wurde.';
  }
  return { state, reason, mild: state === 'erhitzt' && mildOnly };
}

/* ---------- Bewertung eines Profileintrags ---------- */
function upgradeForSevere(level, severity) {
  return severity === 'schwer' && (level === 'info' || level === 'good') ? 'warn' : level;
}

function evaluateEntry(entry, ctx) {
  const cat = CATALOG_BY_ID[entry.id];
  const P = COMPILED[entry.id];
  if (!cat || !P) return [];
  const type = entry.type === 'unvertraeglichkeit' || entry.type === 'allergie' ? entry.type : cat.defaultType;
  const severity = ['leicht', 'mittel', 'schwer'].includes(entry.severity) ? entry.severity : 'mittel';
  const reactsTo = ['roh', 'roh-und-gekocht', 'unbekannt'].includes(entry.reactsTo) ? entry.reactsTo : 'unbekannt';
  const allergyLogic = P.strict || type === 'allergie';
  const base = { entryId: cat.id, name: cat.name, type };
  const findings = [];
  const push = (level, reason, source, matched) => findings.push({ ...base, level, reason, source, matched: matched || '' });

  const text = scan(ctx.lower, ctx.orig, P);
  const tags = scanTags(ctx.allergenTags, P);
  const traceText = ctx.traceText ? scan(ctx.traceText, ctx.traceText, P) : { main: null };
  const traceTags = scanTags(ctx.traceTags, P);

  // "frei von"-Kennzeichnung
  const goodLabel = P.goodLabels.find((l) => ctx.labelTags.includes(l)) ||
    (P.goodText && P.goodText.test(ctx.fullLower) ? 'Zutatenangabe' : null);
  if (goodLabel) {
    push('good', 'Laut Kennzeichnung ' + (entry.id === 'laktose' ? 'laktosefrei' : 'glutenfrei') + '.', 'label', goodLabel);
  }

  const mainMatched = text.main || tags.main;
  const mainSource = text.main ? 'zutaten' : 'allergen';

  if (mainMatched) {
    if (goodLabel) {
      push('info', 'Enthält ' + mainMatched + ', ist aber laut Kennzeichnung ' + (entry.id === 'laktose' ? 'laktosefrei' : 'glutenfrei') + ' (Grenzwerte eingehalten).', mainSource, mainMatched);
    } else {
      const r = hitLevel(cat, P, { type, severity, reactsTo, allergyLogic }, ctx.processing, mainMatched);
      // Präzisionsfermentation: strukturgleiches Protein → bei Allergie immer meiden,
      // unabhängig von Erhitzung oder Vegan-Kennzeichnung.
      if (P.pfAllergen && allergyLogic && PF_MARKER_RE.test(ctx.fullLower)) {
        r.level = 'bad';
        r.reason = 'Enthält ' + mainMatched + ' – tierfrei per Präzisionsfermentation hergestellt, aber strukturgleich mit dem tierischen Protein: ' +
          'das Allergen bleibt erhalten, auch wenn das Produkt als vegan beworben wird. Bei ' + cat.name + ' meiden.';
      }
      push(r.level, r.reason, mainSource, mainMatched);
    }
  } else if (text.soft.length) {
    for (const s of text.soft.slice(0, 2)) {
      let level = goodLabel && s.level !== 'good' ? 'info' : s.level;
      if (allergyLogic) level = upgradeForSevere(level, severity);
      if (P.hintOnly) level = severity === 'schwer' ? 'warn' : 'info';
      push(level, s.reason, 'zutaten', s.matched);
    }
  } else if (text.vague || tags.vague) {
    if (!text.vague && text.other) {
      push('info', 'Allergenangabe nennt Schalenfrüchte; laut Zutatenliste sind es andere Sorten (' + text.other + '), keine ' + cat.name + '.', 'allergen', tags.vague);
    } else {
      const level = allergyLogic ? (severity === 'schwer' ? 'bad' : 'warn') : 'info';
      push(level, 'Enthält nicht näher bezeichnete Schalenfrüchte (' + (text.vague || tags.vague) + ') – ob ' + cat.name + ' dabei ist, ist unklar.', text.vague ? 'zutaten' : 'allergen', text.vague || tags.vague);
    }
  }

  // Spuren (nur wenn nicht ohnehin enthalten)
  const traceMatched = traceText.main || traceTags.main;
  if (traceMatched && !mainMatched && !P.hintOnly) {
    let level, reason;
    if (P.strict) {
      level = goodLabel ? 'info' : 'bad';
      reason = goodLabel
        ? 'Spurenhinweis vorhanden, Produkt ist aber als glutenfrei gekennzeichnet (< 20 mg/kg).'
        : 'Kann Spuren von Gluten enthalten – bei Zöliakie können schon Spuren schaden.';
    } else if (type === 'allergie') {
      level = severity === 'schwer' ? 'bad' : 'warn';
      reason = 'Kann Spuren von ' + cat.name + ' enthalten' + (severity === 'schwer' ? ' – bei schwerer Allergie meiden.' : '.');
    } else {
      level = 'info';
      reason = 'Kann Spuren enthalten – bei Unverträglichkeiten meist unproblematisch.';
    }
    push(level, reason, 'spuren', traceText.main || traceTags.main);
  }
  return findings;
}

function hitLevel(cat, P, u, processing, matched) {
  const sev = u.severity === 'schwer' ? ' Bei schwerer Reaktion nur nach ärztlicher Abklärung.' : '';
  if (P.hintOnly) {
    return { level: u.severity === 'schwer' ? 'warn' : 'info', reason: 'Enthält ' + matched + ' – kann bei ' + cat.name + ' relevant sein (mengenabhängig, nur Hinweis).' };
  }
  if (u.allergyLogic) {
    if (u.reactsTo === 'roh') {
      if (P.heatStable === true) {
        return { level: 'bad', reason: 'Enthält ' + matched + '. Du reagierst laut Profil nur auf die rohe Form, aber ' + cat.name + ' ist hitzestabil: ' + cat.heatInfo };
      }
      if (P.heatStable === 'teilweise') {
        return { level: 'bad', reason: 'Enthält ' + matched + '. Du reagierst laut Profil nur auf die rohe Form, aber ' + cat.name + ' ist teilweise hitzestabil: ' + cat.heatInfo };
      }
      if (processing.state === 'erhitzt') {
        return {
          level: 'warn',
          reason: 'Enthält ' + matched + '. Produkt ist vermutlich erhitzt; du reagierst laut Profil nur auf die rohe Form – oft verträglich, aber nicht garantiert. ' +
            cat.heatInfo + (processing.mild ? ' Pasteurisierung ist schonend – hitzelabile Allergene werden evtl. nicht vollständig zerstört.' : '') + sev
        };
      }
      const why = processing.state === 'roh' ? 'das Produkt ist vermutlich roh/unerhitzt'
        : processing.state === 'gemischt' ? 'das Produkt enthält vermutlich auch unerhitzte Bestandteile'
          : 'ob das Produkt erhitzt wurde, ist unklar';
      return { level: 'bad', reason: 'Enthält ' + matched + ' (' + cat.name + '); ' + why + '.' };
    }
    return {
      level: 'bad',
      reason: 'Enthält ' + matched + ' – ' + cat.name + ' (' + (P.strict ? 'Zöliakie' : 'Allergie') + ').' +
        (u.reactsTo === 'unbekannt' && !P.strict ? ' Ob du nur auf die rohe Form reagierst, ist im Profil nicht angegeben.' : '')
    };
  }
  // Unverträglichkeit: dosisabhängig
  if (!P.heatIrrelevant && u.reactsTo === 'roh' && processing.state === 'erhitzt') {
    return { level: u.severity === 'schwer' ? 'warn' : 'info', reason: 'Enthält ' + matched + ', Produkt ist aber vermutlich erhitzt – du reagierst laut Profil nur auf die rohe Form. ' + cat.heatInfo };
  }
  return {
    level: u.severity === 'schwer' ? 'bad' : 'warn',
    reason: 'Enthält ' + matched + ' – relevant bei ' + cat.name + '. Unverträglichkeiten sind mengenabhängig; kleine Mengen werden oft vertragen.'
  };
}

/* ---------- checkProduct / checkIngredientsText ---------- */
function summarize(status, findings, ctx) {
  const names = (lvl) => [...new Set(findings.filter((f) => f.level === lvl).map((f) => f.name + (f.source === 'spuren' ? ' (Spuren)' : '')))];
  if (status === 'meiden') return 'Meiden – relevant für dein Profil: ' + names('bad').join(', ') + '.';
  if (status === 'vorsicht') return 'Vorsicht bei: ' + names('warn').join(', ') + '. Details beachten.';
  if (status === 'unbekannt') return ctx.noIngredients
    ? 'Keine Zutatenliste vorhanden – nur Allergenangaben geprüft; bitte Verpackung prüfen.'
    : 'Keine Zutatendaten vorhanden – bitte Verpackung prüfen.';
  return 'Keine Konflikte mit deinem Profil gefunden. Angaben ohne Gewähr – im Zweifel Verpackung prüfen.';
}

function checkProduct(product, profile) {
  const p = product && typeof product === 'object' ? product : {};
  const processing = detectProcessing(p);
  const entries = profile && Array.isArray(profile.entries) ? profile.entries.filter((e) => e && CATALOG_BY_ID[e.id]) : [];
  if (!entries.length) {
    return { status: 'unbekannt', summary: 'Kein Allergie-/Unverträglichkeitsprofil angelegt.', processing, findings: [] };
  }
  const rawText = ingredientsText(p);
  const allergenTags = arr(p.allergens_tags);
  const traceTags = arr(p.traces_tags);
  if (!rawText.trim() && !allergenTags.length && !traceTags.length) {
    return { status: 'unbekannt', summary: 'Keine Zutatendaten vorhanden – bitte Verpackung prüfen.', processing, findings: [] };
  }
  const prep = prepareText(rawText);
  const ctx = {
    orig: prep.orig, lower: prep.lower, traceText: prep.traceText, fullLower: rawText.toLowerCase(),
    allergenTags, traceTags, labelTags: arr(p.labels_tags).map((l) => l.toLowerCase()), processing
  };
  const findings = [];
  const seen = new Set();
  for (const e of entries) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    findings.push(...evaluateEntry(e, ctx));
  }
  const order = { bad: 0, warn: 1, info: 2, good: 3 };
  findings.sort((a, b) => order[a.level] - order[b.level]);

  let status = findings.some((f) => f.level === 'bad') ? 'meiden' : findings.some((f) => f.level === 'warn') ? 'vorsicht' : 'ok';
  const noIngredients = !rawText.trim();
  if (status === 'ok' && noIngredients) status = 'unbekannt';
  return { status, summary: summarize(status, findings, { noIngredients }), processing, findings };
}

function checkIngredientsText(text, profile) {
  return checkProduct({ ingredients_text: str(text) }, profile);
}

/* ---------- nutritionAdvice ---------- */
// Marker hochverarbeiteter Lebensmittel nach der NOVA-Definition (Monteiro et al.): Proteinisolate/-hydrolysate,
// modifizierte Stärke, Sirupe, Maltodextrin, Aromen, Emulgatoren, Verdickungs-, Süß-, Farbstoffe, Geschmacksverstärker, gehärtete Fette.
const NOVA4_MARKER_RE = /(?<!\p{L})(?:[\p{L}-]*protein(?:isolat|hydrolysat)\p{L}*|[\p{L}-]*(?:isolate|hydroly[sz]ed protein)|modifizierte stärke|modified starch|glu(?:k|c)ose(?:-fru(?:k|c)tose)?-?sirup|glucose syrup|invertzuckersirup|maltodextrin|(?:natürliche[sn]? )?aroma(?:en)?|flavou?rings?|emulgator(?:en)?|emulsifiers?|verdickungsmittel|thickeners?|süßungsmittel|sweeteners?|farbstoffe?|colou?rs?|geschmacksverstärker|flavou?r enhancers?|gehärtet\p{L}*|hydrogenated)(?!\p{L})/iu;

function isBeverage(cats) {
  // "plant-based-foods-and-beverages" ist eine Sammelkategorie für alle pflanzlichen Lebensmittel – kein Getränk.
  return cats.some((c) => !/foods-and-beverages|beverages-and-beverages-preparations/.test(c) &&
    /^(?:beverages|drinks)$|(?:^|-)beverages$|(?:^|-)drinks$|plant-milks|-milks$/.test(c));
}

function nutritionAdvice(product) {
  const p = product && typeof product === 'object' ? product : {};
  const n = p.nutriments && typeof p.nutriments === 'object' ? p.nutriments : {};
  const nl = p.nutrient_levels && typeof p.nutrient_levels === 'object' ? p.nutrient_levels : {};
  const cats = arr(p.categories_tags).map(slug);
  const drink = isBeverage(cats);
  const unitText = drink ? '100 ml' : '100 g';
  const th = drink ? FSA_THRESHOLDS.drink : FSA_THRESHOLDS.food;

  const gradeRaw = str(p.nutriscore_grade || p.nutrition_grades).toLowerCase();
  const nutriscore = /^[a-e]$/.test(gradeRaw) ? gradeRaw : null;
  const novaN = num(p.nova_group);
  let nova = novaN >= 1 && novaN <= 4 ? Math.round(novaN) : null;
  // Fehlt die NOVA-Gruppe, aus typischen Ultra-Verarbeitungs-Markern der Zutatenliste schätzen (nur Gruppe 4 sicher erkennbar).
  let novaEstimated = false, novaMarker = null;
  if (nova === null) {
    const m = NOVA4_MARKER_RE.exec(ingredientsText(p));
    if (m) { nova = 4; novaEstimated = true; novaMarker = m[0].trim(); }
  }

  const LV = { low: 'niedrig', moderate: 'mittel', high: 'hoch' };
  const levels = LEVEL_KEYS.map(({ key, label }) => {
    const per100 = num(n[key + '_100g']);
    let level = LV[nl[key]] || null;
    if (!level && per100 !== null) level = per100 <= th[key][0] ? 'niedrig' : per100 > th[key][1] ? 'hoch' : 'mittel';
    return { key, label, per100, unit: 'g', level };
  });
  const lv = (k) => levels.find((x) => x.key === k);

  let kcal = num(n['energy-kcal_100g']);
  if (kcal === null && num(n.energy_100g) !== null && (!n.energy_unit || /kj/i.test(n.energy_unit))) kcal = Math.round(num(n.energy_100g) / 4.184);
  const protein = num(n.proteins_100g);
  const fiber = num(n.fiber_100g);
  const highlights = [
    { key: 'energy-kcal', label: 'Energie', per100: kcal, unit: 'kcal' },
    { key: 'proteins', label: 'Eiweiß', per100: protein, unit: 'g' },
    { key: 'fiber', label: 'Ballaststoffe', per100: fiber, unit: 'g' }
  ];

  const tips = []; // {level, text, prio}
  const add = (level, text, prio) => tips.push({ level, text, prio });
  const hasData = levels.some((x) => x.per100 !== null) || kcal !== null || protein !== null || fiber !== null;
  if (!hasData) add('info', 'Keine Nährwertdaten vorhanden.', 100);

  // Zucker
  const sug = lv('sugars');
  if (sug.level === 'hoch' && sug.per100 !== null) {
    const s = sug.per100;
    const cmp = s > WHO_FREE_SUGAR_MAX_G
      ? 'mehr als die WHO als Tagesobergrenze für freien Zucker nennt (ca. 50 g; idealerweise unter 25 g)'
      : 'etwa ' + Math.round((s / WHO_FREE_SUGAR_MAX_G) * 100) + ' % der Menge, die die WHO als Tagesobergrenze für freien Zucker nennt (ca. 50 g; idealerweise unter 25 g)';
    add('warn', unitText + ' enthalten ' + fmt(s) + ' g Zucker – ' + cmp + '.' + (drink ? ' Zucker aus Getränken summiert sich schnell.' : ''), 90);
  } else if (sug.level === 'hoch') {
    add('warn', 'Hoher Zuckergehalt.', 90);
  }
  // Salz
  const salt = lv('salt');
  if (salt.level === 'hoch') {
    add('warn', salt.per100 !== null
      ? unitText + ' enthalten ' + fmt(salt.per100) + ' g Salz – etwa ' + Math.round((salt.per100 / SALT_MAX_G) * 100) + ' % der von der WHO empfohlenen Tageshöchstmenge von 5 g (DGE: max. 6 g).'
      : 'Hoher Salzgehalt.', 85);
  }
  // Gesättigte Fettsäuren
  const sat = lv('saturated-fat');
  if (sat.level === 'hoch') {
    add('warn', sat.per100 !== null
      ? 'Hoher Anteil gesättigter Fettsäuren: ' + fmt(sat.per100) + ' g je ' + unitText + '. Die WHO empfiehlt, weniger als 10 % der Energie daraus zu decken (bei 2000 kcal ca. ' + SATFAT_MAX_G + ' g pro Tag).'
      : 'Hoher Anteil gesättigter Fettsäuren.', 80);
  }
  // Nutri-Score
  if (nutriscore === 'd' || nutriscore === 'e') add('warn', 'Nutri-Score ' + nutriscore.toUpperCase() + ': ungünstiges Nährwertprofil im Vergleich zu ähnlichen Produkten.', 70);
  if (nutriscore === 'a' || nutriscore === 'b') add('good', 'Nutri-Score ' + nutriscore.toUpperCase() + ': günstiges Nährwertprofil im Vergleich zu ähnlichen Produkten.', 50);

  // Vegan-relevante Anreicherung
  const ingText = ingredientsText(p).toLowerCase();
  const name = [p.product_name_de, p.product_name, p.generic_name].map(str).join(' ').toLowerCase();
  const plantAlt = cats.some((c) => PLANT_ALT_CAT_RE.test(c)) || PLANT_DRINK_NAME_RE.test(name);
  const plantDrink = cats.some((c) => PLANT_DRINK_CAT_RE.test(c)) || PLANT_DRINK_NAME_RE.test(name);
  const calcium = CALCIUM_RE.test(ingText) || (num(n.calcium_100g) !== null && num(n.calcium_100g) >= 0.06);
  // B12 nur dann als "angereichert" werten, wenn Zutaten oder Name eine Anreicherung zeigen.
  // Ein Nährwert > 0 allein ist bei Fleisch, Milch, Ei, Fisch (BLS-Einträge!) natürliches B12.
  // Ausnahme: Pflanzliche Alternativen enthalten von Natur aus praktisch kein B12 → Wert > 0 = zugesetzt.
  const b12Value = num(n['vitamin-b12_100g']);
  const b12InData = b12Value !== null && b12Value > 0;
  const b12 = B12_RE.test(ingText) || ENRICHED_NAME_RE.test(name) || (plantAlt && b12InData);
  const b12Natural = !b12 && b12InData;
  const vitD = VITD_RE.test(ingText);
  const iodine = IODINE_RE.test(ingText);
  if (plantAlt || calcium || b12) {
    if (calcium && plantAlt) add('good', 'Mit Calcium angereichert (z. B. Calciumcarbonat oder Kalkalge) – sinnvoll bei einem Milchersatz.', 65);
    if (b12) add('good', 'Mit Vitamin B12 angereichert – ein wichtiger Nährstoff bei veganer Ernährung.', 64);
    if (vitD && plantAlt) add('info', 'Mit Vitamin D angereichert.', 30);
    if (plantDrink && !calcium && !b12) add('info', 'Nicht angereichert – Calcium und Vitamin B12 sollten anderweitig gedeckt werden.', 60);
    else if (plantDrink && calcium && !b12) add('info', 'Kein Vitamin B12 zugesetzt – B12 anderweitig decken.', 35);
  }
  if (b12Natural) add('info', 'Enthält Vitamin B12' + (plantAlt ? '.' : ' (natürlicher Gehalt, nicht zugesetzt – typisch für tierische Lebensmittel).'), 32);
  if (iodine) add('info', 'Enthält Jod (z. B. Jodsalz) – Jod ist bei veganer Ernährung oft knapp.', 33);

  // Ballaststoffe & Protein (EU-Claim-Schwellen)
  if (fiber !== null && fiber >= 6) add('good', 'Reich an Ballaststoffen (' + fmt(fiber) + ' g je ' + unitText + ').', 55);
  else if (fiber !== null && fiber >= 3) add('good', 'Ballaststoffquelle (' + fmt(fiber) + ' g je ' + unitText + ').', 45);
  if (protein !== null && kcal) {
    const pct = (protein * 4 / kcal) * 100;
    if (pct >= 20) add('good', 'Reich an Protein (' + Math.round(pct) + ' % der Energie aus Eiweiß).', 54);
    else if (pct >= 12) add('good', 'Proteinquelle (' + Math.round(pct) + ' % der Energie aus Eiweiß).', 44);
  }
  // Verarbeitung & Fett
  if (nova === 4) add('info', novaEstimated
    ? 'Vermutlich stark verarbeitet (NOVA 4, geschätzt) – enthält „' + novaMarker + '“, eine typisch industrielle Zutat.'
    : 'Stark verarbeitetes Lebensmittel (NOVA 4) – enthält typischerweise industriell hergestellte Zutaten oder Zusatzstoffe.', 40);
  if (nova === 1) add('good', 'Unverarbeitet bzw. minimal verarbeitet (NOVA 1).', 42);
  const fat = lv('fat');
  if (fat.level === 'hoch' && fat.per100 !== null) add('info', 'Hoher Fettgehalt (' + fmt(fat.per100) + ' g je ' + unitText + ') – entsprechend energiereich.', 38);
  if (hasData && levels.every((x) => x.level === 'niedrig')) add('good', 'Fett, gesättigte Fettsäuren, Zucker und Salz sind alle niedrig.', 52);

  tips.sort((a, b) => b.prio - a.prio);
  return {
    nutriscore, nova, novaEstimated, per: unitText, drink, levels, highlights,
    tips: tips.slice(0, 6).map(({ level, text }) => ({ level, text })),
    disclaimer: DISCLAIMER
  };
}

return { CATALOG, checkProduct, checkIngredientsText, detectProcessing, nutritionAdvice };
})();

/* ---------- Export ---------- */
const HealthEngine = { CATALOG, checkProduct, checkIngredientsText, detectProcessing, nutritionAdvice, VERSION: '1.0' }; if (typeof module !== 'undefined') module.exports = HealthEngine; else window.HealthEngine = HealthEngine;
