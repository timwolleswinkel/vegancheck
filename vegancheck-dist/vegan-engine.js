/*
 * vegan-engine.js – Analyse-Engine für VeganCheck (Version 1.0)
 *
 * Reines Browser-JS, kein Build-Schritt, keine Imports, keine Netzwerkzugriffe.
 * Eingabe: product-Objekt der Open-Food-/Open-Beauty-Facts-API v2.
 * Ausgabe: { verdict, confidence, summary, findings[], traces[] }
 *   findings[i].origin (optional): { veganPossible, methods[], typical, note, declared }
 * Zusätzlich: describeOrigin(name) -> origin-Objekt oder null (UI-Tooltips)
 *
 * Aufbau:
 *   1. Regex-Bausteine
 *   2. Wissensbasis (ENTRIES): tierische / mehrdeutige / unbedenkliche Zutaten
 *   2b. Herkunftswissen (ORIGIN) + Erkennung ausdrücklicher Herkunftsangaben (DECL)
 *   3. Zusatz-Tabellen (Allergene, Spuren, Spuren-Satzmuster, Kontexte)
 *   4. Matching-Logik
 *   5. Urteilslogik + öffentliche API
 */
const { analyzeProduct, analyzeIngredientsText, describeOrigin } = (function () {
  'use strict';

  /* ======================================================================
   * 1. Regex-Bausteine (Unicode-sichere Wortgrenzen; \b kennt keine Umlaute)
   * ==================================================================== */
  const LB = '(?<![\\p{L}\\p{N}])';   // linke Wortgrenze
  const RB = '(?![\\p{L}])';          // rechte Wortgrenze
  /** ganzes Wort (Alternativen erlaubt) */
  const W = (s) => LB + '(?:' + s + ')' + RB;
  /** Wortanfang, beliebiges Ende (z. B. "eier" -> "Eiernudeln") */
  const S = (s) => LB + '(?:' + s + ')';
  /** Teilwort irgendwo (deutsche Komposita: "Vollmilchpulver") */
  const P = (s) => '(?:' + s + ')';

  /* ======================================================================
   * 2. Wissensbasis
   *  level: 'bad' (eindeutig tierisch) | 'warn' | 'info'
   *  sev:   für warn: 'high' (-> unklar) | 'low' (-> vermutlich vegan)
   *  group: Kategorie (für Allergen-/Spuren-Abgleich)
   *  re:    Regex-Quellen (werden mit 'giu' kompiliert)
   *  codes: E-Nummern (erzeugen automatisch Muster + Abgleich mit additives_tags)
   *  xw:    Ausschluss, getestet gegen das ganze gefundene Wort
   *  xb/xa: Ausschluss, getestet gegen Text direkt vor / nach dem Wort
   *  plant: 'milk' | 'butter' -> pflanzliche Präfixe heben den Treffer auf
   *  noNeg: "-frei" / "ohne" heben NICHT auf (z. B. laktosefrei = trotzdem Milch)
   *  Herkunft (vegan herstellbar?) steht separat in ORIGIN (Abschnitt 2b).
   * ==================================================================== */
  const ENTRIES = [
    /* ---------------------------- Milch ------------------------------ */
    { id: 'milch', name: 'Milch', group: 'Milch', level: 'bad', plant: 'milk',
      reason: 'Milch bzw. Milchbestandteil – tierischen Ursprungs',
      re: [P('milch'), W('(?:butter|skim(?:med)?|whole|full[\\s-]cream|condensed|evaporated|goat\'?s?|sheep\'?s?)?\\s*milks?|dairy|milk\\s+(?:powder|solids|fat|protein|chocolate|sugar)'),
           W('lait|laits|lactis|lac'), S('melk'), W('latte|leche|mleko')],
      xw: /milchs(ä|ae|a)ur|milchsauer|milchner|milchdistel|melkzuur|lactis\s*acid/u,
      xa: /^\s+(?:de|d'|di|du)\s*(?:coco|amande|soja|riz|avoine|cocco|mandorl|soia|riso|avena|almendra|avena|arroz)/u },
    { id: 'sahne', name: 'Sahne / Rahm', group: 'Milch', level: 'bad', plant: 'milk',
      reason: 'Milchprodukt (Milchfett)',
      re: [P('sahne|schlagrahm|sauerrahm|crème\\s*fraîche|creme\\s*fraiche|schmand'), S('rahm'),
           W('cream|creams|sour\\s+cream|crème|panna|nata')],
      xw: /^rahmen|kokos|soja|hafer|pflanz/u, xa: /^\s+of\s+tartar/u },
    { id: 'butter', name: 'Butter', group: 'Milch', level: 'bad', plant: 'butter',
      reason: 'Milchfett aus Kuhmilch',
      re: [P('butter'), W('beurre|burro|mantequilla|ghee'), S('boter')],
      xw: /butternut|butterbohne|butterpilz|butterbirne|butterkohl|butterrübe|kakaoboter|cacaoboter/u,
      xa: /^\s*(?:beans?|bohnen|squash|lettuce|de\s+(?:cacao|karit|cacahu)|di\s+(?:cacao|karit|arachid))/u },
    { id: 'kaese', name: 'Käse', group: 'Milch', level: 'bad', plant: 'milk',
      reason: 'aus Milch hergestellt (meist mit tierischem Lab)',
      re: [P('käse|kaese'), W('cheese|cheeses|fromage|fromages|kaas|formaggio|queso|parmesan|parmigiano|grana\\s+padano|mozzarella|gouda|emment(?:aler|al)|edamer|cheddar|ricotta|mascarpone|pecorino|feta|gorgonzola|camembert|brie|paneer|halloumi')],
      xw: /cashew|nuss|vegan|pflanz/u },
    { id: 'joghurt', name: 'Joghurt', group: 'Milch', level: 'bad', plant: 'milk',
      reason: 'fermentiertes Milchprodukt',
      re: [P('joghurt|jogurt|yoghurt|yogurt|yaourt|yoghourt')] },
    { id: 'quark', name: 'Quark / Sauermilchprodukt', group: 'Milch', level: 'bad', plant: 'milk',
      reason: 'Milchprodukt',
      re: [P('quark|topfen|skyr|kefir|dickmilch|schmand|hüttenkäse'), W('kwark|fromage\\s+blanc')],
      xw: /wasserkefir|water\s*kefir|tibicos/u, xb: /water[\s-]*$/u },
    { id: 'molke', name: 'Molke', group: 'Milch', level: 'bad',
      reason: 'Nebenprodukt der Käseherstellung (Milch)',
      re: [P('molke|molken|lactos[ée]rum|lactoserum|lactalbumin|laktalbumin|lactoglobulin|laktoglobulin'), W('whey|wei|petit-lait|siero\\s+di\\s+latte|suero')] },
    { id: 'laktose', name: 'Laktose (Milchzucker)', group: 'Milch', level: 'bad', noNeg: true,
      reason: 'Milchzucker – aus Milch gewonnen',
      re: [P('laktose|lactose|milchzucker|lattosio|lactosa')] },
    { id: 'kasein', name: 'Kasein / Caseinat', group: 'Milch', level: 'bad',
      reason: 'Milcheiweiß',
      re: [P('kasein|casein|caséine|caseinat|kaseinat|caseína')] },
    { id: 'lactit', name: 'Lactit (E966)', group: 'Milch', level: 'bad', codes: ['e966'],
      reason: 'Zuckeraustauschstoff aus Milchzucker',
      re: [W('lactit|lactitol|laktit')] },

    /* ----------------------------- Ei -------------------------------- */
    { id: 'ei', name: 'Ei', group: 'Ei', level: 'bad',
      reason: 'Hühnerei bzw. Eibestandteil – tierischen Ursprungs',
      re: [W('ei|eier|eiern'), S('eier|eiweiß|eiweiss|eigelb|eidotter|eiklar|eipulver|eiprodukt|eilecithin|ei-lecithin'),
           P('hühnerei|huehnerei|wachtelei|enteneier|vollei|trockenei|flüssigei|fluessigei|frischei|gefrierei|bodenhaltungsei|freilandei|eigelb|eidotter|eiklar'),
           W('eggs?|egg\\s+(?:white|yolk|powder|albumen|solids)s?|albumen|ovum|œufs?|oeufs?|eieren|eigeel|eidooier|uova|uovo|tuorl[oi]|albume|huevos?')],
      xw: /ersatz|eierfrucht|eierschwamm|eierlikör?aroma|eierschwammerl|eggplant|eggless/u },
    { id: 'albumin', name: 'Albumin', group: 'Ei', level: 'bad',
      reason: 'Eiweiß aus Ei, Milch oder Blut',
      re: [W('albumin|albumine|ovalbumin|ovomucoid|egg\\s+(?:white\\s+)?protein')] },
    { id: 'lysozym', name: 'Lysozym (E1105)', group: 'Ei', level: 'bad', codes: ['e1105'],
      reason: 'Enzym aus Hühnereiweiß',
      re: [W('lysozym|lysozyme')] },

    /* --------------------------- Fleisch ----------------------------- */
    { id: 'fleisch', name: 'Fleisch', group: 'Fleisch', level: 'bad',
      reason: 'Fleisch von Tieren',
      re: [P('fleisch'), W('meat|meats|viande|vlees|carne|carni')],
      xw: /fruchtfleisch|tomate|kokos|ersatz|fleischlos|pilz|jackfrucht|soja|seitan|melonen|kürbis|mango/u,
      xa: /^\s*(?:substitute|alternative|analog|analogue|replacement|free|less)/u },
    { id: 'rind', name: 'Rind / Kalb', group: 'Fleisch', level: 'bad',
      reason: 'Fleisch bzw. Bestandteil vom Rind',
      re: [S('rind'), P('rinder|rindfleisch|kalb|kälber|kaelber'), W('beef|veal|bœuf|boeuf|rundvlees|manzo|vitello|ternera|bovine?')],
      xw: /^rinde(?:n\p{L}*)?$|zimtrinde|kalbsfell/u },
    { id: 'schwein', name: 'Schwein', group: 'Fleisch', level: 'bad',
      reason: 'Fleisch bzw. Bestandteil vom Schwein',
      re: [P('schwein'), W('pork|porc|porcine|varkens?\\p{L}*|maiale|suino|cerdo')],
      xw: /meerschwein/u },
    { id: 'gefluegel', name: 'Geflügel', group: 'Fleisch', level: 'bad',
      reason: 'Fleisch bzw. Bestandteil von Geflügel',
      re: [P('hühner|huehner|hähnchen|haehnchen|hühnchen|geflügel|gefluegel|truthahn|huhn'), S('pute|puter'),
           W('chickens?|turkey|poultry|poulet|volaille|dinde|kip|pollo|tacchino|pavo')],
      xw: /hühnerei|huehnerei|hühnergeschmack\b|hühnerauge/u },
    { id: 'lamm', name: 'Lamm / Schaf / Ziege', group: 'Fleisch', level: 'bad',
      reason: 'Fleisch von Lamm, Schaf oder Ziege',
      re: [S('lamm|hammel|schaf|zicklein'), W('lamb|mutton|agneau|mouton|agnello|cordero')],
      xw: /salat|milch|käse|kaese|joghurt|quark|wolle|garbe|schafgarbe/u },
    { id: 'wild', name: 'Wild / Ente / Gans', group: 'Fleisch', level: 'bad',
      reason: 'Fleisch von Wild oder Geflügel',
      re: [W('ente|enten|reh|rehfleisch|hase|hasen'), S('gans|gänse|gaense'), P('entenbrust|entenfleisch|entenfett|entenleber|entenschmalz|hirsch|kaninchen|wildschwein|wildfleisch|strauß(?:en)?fleisch|pferdefleisch|ziegenfleisch'),
           W('duck|goose|venison|rabbit|canard|oie|eend|anatra|horse\\s?meat|game\\s+meat')],
      xw: /hirschhorn/u },
    { id: 'wurst', name: 'Wurst / Speck / Schinken', group: 'Fleisch', level: 'bad',
      reason: 'Fleischerzeugnis',
      re: [P('wurst|würstchen|wuerstchen|speck|schinken|salami|mortadella|bacon|pancetta|prosciutto|chorizo|cervelat|lyoner|kassler|kasseler|leberkäse|jambon|guanciale|bresaola|lardons?|corned\\s+beef'),
           W('hams?|sausages?|bologna|pepperoni\\s+sausage|jamón|jamon|saucisse|worst')],
      xw: /speckstein/u },
    { id: 'innereien', name: 'Innereien / Blut / Knochen', group: 'Fleisch', level: 'bad',
      reason: 'Schlachtnebenprodukt',
      re: [P('leber|innereien|kutteln|knochen|kalbsbries'), S('blut'),
           W('liver|blood|bones?|bone\\s+(?:meal|char|broth|marrow)|offal|tripe|foie')],
      xw: /blutorange|blutwurz|blutampfer|leberblümchen|leberblume/u },
    { id: 'tierfett', name: 'Tierisches Fett / Eiweiß', group: 'Fleisch', level: 'bad',
      reason: 'ausdrücklich tierischen Ursprungs',
      re: [P('tierisch\\p{L}*\\s+(?:fett|fette|öl|öle|oel|eiweiß|eiweiss|protein|ursprung\\p{L}*|bestandteil\\p{L}*|herkunft)|(?:fett|fette|eiweiß|protein)\\s+tierischen\\s+ursprungs|tierfett|tiermehl'),
           W('animal\\s+(?:fats?|proteins?|origin|derived|by-?products?|oils?)|graisse\\s+animale')] },
    { id: 'talg', name: 'Talg', group: 'Fleisch', level: 'bad',
      reason: 'ausgelassenes Rinder-/Hammelfett',
      re: [P('talg|tallow'), W('suet|suif|sego|dripping|sodium\\s+tallowate')] },
    { id: 'schmalz', name: 'Schmalz', group: 'Fleisch', level: 'bad',
      reason: 'ausgelassenes Schweine- oder Gänsefett',
      re: [P('schmalz'), W('lard|saindoux|reuzel|strutto|manteca\\s+de\\s+cerdo')],
      xw: /pflanzen|kokos|vegan|apfel/u },
    { id: 'gelatine', name: 'Gelatine', group: 'Gelatine', level: 'bad', codes: ['e441'],
      reason: 'tierisches Kollagen aus Knochen/Haut (meist Schwein oder Rind)',
      re: [P('gelatine|gelatin|gélatine|gelatina|gelatinehydrolysat')] },
    { id: 'kollagen', name: 'Kollagen', group: 'Gelatine', level: 'bad',
      reason: 'Bindegewebseiweiß aus Haut, Knochen oder Fischschuppen',
      re: [P('kollagen|collagen|colágeno')] },
    { id: 'elastin', name: 'Elastin', group: 'Tier', level: 'bad',
      reason: 'Bindegewebseiweiß aus Rinder-Nackenbändern',
      re: [S('elastin')] },
    { id: 'keratin', name: 'Keratin', group: 'Tier', level: 'bad',
      reason: 'Horneiweiß aus Federn, Hufen, Haaren oder Wolle',
      re: [S('keratin')] },
    { id: 'lab', name: 'Lab', group: 'Tier', level: 'bad',
      reason: 'Enzym aus dem Kälbermagen (zur Käseherstellung)',
      re: [W('lab|labferment|tierisches\\s+lab'), P('kälberlab|kaelberlab|kalbslab'), W('rennet|présure|presure|caglio|stremsel|cuajo')],
      xw: /labaustausch/u },
    { id: 'pepsin', name: 'Pepsin', group: 'Tier', level: 'bad',
      reason: 'Verdauungsenzym aus Schweine- oder Rindermagen',
      re: [W('pepsin|pepsine')] },
    { id: 'knochenphosphat', name: 'Speiseknochenphosphat (E542)', group: 'Fleisch', level: 'bad', codes: ['e542'],
      reason: 'aus Tierknochen gewonnen',
      re: [P('knochenphosphat|speiseknochen'), W('bone\\s+phosphate')] },
    { id: 'cholsaeure', name: 'Cholsäure (E1000)', group: 'Tier', level: 'bad', codes: ['e1000'],
      reason: 'Gallensäure, aus Rindergalle gewonnen',
      re: [W('chols(?:ä|ae)ure|cholic\\s+acid|ox\\s+bile|rindergalle')] },
    { id: 'plazenta', name: 'Plazenta', group: 'Tier', level: 'bad',
      reason: 'tierisches Gewebe (Kosmetik)',
      re: [S('plazenta|placenta')] },
    { id: 'tieroel', name: 'Tieröl (Nerz/Emu)', group: 'Tier', level: 'bad',
      reason: 'Fett von Nerzen, Emus o. Ä.',
      re: [W('mink\\s+oil|emu\\s+oil|turtle\\s+oil|nerzöl|nerzoel|emuöl|murmeltierfett|murmeltieröl')] },

    { id: 'zellkultur', name: 'Zellkultur-Fleisch', group: 'Fleisch', level: 'bad',
      reason: 'aus tierischen Zellen im Bioreaktor gezüchtet – nicht vegan',
      re: [P('zellkultur|laborfleisch|in-?vitro-?fleisch'), P('kultiviert\\p{L}*\\s+(?:fleisch|hähnchen|huhn|rind|lachs|fisch)'),
           W('(?:cultivated|cultured|cell-?cultured|cell-?based|lab-?grown)\\s+(?:meat|chicken|beef|pork|fish|salmon|seafood|fat)')],
      xw: /pflanz|plant|apfel|trauben|stammzell|hefe|bakterien/u },

    /* ----------------------- Fisch & Meerestiere --------------------- */
    { id: 'fisch', name: 'Fisch', group: 'Fisch', level: 'bad',
      reason: 'Fisch bzw. Fischbestandteil',
      re: [P('fisch|sardelle|sardine|anchovis|thunfisch|lachs|hering|makrele|kabeljau|dorsch|seelachs|forelle|karpfen|scholle|zander|viktoriabarsch|pangasius|tilapia|seehecht|sprotte|surimi|kaviar|lebertran|katsuobushi|bonito'),
           S('barsch'), W('aal|aale|rogen|tran|hecht|fischsauce'),
           W('fish|fishes|anchov(?:y|ies)|tuna|salmon|cod|haddock|pollock|pollack|hake|herring|mackerel|sardines?|trout|carp|caviar|roe|fish\\s+(?:oil|sauce|gelatine?|stock)|cod\\s+liver\\s+oil|poisson|anchois|thon|saumon|cabillaud|morue|vis|ansjovis|tonijn|zalm|haring|kabeljauw|pesce|acciughe|alici|tonno|salmone|merluzzo|pescado|atún')],
      xw: /auberginenkaviar|linsenkaviar|algenkaviar|tintenfisch/u },
    { id: 'krebstiere', name: 'Krebstiere', group: 'Krebstiere', level: 'bad',
      reason: 'Garnelen, Krebse o. Ä. – tierisch',
      re: [P('garnele|krabbe|hummer|languste|langustine|scampi|krebs|krill|shrimp|crevette'),
           W('prawns?|shrimps?|crabs?|lobsters?|crayfish|crustaceans?|shellfish|homard|crabe|garnalen|garnaal|kreeft|krab|gamber[io]|aragosta|granchio|gambas?')],
      xa: /^\s+apples?/u },
    { id: 'weichtiere', name: 'Weichtiere (Muscheln, Tintenfisch …)', group: 'Weichtiere', level: 'bad',
      reason: 'Muscheln, Tintenfisch, Schnecken – tierisch',
      re: [P('muschel|auster|tintenfisch|kalmar|calamar|oktopus|krake|schnecke|abalone|schneckenschleim'),
           W('mussels?|oysters?|clams?|scallops?|squids?|octopus|calamari|snails?|escargots?|moules?|huîtres?|huitres?|calmar|seiche|mosselen|oesters|inktvis|cozze|vongole|polpo|seppia|cuttlefish|molluscs?|mollusks?|snail\\s+secretion\\s+filtrate')],
      xw: /nudel|pasta|förmig|zimt|nuss|mohn|pudding|hefe|blätterteig|plunder|pilz|seitling/u,
      xa: /^\s+(?:mushrooms?|pilze?)/u },
    { id: 'hausenblase', name: 'Hausenblase (Fischblase)', group: 'Fisch', level: 'bad',
      reason: 'aus Fischblasen; Klärmittel für Wein/Bier',
      re: [P('hausenblase|fischblase'), W('isinglass|ichthyocolle')] },
    { id: 'chitosan', name: 'Chitosan', group: 'Krebstiere', level: 'bad',
      reason: 'meist aus Panzern von Krebstieren (selten aus Pilzen)',
      re: [W('chitosan|chitin')] },
    { id: 'guanin', name: 'Guanin (CI 75170)', group: 'Fisch', level: 'bad',
      reason: 'Perlglanzpigment aus Fischschuppen',
      re: [W('guanin|guanine|ci\\s?75170|pearl\\s+essence|fischsilber')] },
    { id: 'worcester', name: 'Worcestersauce', group: 'Fisch', level: 'warn', sev: 'high',
      reason: 'enthält meist Sardellen',
      re: [P('worcester')] },
    { id: 'dashi', name: 'Dashi', group: 'Fisch', level: 'warn', sev: 'high',
      reason: 'japanische Brühe, meist mit Bonito-Fischflocken',
      re: [W('dashi')] },

    /* ----------------------- Bienen & Insekten ----------------------- */
    { id: 'honig', name: 'Honig', group: 'Honig', level: 'bad',
      reason: 'von Bienen produziert',
      re: [P('honig'), W('honey|miel|honing|miele|mel|mel\\s+extract')],
      xw: /melone|honigtau/u },
    { id: 'bienenwachs', name: 'Bienenwachs (E901)', group: 'Honig', level: 'bad', codes: ['e901'],
      reason: 'Wachs aus Bienenwaben',
      re: [P('bienenwachs'), W('beeswax|cera\\s+alba|cera\\s+flava|cire\\s+d.abeilles?|bijenwas|cera\\s+d.api')] },
    { id: 'propolis', name: 'Propolis / Gelée Royale', group: 'Honig', level: 'bad',
      reason: 'Bienenprodukt',
      re: [P('propolis|gelée\\s*royale|gelee\\s*royale|weiselfuttersaft|bienenbrot'), W('royal\\s+jelly')] },
    { id: 'pollen', name: 'Bienenpollen', group: 'Honig', level: 'warn', sev: 'low',
      reason: 'von Bienen gesammelt – für viele Veganer nicht akzeptabel',
      re: [W('pollen|blütenpollen|bienenpollen|bee\\s+pollen')] },
    { id: 'karmin', name: 'Echtes Karmin (E120)', group: 'Insekten', level: 'bad', codes: ['e120'],
      reason: 'aus Schildläusen gewonnener roter Farbstoff',
      re: [P('karmin|carmin|cochenille|cochineal|koschenill'), W('ci\\s?75470|natural\\s+red\\s+4')] },
    { id: 'schellack', name: 'Schellack (E904)', group: 'Insekten', level: 'bad', codes: ['e904'],
      reason: 'Ausscheidung der Lackschildlaus (Überzugsmittel)',
      re: [P('schellack|shellac|schellak'), W('gomme\\s+laque|lacca')] },
    { id: 'insekten', name: 'Insekten', group: 'Insekten', level: 'bad',
      reason: 'Insekten bzw. Insektenmehl',
      re: [P('insektenmehl|insektenprotein|mehlwurm|buffalowurm|grillenmehl|heuschrecke'), W('insects?|crickets?|mealworms?|cricket\\s+flour')] },
    { id: 'seide', name: 'Seide', group: 'Insekten', level: 'bad',
      reason: 'von Seidenraupen gewonnen',
      re: [W('seide|silk|sericin|serica|hydrolyzed\\s+silk'), P('seidenprotein|seidenpulver|seidenextrakt')] },

    /* ------------------------ Kosmetik (INCI) ------------------------ */
    { id: 'lanolin', name: 'Lanolin / Wollwachs (E913)', group: 'Tier', level: 'bad', codes: ['e913'],
      reason: 'Wollfett von Schafen',
      re: [P('lanolin|wollwachs|wollfett'), W('adeps\\s+lanae|wool\\s+(?:wax|fat|grease)')] },
    { id: 'ambra', name: 'Ambra / Zibet / Castoreum', group: 'Tier', level: 'bad',
      reason: 'Duftstoff aus Drüsensekreten von Pottwal, Zibetkatze oder Biber',
      re: [W('ambra|ambergris|ambrein|zibet|zibeth|civet|castoreum|bibergeil')] },
    { id: 'moschus', name: 'Moschus', group: 'Tier', level: 'warn', sev: 'low',
      reason: 'natürlich aus dem Moschushirsch, heute meist synthetisch',
      re: [W('moschus|musk|muscus')] },
    { id: 'squalen', name: 'Squalen', group: 'Fisch', level: 'warn', sev: 'high',
      reason: 'häufig aus Haifischleber, teils aus Oliven/Amaranth',
      re: [W('squalen|squalene')] },
    { id: 'cholesterin', name: 'Cholesterin', group: 'Tier', level: 'warn', sev: 'high',
      reason: 'meist aus Wollfett gewonnen',
      re: [W('cholesterin|cholesterol')] },
    { id: 'squalan', name: 'Squalan', group: null, level: 'info',
      reason: 'heute meist aus Oliven oder Zuckerrohr',
      re: [W('squalan|squalane')] },
    { id: 'hyaluron', name: 'Hyaluronsäure', group: null, level: 'info',
      reason: 'heute meist mikrobiell hergestellt (früher Hahnenkämme)',
      re: [P('hyaluron')] },
    { id: 'allantoin', name: 'Allantoin', group: null, level: 'info',
      reason: 'in der Regel synthetisch',
      re: [W('allantoin')] },
    { id: 'panthenol', name: 'Panthenol', group: null, level: 'info',
      reason: 'in der Regel synthetisch',
      re: [W('panthenol|d-panthenol|dexpanthenol|provitamin\\s+b5')] },

    /* --------------------- Mehrdeutige Zusatzstoffe ------------------ */
    { id: 'e471', name: 'Mono- und Diglyceride (E471)', group: null, level: 'warn', sev: 'low', codes: ['e471'],
      reason: 'aus Pflanzen- oder Tierfetten möglich, meist pflanzlich',
      re: [P('mono-?\\s*(?:und|and|&|-)?\\s*di-?\\s*glycerid\\p{L}*|monoglycerid|diglycerid|mono-\\s*and\\s+diglycerides|mono-\\s*et\\s+diglycérides')] },
    { id: 'e472', name: 'Ester von Mono-/Diglyceriden (E472a–f)', group: null, level: 'warn', sev: 'low',
      codes: ['e472a', 'e472b', 'e472c', 'e472d', 'e472e', 'e472f'],
      reason: 'Fettsäuren pflanzlich oder tierisch möglich',
      re: [P('essigsäureester|milchsäureester|citronensäureester|weinsäureester|diacetylweinsäureester|datem')] },
    { id: 'stearate', name: 'Salze der Speisefettsäuren / Stearate (E470, E572)', group: null, level: 'warn', sev: 'low',
      codes: ['e470a', 'e470b', 'e572'],
      reason: 'Fettsäuren pflanzlich oder tierisch möglich',
      re: [P('magnesiumstearat|calciumstearat|natriumstearat|kaliumstearat'), W('salze\\s+der\\s+speisefettsäuren|magnesium\\s+stearate|calcium\\s+stearate|sodium\\s+stearate|fatty\\s+acid\\s+salts')] },
    { id: 'stearinsaeure', name: 'Stearinsäure (E570)', group: null, level: 'warn', sev: 'low', codes: ['e570'],
      reason: 'aus Pflanzen- oder Tierfetten (Talg) möglich',
      re: [W('stearinsäure|stearinsaeure|stearic\\s+acid|acide\\s+stéarique')] },
    { id: 'zuckerester', name: 'Zuckerester / Polyglycerinester (E473–E478)', group: null, level: 'warn', sev: 'low',
      codes: ['e473', 'e474', 'e475', 'e477', 'e478'],
      reason: 'Fettsäuren pflanzlich oder tierisch möglich',
      re: [P('zuckerester|saccharoseester|zuckerglycerid|polyglycerinester|propylenglycolester|sucrose\\s+esters')] },
    { id: 'lactylate', name: 'Stearoyl-2-lactylat (E481/E482)', group: null, level: 'warn', sev: 'low',
      codes: ['e481', 'e482'],
      reason: 'Stearinsäure kann tierisch sein',
      re: [P('stearoyl')] },
    { id: 'sorbitan', name: 'Sorbitanester (E491–E495)', group: null, level: 'warn', sev: 'low',
      codes: ['e491', 'e492', 'e493', 'e494', 'e495'],
      reason: 'Fettsäuren pflanzlich oder tierisch möglich',
      re: [P('sorbitan')] },
    { id: 'polysorbat', name: 'Polysorbate (E430–E436)', group: null, level: 'warn', sev: 'low',
      codes: ['e430', 'e431', 'e432', 'e433', 'e434', 'e435', 'e436'],
      reason: 'Fettsäuren pflanzlich oder tierisch möglich',
      re: [P('polysorbat|polysorbate|polyoxyethylen')] },
    { id: 'inosinat', name: 'Inosinat (E630–E633)', group: null, level: 'warn', sev: 'high',
      codes: ['e630', 'e631', 'e632', 'e633'],
      reason: 'Geschmacksverstärker, kann aus Fleisch oder Fisch stammen',
      re: [P('inosinat|inosinate|inosinsäure|inosinic')] },
    { id: 'guanylat', name: 'Guanylat (E626–E629)', group: null, level: 'warn', sev: 'low',
      codes: ['e626', 'e627', 'e628', 'e629'],
      reason: 'Geschmacksverstärker, meist aus Hefe, selten aus Fisch',
      re: [P('guanylat|guanylate|guanylsäure|guanylic')] },
    { id: 'ribonucleotide', name: 'Ribonukleotide (E634/E635)', group: null, level: 'warn', sev: 'high',
      codes: ['e634', 'e635'],
      reason: 'Mischung aus Inosinat und Guanylat, kann tierisch sein',
      re: [P('ribonucleotid|ribonukleotid')] },
    { id: 'cystein', name: 'L-Cystein (E920/E921)', group: null, level: 'warn', sev: 'high',
      codes: ['e920', 'e921'],
      reason: 'oft aus Federn oder Schweineborsten, teils mikrobiell',
      re: [P('cystein|cystin')] },
    { id: 'vitd3', name: 'Vitamin D3', group: null, level: 'warn', sev: 'high',
      reason: 'meist aus Lanolin (Schafwolle), vegan nur aus Flechten',
      re: [P('vitamin\\s*d\\s*-?\\s*3|cholecalciferol|colecalciferol|cholécalciférol')] },
    { id: 'omega3', name: 'Omega-3-Fettsäuren', group: null, level: 'warn', sev: 'high',
      reason: 'häufig aus Fischöl, vegan aus Algen- oder Leinöl',
      re: [P('omega[\\s-]*3'), W('dha|epa|docosahexaen\\p{L}*|eicosapentaen\\p{L}*')] },
    { id: 'aroma', name: 'Aroma', group: null, level: 'warn', sev: 'low',
      reason: 'kann in seltenen Fällen tierischen Ursprungs sein',
      re: [W('aroma|aromen|aromastoffe?|natürliche[sn]?\\s+aroma\\p{L}*|natural\\s+flavou?rs?|natural\\s+flavou?rings?|flavou?rings?|flavou?rs?|arôme|arômes|arome|aromi')] },
    { id: 'emulgator', name: 'Emulgator (unbezeichnet)', group: null, level: 'warn', sev: 'low',
      reason: 'Herkunft nicht angegeben – pflanzlich oder tierisch möglich',
      re: [W('emulgator|emulgatoren|emulsifiers?|émulsifiants?')],
      xa: /^\s*[:(]?\s*(?:\p{L}|e\s?\d)/u /* Emulgator ist benannt -> Name wird selbst geprüft */ },
    { id: 'wein', name: 'Wein / Bier', group: null, level: 'warn', sev: 'low',
      reason: 'kann mit Gelatine, Hausenblase oder Eiweiß geklärt sein',
      re: [W('wein|weißwein|weisswein|rotwein|wine|white\\s+wine|red\\s+wine|vin|wijn|vino|portwein|sherry|marsala|weinbrand|sekt|champagner|bier|beer|madeira'),
           P('rotwein|weißwein|weisswein|dessertwein|portwein')],
      xw: /essig|vinegar|aroma|säure|saeure|stein/u },

    /* ----------------- Unbedenklich / nur Hinweis (info) ------------- */
    { id: 'milchsaeure', name: 'Milchsäure (E270)', group: null, level: 'info', codes: ['e270'],
      reason: 'trotz des Namens kein Milchprodukt – pflanzlich fermentiert',
      re: [W('milchsäure|milchsaeure|lactic\\s+acid|acide\\s+lactique|melkzuur|acido\\s+lattico|ácido\\s+láctico')] },
    { id: 'milchsaeurebakterien', name: 'Milchsäurebakterien', group: null, level: 'info',
      reason: 'meist auf pflanzlichen Nährböden gezüchtet',
      re: [P('milchsäurebakterien|milchsäurekulturen|milchsaeurebakterien|milchsaeurekulturen|lactobacill\\p{L}*|bifidobakterien'), W('lactic\\s+(?:acid\\s+)?(?:bacteria|cultures?)')] },
    { id: 'lactat', name: 'Lactate (E325–E327, E585)', group: null, level: 'info', codes: ['e325', 'e326', 'e327', 'e585'],
      reason: 'Salze der Milchsäure, meist vegan',
      re: [P('lactat|laktat|lactate')] },
    { id: 'lecithin', name: 'Lecithin (E322)', group: null, level: 'info', codes: ['e322'],
      reason: 'meist aus Soja oder Sonnenblume (Ei-Lecithin wäre tierisch)',
      re: [P('lecithin|lezithin|lécithine')] },
    { id: 'glycerin', name: 'Glycerin (E422)', group: null, level: 'info', codes: ['e422'],
      reason: 'meist pflanzlich, kann aber aus Tierfett stammen',
      re: [W('glycerin|glycerine|glycerol|glyzerin')] },
    { id: 'zucker', name: 'Zucker', group: null, level: 'info',
      reason: 'Rohrzucker kann (v. a. in den USA) mit Knochenkohle gefiltert sein; in der EU meist Rübenzucker',
      re: [W('zucker|rohrzucker|sugar|cane\\s+sugar|sucre|suiker|zucchero|azúcar|weißzucker|kristallzucker|raw\\s+sugar|brown\\s+sugar')] },
    { id: 'saft', name: 'Fruchtsaft', group: null, level: 'info',
      reason: 'kann mit Gelatine geklärt sein',
      re: [P('fruchtsaft|apfelsaft|traubensaft|orangensaft|saftkonzentrat|fruchtsaftkonzentrat'), W('juice\\s+concentrate|apple\\s+juice|grape\\s+juice')] },
    { id: 'e153', name: 'Pflanzenkohle (E153)', group: null, level: 'info', codes: ['e153'],
      reason: 'in der EU pflanzlich; außerhalb auch Knochenkohle möglich',
      re: [W('pflanzenkohle|vegetable\\s+carbon')] },
    { id: 'e161g', name: 'Canthaxanthin (E161g)', group: null, level: 'info', codes: ['e161g'],
      reason: 'synthetisch, Trägerstoff kann Gelatine sein',
      re: [W('canthaxanthin')] },
    { id: 'e252', name: 'Kaliumnitrat (E252)', group: null, level: 'info', codes: ['e252'],
      reason: 'heute synthetisch hergestellt',
      re: [W('kaliumnitrat|potassium\\s+nitrate')] },
    { id: 'e640', name: 'Glycin (E640)', group: null, level: 'info', codes: ['e640'],
      reason: 'meist synthetisch',
      re: [W('glycin|glycine')] },
    { id: 'e1518', name: 'Triacetin (E1518)', group: null, level: 'info', codes: ['e1518'],
      reason: 'Glycerin-Ester, meist pflanzlich/synthetisch',
      re: [W('triacetin|glycerintriacetat')] },
    { id: 'e476', name: 'Polyglycerin-Polyricinoleat (E476)', group: null, level: 'info', codes: ['e476'],
      reason: 'aus Rizinusöl – vegan',
      re: [P('polyricinoleat|pgpr')] }
  ];


  /* ======================================================================
   * 2b. Herkunftswissen: Kann die Zutat vegan (synthetisch, fermentativ,
   *     pflanzlich, mineralisch) hergestellt werden?
   *  v: veganPossible, m: methods, t: typical, n: Hinweis (deutscher Satz)
   *  typical 'synthetisch' = chemisch ODER biotechnologisch (Fermentation)
   * ==================================================================== */
  const PF = 'Präzisionsfermentation', MF = 'mikrobielle Fermentation', SY = 'synthetisch', PL = 'pflanzlich', MI = 'mineralisch', ZK = 'Zellkultur';
  const ORIGIN = {
    milch: { v: false, m: [], t: 'tierisch', n: 'Milch stammt von Tieren; Pflanzendrinks sind eigene Produkte. Einzelne Milchproteine gibt es auch tierfrei per Präzisionsfermentation, „Milch“ als Zutat ist aber tierisch.' },
    sahne: { v: false, m: [], t: 'tierisch', n: 'Sahne ist Milchfett; pflanzliche Alternativen werden als Hafer-, Soja- oder Kokoscreme ausgewiesen.' },
    butter: { v: false, m: [], t: 'tierisch', n: 'Butter ist Milchfett; vegane Alternativen müssen anders bezeichnet werden (z. B. „Pflanzenmargarine“).' },
    kaese: { v: false, m: [PF], t: 'tierisch', n: 'Käse ist tierisch; Käse mit präzisionsfermentiertem Kasein existiert, ist aber selten und muss ausgewiesen sein.' },
    joghurt: { v: false, m: [], t: 'tierisch', n: 'Joghurt ist fermentierte Kuhmilch; pflanzliche Varianten heißen „Soja-/Haferalternative“.' },
    quark: { v: false, m: [], t: 'tierisch', n: 'Sauermilchprodukt aus tierischer Milch.' },
    molke: { v: true, m: [PF], t: 'tierisch', n: 'Molkenprotein (β-Lactoglobulin) wird inzwischen auch tierfrei per Präzisionsfermentation hergestellt (z. B. Perfect Day) – das muss aber ausdrücklich angegeben sein und bleibt ein Milchallergen.' },
    laktose: { v: false, m: [], t: 'tierisch', n: 'Laktose wird praktisch nur aus Kuhmilch bzw. Molke gewonnen.' },
    kasein: { v: true, m: [PF], t: 'tierisch', n: 'Kasein wird in Einzelfällen tierfrei per Präzisionsfermentation hergestellt; ohne Angabe stammt es aus Kuhmilch. Allergen bleibt.' },
    lactit: { v: false, m: [], t: 'tierisch', n: 'Lactit wird aus Milchzucker hergestellt.' },
    ei: { v: false, m: [], t: 'tierisch', n: 'Ei stammt von Hühnern; Ei-Ersatz besteht aus anderen Stoffen (z. B. Kichererbse, Stärke).' },
    albumin: { v: true, m: [PF], t: 'tierisch', n: 'Ovalbumin (Eiklar-Protein) wird auch tierfrei per Präzisionsfermentation hergestellt (z. B. The EVERY Company) – nur bei ausdrücklicher Angabe; bleibt ein Eiallergen.' },
    lysozym: { v: true, m: [PF], t: 'tierisch', n: 'Lysozym wird fast immer aus Hühnereiweiß gewonnen; rekombinante Varianten existieren, sind in Lebensmitteln aber selten.' },
    fleisch: { v: false, m: [ZK], t: 'tierisch', n: 'Fleisch ist tierisch; auch Zellkultur-Fleisch („cultivated meat“) besteht aus tierischen Zellen und ist nicht vegan.' },
    rind: { v: false, m: [ZK], t: 'tierisch', n: 'Rindfleisch bzw. -bestandteil; auch aus Zellkultur nicht vegan.' },
    schwein: { v: false, m: [ZK], t: 'tierisch', n: 'Bestandteil vom Schwein; auch aus Zellkultur nicht vegan.' },
    gefluegel: { v: false, m: [ZK], t: 'tierisch', n: 'Geflügel; auch Zellkultur-Hähnchen besteht aus tierischen Zellen.' },
    lamm: { v: false, m: [], t: 'tierisch', n: 'Fleisch von Lamm, Schaf oder Ziege.' },
    wild: { v: false, m: [], t: 'tierisch', n: 'Fleisch von Wild oder Geflügel.' },
    wurst: { v: false, m: [], t: 'tierisch', n: 'Fleischerzeugnis; vegane Wurst wird ausdrücklich als vegan bezeichnet.' },
    innereien: { v: false, m: [], t: 'tierisch', n: 'Schlachtnebenprodukt.' },
    tierfett: { v: false, m: [], t: 'tierisch', n: 'Ausdrücklich tierischen Ursprungs.' },
    talg: { v: false, m: [], t: 'tierisch', n: 'Talg ist tierisches Fett; Seifen nutzen alternativ Kokos- oder Olivenöl (z. B. Sodium Cocoate).' },
    schmalz: { v: false, m: [], t: 'tierisch', n: 'Schmalz ist tierisches Fett; pflanzliches Schmalz wird so bezeichnet.' },
    gelatine: { v: true, m: [PF], t: 'tierisch', n: 'Gelatine stammt fast immer aus Schwein, Rind oder Fisch; rekombinante „animal-free“-Gelatine existiert, ist aber sehr selten. Vegane Geliermittel sind Agar-Agar, Pektin oder Carrageen.' },
    kollagen: { v: true, m: [PF], t: 'tierisch', n: 'Kollagen ist meist tierisch; rekombinante Varianten existieren, sind aber selten und müssen ausgewiesen sein. „Vegan collagen“ enthält meist nur Aminosäuren/Vitamine.' },
    elastin: { v: true, m: [PF], t: 'tierisch', n: 'Elastin stammt meist aus Rindergewebe; rekombinantes Elastin ist selten.' },
    keratin: { v: false, m: [], t: 'tierisch', n: 'Keratin stammt aus Federn, Wolle oder Hufen; „Phyto-Keratin“ ist ein Gemisch aus Pflanzenproteinen und damit ein anderer Stoff.' },
    lab: { v: true, m: [MF], t: 'gemischt', n: 'Lab gibt es als tierisches Kälberlab oder als mikrobielles/fermentatives Lab (Chymosin aus Schimmelpilzen/Hefen). Die Art muss nicht angegeben werden; Supermarktkäse nutzt heute überwiegend mikrobielles Lab, traditionelle Hartkäse (z. B. Parmigiano Reggiano, Grana Padano) dagegen vorgeschrieben Kälberlab.' },
    pepsin: { v: false, m: [], t: 'tierisch', n: 'Pepsin wird aus Schweine- oder Rindermagen gewonnen.' },
    knochenphosphat: { v: false, m: [], t: 'tierisch', n: 'Aus Tierknochen; mineralische Phosphate sind andere E-Nummern (z. B. E341).' },
    cholsaeure: { v: false, m: [], t: 'tierisch', n: 'Aus Rindergalle gewonnen.' },
    plazenta: { v: false, m: [], t: 'tierisch', n: 'Tierisches Gewebe.' },
    tieroel: { v: false, m: [], t: 'tierisch', n: 'Fett von Tieren.' },
    zellkultur: { v: false, m: [ZK], t: 'tierisch', n: 'Zellkultur-Fleisch wird aus tierischen Zellen gezüchtet (oft mit tierischen Nährmedien) – tierleidärmer, aber nicht vegan.' },
    fisch: { v: false, m: [ZK], t: 'tierisch', n: 'Fisch ist tierisch; auch Zellkultur-Fisch besteht aus tierischen Zellen.' },
    krebstiere: { v: false, m: [], t: 'tierisch', n: 'Krebstiere sind tierisch.' },
    weichtiere: { v: false, m: [], t: 'tierisch', n: 'Weichtiere sind tierisch.' },
    hausenblase: { v: false, m: [], t: 'tierisch', n: 'Aus Fischblasen; vegane Klärmittel sind Bentonit, Erbsenprotein oder Aktivkohle.' },
    chitosan: { v: true, m: [MF], t: 'tierisch', n: 'Chitosan stammt meist aus Krebspanzern, kann aber auch aus Pilzen (z. B. Aspergillus niger) gewonnen werden.' },
    guanin: { v: true, m: [SY], t: 'tierisch', n: 'Natürliches Guanin stammt aus Fischschuppen; synthetisches Guanin bzw. Glimmer/Bismutoxychlorid sind vegane Alternativen.' },
    worcester: { v: true, m: [PL], t: 'tierisch', n: 'Klassische Worcestersauce enthält Sardellen; vegane Varianten werden als solche gekennzeichnet.' },
    dashi: { v: true, m: [PL], t: 'tierisch', n: 'Dashi enthält meist Bonito-Flocken; Kombu-/Shiitake-Dashi ist vegan.' },
    honig: { v: false, m: [], t: 'tierisch', n: 'Honig stammt von Bienen; „Honig-Alternativen“ aus Pflanzen sind andere Produkte.' },
    bienenwachs: { v: false, m: [], t: 'tierisch', n: 'Bienenwachs stammt von Bienen; vegane Alternativen sind Candelilla- (E902) oder Carnaubawachs (E903).' },
    propolis: { v: false, m: [], t: 'tierisch', n: 'Bienenprodukt ohne vegane Herstellungsvariante.' },
    pollen: { v: false, m: [], t: 'tierisch', n: 'Von Bienen gesammelter Blütenpollen.' },
    karmin: { v: false, m: [], t: 'tierisch', n: 'Karmin wird nur aus Schildläusen gewonnen; vegane Rotfärber sind andere Stoffe (z. B. Rote-Bete-Rot E162, Anthocyane E163, Paprikaextrakt).' },
    schellack: { v: false, m: [], t: 'tierisch', n: 'Schellack stammt von der Lackschildlaus; vegane Überzugsmittel sind z. B. Carnaubawachs (E903).' },
    insekten: { v: false, m: [], t: 'tierisch', n: 'Insekten sind Tiere.' },
    seide: { v: true, m: [PF], t: 'tierisch', n: 'Seidenproteine stammen meist von Seidenraupen; rekombinante Seidenproteine (Fermentation) gibt es in Einzelfällen in Kosmetik.' },
    lanolin: { v: false, m: [], t: 'tierisch', n: 'Lanolin ist Wollfett von Schafen; es gibt keine vegane Variante unter diesem Namen.' },
    ambra: { v: true, m: [SY], t: 'gemischt', n: 'Echte Ambra/Zibet/Castoreum sind tierisch; in Parfums werden heute meist synthetische Ersatzstoffe (z. B. Ambroxan) verwendet.' },
    moschus: { v: true, m: [SY], t: 'synthetisch', n: 'Moschusduft ist heute fast immer synthetisch; natürlicher Moschus vom Moschushirsch ist kaum noch im Handel.' },
    squalen: { v: true, m: [PL], t: 'gemischt', n: 'Squalen stammt teils aus Haifischleber, teils aus Oliven oder Amaranth – Herkunft beim Hersteller erfragen.' },
    cholesterin: { v: true, m: [PL], t: 'tierisch', n: 'Cholesterin wird meist aus Wollfett gewonnen; pflanzliche Varianten (Phytosterole/pflanzliches Cholesterin) existieren.' },
    squalan: { v: true, m: [PL], t: 'pflanzlich', n: 'Squalan wird heute überwiegend aus Oliven oder Zuckerrohr hergestellt; aus Haifischleber ist selten geworden.' },
    hyaluron: { v: true, m: [MF], t: 'synthetisch', n: 'Hyaluronsäure wird heute überwiegend bakteriell fermentiert; früher aus Hahnenkämmen.' },
    allantoin: { v: true, m: [SY], t: 'synthetisch', n: 'Allantoin wird in der Regel synthetisch hergestellt.' },
    panthenol: { v: true, m: [SY], t: 'synthetisch', n: 'Panthenol wird in der Regel synthetisch hergestellt.' },
    e471: { v: true, m: [PL], t: 'gemischt', n: 'Mono- und Diglyceride werden meist aus Pflanzenfetten (Palm, Raps, Sonnenblume) hergestellt, können aber aus Tierfett stammen.' },
    e472: { v: true, m: [PL], t: 'gemischt', n: 'Fettsäureanteil meist pflanzlich, tierisch möglich.' },
    stearate: { v: true, m: [PL], t: 'gemischt', n: 'Stearate werden meist aus Pflanzenfett gewonnen, können aber aus Talg stammen.' },
    stearinsaeure: { v: true, m: [PL], t: 'pflanzlich', n: 'Stearinsäure wird meist aus Palm- oder Sojaöl gewonnen, kann aber aus Talg stammen.' },
    zuckerester: { v: true, m: [PL], t: 'gemischt', n: 'Fettsäureanteil meist pflanzlich, tierisch möglich.' },
    lactylate: { v: true, m: [PL], t: 'gemischt', n: 'Trotz „lactyl“ keine Milch; der Stearinsäure-Anteil ist meist pflanzlich.' },
    sorbitan: { v: true, m: [PL], t: 'gemischt', n: 'Fettsäureanteil meist pflanzlich, tierisch möglich.' },
    polysorbat: { v: true, m: [PL, SY], t: 'gemischt', n: 'Fettsäureanteil meist pflanzlich, tierisch möglich.' },
    inosinat: { v: true, m: [MF], t: 'gemischt', n: 'Inosinat wird heute oft fermentativ hergestellt, kann aber aus Fleisch oder Fisch stammen.' },
    guanylat: { v: true, m: [MF], t: 'synthetisch', n: 'Guanylat wird meist aus Hefe bzw. fermentativ gewonnen, selten aus Fisch.' },
    ribonucleotide: { v: true, m: [MF], t: 'gemischt', n: 'Mischung aus Inosinat und Guanylat; meist fermentativ, tierisch möglich.' },
    cystein: { v: true, m: [MF, SY], t: 'gemischt', n: 'L-Cystein wurde klassisch aus Federn oder Schweineborsten gewonnen; heute gibt es fermentativ hergestelltes L-Cystein.' },
    vitd3: { v: true, m: [PL], t: 'tierisch', n: 'Vitamin D3 wird meist aus Lanolin (Schafwolle) gewonnen; vegane Varianten stammen aus Flechten.' },
    omega3: { v: true, m: [PL], t: 'gemischt', n: 'Omega-3 (DHA/EPA) stammt oft aus Fischöl; vegan ist es aus Algenöl (ALA aus Lein-/Rapsöl).' },
    aroma: { v: true, m: [PL, SY, MF], t: 'gemischt', n: 'Aromen sind meist pflanzlich, synthetisch oder fermentativ; tierische Herkunft ist selten, aber nicht ausgeschlossen.' },
    emulgator: { v: true, m: [PL], t: 'gemischt', n: 'Unbezeichnete Emulgatoren sind meist pflanzlich (z. B. Lecithin), tierische Fette sind möglich.' },
    wein: { v: true, m: [PL], t: 'pflanzlich', n: 'Wein/Bier sind pflanzlich, können aber mit Gelatine, Hausenblase oder Eiweiß geklärt sein; vegane Klärung mit Bentonit oder Erbsenprotein.' },
    milchsaeure: { v: true, m: [MF], t: 'pflanzlich', n: 'Milchsäure wird durch Fermentation von Zucker/Stärke hergestellt und ist vegan.' },
    milchsaeurebakterien: { v: true, m: [MF], t: 'pflanzlich', n: 'Bakterienkulturen werden meist auf pflanzlichen Nährböden gezüchtet.' },
    lactat: { v: true, m: [MF], t: 'pflanzlich', n: 'Lactate sind Salze der fermentativ hergestellten Milchsäure.' },
    lecithin: { v: true, m: [PL], t: 'pflanzlich', n: 'Lecithin stammt meist aus Soja oder Sonnenblume; Ei-Lecithin wird als solches bezeichnet.' },
    glycerin: { v: true, m: [PL, SY], t: 'pflanzlich', n: 'Glycerin ist meist pflanzlich (Biodiesel-Nebenprodukt) oder synthetisch, kann aber aus Tierfett stammen.' },
    zucker: { v: true, m: [PL], t: 'pflanzlich', n: 'Zucker ist pflanzlich; nur Rohrzucker kann (v. a. in den USA) mit Knochenkohle gefiltert sein.' },
    saft: { v: true, m: [PL], t: 'pflanzlich', n: 'Saft ist pflanzlich; die Klärung kann mit Gelatine erfolgen.' },
    e153: { v: true, m: [PL], t: 'pflanzlich', n: 'In der EU ist E153 Pflanzenkohle.' },
    e161g: { v: true, m: [SY], t: 'synthetisch', n: 'Synthetischer Farbstoff; der Trägerstoff kann Gelatine sein.' },
    e252: { v: true, m: [MI, SY], t: 'synthetisch', n: 'Heute mineralisch bzw. synthetisch hergestellt.' },
    e640: { v: true, m: [SY], t: 'synthetisch', n: 'Glycin wird meist synthetisch hergestellt.' },
    e1518: { v: true, m: [SY], t: 'synthetisch', n: 'Wird synthetisch aus Glycerin und Essigsäure hergestellt.' },
    e476: { v: true, m: [PL], t: 'pflanzlich', n: 'Aus Rizinusöl – vegan.' }
  };
  // Allergen-Gruppe -> Herkunftseintrag
  const GROUP_ORIGIN = { Milch: 'milch', Ei: 'ei', Fisch: 'fisch', Krebstiere: 'krebstiere', Weichtiere: 'weichtiere', Honig: 'honig', Gelatine: 'gelatine' };
  const CHECK_HINT = ' Ohne Herkunftsangabe nicht erkennbar – im Zweifel beim Hersteller nachfragen oder auf ein Vegan-Label achten.';

  function makeOrigin(id, declared, declMethods) {
    const o = ORIGIN[id];
    if (!o) return null;
    const res = { veganPossible: o.v, methods: o.m.slice(), typical: o.t, note: o.n, declared: !!declared };
    if (declared) {
      if (declMethods && declMethods.length) res.methods = Array.from(new Set(declMethods.concat(res.methods)));
    } else if (o.v && o.t !== 'pflanzlich' && o.t !== 'synthetisch') {
      res.note += CHECK_HINT;
    }
    return res;
  }

  /* Ausdrückliche Herkunftsangaben im Text
   *  adj: darf als Adjektiv direkt VOR dem Wort stehen ("mikrobielles Lab")
   *  sonst nur in Klammern oder nach "aus/from/durch …" hinter dem Wort  */
  const DECL = [
    { m: PF, adj: true, re: /pr(?:ä|ae)zisionsferment\p{L}*|precision[\s-]+ferment\p{L}*/u },
    { m: 'tierfrei', adj: true, re: /tierfrei\p{L}*|animal[\s-]free|non[\s-]animal|ohne\s+tier\p{L}*/u },
    { m: ZK, adj: true, re: /zellkultur\p{L}*|kultiviert\p{L}*|cultivated|cell[\s-]?cultured|cell[\s-]?based|cultured|lab[\s-]?grown|in[\s-]vitro/u },
    { m: MF, adj: true, re: /mikrobiell\p{L}*|microbial|fermentativ\p{L}*|(?:durch|by|via|aus|from|mittels)\s+(?:mikrobielle\s+)?fermentation|biotechnolog\p{L}*|bakteriell\p{L}*|bacterial|fungal|pilzlich\p{L}*/u },
    { m: MF, adj: false, re: /(?:aus|from)\s+(?:hefe|yeast|pilzen|fungi|bakterien|bacteria)|fermentation/u },
    { m: PL, adj: true, re: /pflanzlich\p{L}*|plant[\s-]?based|plant[\s-]derived|vegetable|vegetal\p{L}*|végétal\p{L}*|algal/u },
    { m: PL, adj: false, re: /(?:from|aus)\s+plants?|flechte\p{L}*|lichen|alge\p{L}*|algae|oliv\p{L}*|zuckerrohr|sugar\s*cane|sugarcane|soja\p{L}*|soy\p{L}*|sonnenblume\p{L}*|sunflower|raps\p{L}*|rapeseed|palm\p{L}*|kokos\p{L}*|coconut|lein\p{L}*|flax\p{L}*|amaranth|candelilla|carnauba|agar\p{L}*|pektin|pectin/u },
    { m: SY, adj: true, re: /synthetisch\p{L}*|synthetic|künstlich\p{L}*|kuenstlich\p{L}*|artificial|nature[\s-]identical|naturidentisch\p{L}*/u },
    { m: MI, adj: false, re: /mineralisch\p{L}*|mineral/u },
    { m: 'vegan', adj: true, re: /vegan\p{L}*/u }
  ];
  const DECL_ADJ = DECL.filter((d) => d.adj).map((d) => ({ m: d.m, re: new RegExp('(?:' + d.re.source + ')[\\s-]*$', 'u') }));
  const DECL_ADJ_START = DECL.filter((d) => d.adj).map((d) => new RegExp('^\\s*(?:' + d.re.source + ')', 'u'));
  const AFTER_LEAD = /^\s*(?:aus|from|of|durch|via|by|mittels|hergestellt|gewonnen|produced|derived|obtained|made|sourced)(?![\p{L}])/u;

  function declMethods(seg, adjOnlyAtEnd) {
    const out = [];
    if (!seg) return out;
    const list = adjOnlyAtEnd ? DECL_ADJ : DECL;
    for (const d of list) if (d.re.test(seg)) out.push(d.m);
    return out;
  }

  /** Sucht eine ausdrückliche Herkunftsangabe direkt vor oder hinter dem Wort. */
  function findDeclaration(before, after) {
    let methods = declMethods(before, true);                 // "mikrobielles Lab"
    const pb = before.match(/([^,;()]*)\(\s*$/u);           // "Algenöl (DHA)"
    if (pb) methods = methods.concat(declMethods(pb[1], false));
    let seg = '';
    const pa = after.match(/^\s*\(([^)]*)\)?/u) ||          // "Vitamin D3 (aus Flechten)"
      after.match(/^\s+(?:von|of)\s+[\p{L}\s-]{1,40}?\(([^)]*)\)?/u); // "Mono- und Diglyceride von Speisefettsäuren (pflanzlich)"
    if (pa) seg = pa[1];
    else {
      const cut = after.split(/[,;(]|\s(?:und|and|oder|or)\s/u)[0];
      if (AFTER_LEAD.test(cut) || DECL_ADJ_START.some((re) => re.test(cut))) seg = cut;
    }
    methods = methods.concat(declMethods(seg, false));
    return Array.from(new Set(methods));
  }

  /* ======================================================================
   * 3. Zusatz-Tabellen
   * ==================================================================== */
  // Pflanzliche Präfixe, die "Milch" (bzw. Sahne/Käse/Joghurt …) aufheben
  const PLANT_MILK = 'kokos|kokosnuss|coco|coconut|cocco|mandel|almond|amande|mandorl[ae]|hafer|oat|oats|avoine|avena|haver|soja|soy|soya|soia|reis|rice|riz|riso|rijst|dinkel|spelt|cashew|erbsen|pea|haselnuss|hazelnut|nuss|nut|noix|pflanzen|plant|lupinen|lupin|hanf|hemp|kichererbsen|hirse|quinoa|kartoffel|potato|macadamia|pistazien|sesam|sesame|leinsamen|flax|erdnuss|peanut|vegan|veganer|vegane';
  // zusätzlich für "Butter": Kakao-, Shea-, Apfelbutter …
  // INCI (Kosmetik): "Butyrospermum Parkii (Shea) Butter", "Theobroma Cacao Seed Butter", "Mangifera Indica Seed Butter" …
  const INCI_PLANT_BUTTER = 'parkii|butyrospermum|nucifera|indica|gratissima|europaea|argania|spinosa|murumuru|cupuacu|cupuaçu|grandiflorum|kokum|indica|illipe|shorea|garcinia|astrocaryum|irvingia|gabonensis|pentaclethra|madhuca|bassia|longifolia|orbignya|babassu|tucuma|ucuuba|virola|olive|olea|avocado|persea|aloe|fruit|nut|stearyl';
  const PLANT_BUTTER = PLANT_MILK + '|kakao|cocoa|cacao|shea|karité|karite|sonnenblumen|sunflower|kürbiskern|apfel|apple|pflaumen|mango|seed|kernel|tahin|cashewkern|' + INCI_PLANT_BUTTER;
  const PLANT_RE = {
    milk: { prefix: new RegExp('(?:' + PLANT_MILK + ')-?$', 'u'), before: new RegExp('(?:' + PLANT_MILK + ')[\\s-]*$', 'u') },
    butter: { prefix: new RegExp('(?:' + PLANT_BUTTER + ')-?$', 'u'), before: new RegExp('(?:' + PLANT_BUTTER + ')\\)?[\\s-]*$', 'u') }
  };

  // Wörter, die einen tierischen Treffer generell aufheben (Ersatzprodukte)
  const GLOBAL_WORD_EXCLUDE = /ersatz|vegan|pflanzlich|imitat|alternative/u;
  // Herkunftsangaben vor/nach dem Wort ("pflanzliche Gelatine", "Vitamin D3 (aus Flechten)")
  // werden NICHT mehr verworfen, sondern über findDeclaration() ausgewertet (Abschnitt 2b).
  // Negation vor dem Wort: "ohne Milch", "frei von Ei", "ohne Milch und Ei"
  const NEG_BEFORE = /(?:^|[^\p{L}])(?:ohne|frei\s+von|kein\p{L}*|without|free\s+from|no|non|sans|zonder|senza|sin|nicht)\s+(?:zusatz\s+von\s+|zugesetzt\p{L}*\s+|added\s+)?(?:[\p{L}-]+\s+(?:und|oder|and|or|&|et|en|e|y|noch)\s+)*$/u;
  // Negation nach dem Wort: "dairy free", "Milch-frei"
  const NEG_AFTER = /^[\s-]*(?:frei|free)(?:e[nmrs]?)?(?![\p{L}])/u;
  const NEG_SUFFIX = /(?:frei|free)(?:e[nmrs]?)?$/u;
  // Aroma/Gewürz "nach" Tierprodukt: Treffer wird nur zur Warnung
  const FLAVOUR_WORD = /aroma|geschmack|flavou?r|aromatisiert|gewürz|gewuerz/u;
  const FLAVOUR_AFTER = /^[\s-]*(?:aroma|geschmack|flavou?r\p{L}*|arôme|gewürz)/u;

  // OFF-Allergen-/Spuren-Tags -> deutsche Gruppe (nur tierische)
  const ALLERGEN_GROUPS = {
    milk: 'Milch', milch: 'Milch', lait: 'Milch', melk: 'Milch', latte: 'Milch', lactose: 'Milch', laktose: 'Milch', 'milk-proteins': 'Milch',
    eggs: 'Ei', egg: 'Ei', eier: 'Ei', ei: 'Ei', oeufs: 'Ei', oeuf: 'Ei', uova: 'Ei', eieren: 'Ei',
    fish: 'Fisch', fisch: 'Fisch', poisson: 'Fisch', vis: 'Fisch', pesce: 'Fisch',
    crustaceans: 'Krebstiere', krebstiere: 'Krebstiere', crustaces: 'Krebstiere', schaaldieren: 'Krebstiere', crostacei: 'Krebstiere',
    molluscs: 'Weichtiere', mollusks: 'Weichtiere', weichtiere: 'Weichtiere', mollusques: 'Weichtiere', weekdieren: 'Weichtiere', molluschi: 'Weichtiere',
    honey: 'Honig', honig: 'Honig', gelatin: 'Gelatine', gelatine: 'Gelatine'
  };
  const ALLERGEN_REASON = {
    Milch: 'laut Allergenkennzeichnung enthält das Produkt Milch',
    Ei: 'laut Allergenkennzeichnung enthält das Produkt Ei',
    Fisch: 'laut Allergenkennzeichnung enthält das Produkt Fisch',
    Krebstiere: 'laut Allergenkennzeichnung enthält das Produkt Krebstiere',
    Weichtiere: 'laut Allergenkennzeichnung enthält das Produkt Weichtiere',
    Honig: 'laut Allergenkennzeichnung enthält das Produkt Honig',
    Gelatine: 'laut Allergenkennzeichnung enthält das Produkt Gelatine'
  };

  // Spuren-Satzmuster im Zutatentext (Gruppe 1 = Liste der Spuren)
  const TRACE_PATTERNS = [
    /(?:kann|können|koennen)\s+(?:auch\s+)?(?:geringe\s+)?(?:anteile\s+|spuren\s+)(?:von|an)?\s*([^.;]*?)\s*enthalten/giu,
    /(?:enthält|enthaelt)\s+(?:möglicherweise\s+|eventuell\s+)?spuren\s+(?:von|an)?\s*([^.;]*)/giu,
    /spuren\s+(?:von|an)\s+([^.;]*)/giu,
    /(?:may|can)\s+contain\s+(?:traces\s+of\s+|small\s+amounts\s+of\s+)?([^.;]*)/giu,
    /(?:contains\s+)?traces?\s+of\s+([^.;]*)/giu,
    /peut\s+contenir\s+(?:des\s+)?(?:traces\s+)?(?:de\s+|d'|d’)?([^.;]*)/giu,
    /kan\s+(?:sporen\s+)?(?:van\s+)?([^.;]*?)\s*bevatten/giu,
    /può\s+contenere\s+(?:tracce\s+di\s+)?([^.;]*)/giu
  ];

  const LEVEL_RANK = { bad: 4, warnhigh: 3, warnlow: 2, warn: 2, good: 1, info: 0 };

  /* ======================================================================
   * Kompilierung der Wissensbasis
   * ==================================================================== */
  const CODE_INDEX = {}; // 'e120' -> entry
  for (const e of ENTRIES) {
    e.source = e.codes ? 'zusatzstoff' : 'zutaten';
    const srcs = (e.re || []).slice();
    if (e.codes && e.codes.length) {
      const bases = Array.from(new Set(e.codes.map((c) => c.replace(/^e/, '').replace(/[a-z]+$/, ''))));
      srcs.push('(?<![\\p{L}\\p{N}])e[\\s-]?(?:' + bases.join('|') + ')(?:[a-f]|i{1,3}|iv|v)?(?![\\p{L}\\p{N}])');
      for (const c of e.codes) CODE_INDEX[c] = e;
    }
    e.regexes = srcs.map((s) => new RegExp(s, 'giu'));
  }
  const PATTERN_COUNT = ENTRIES.reduce((n, e) => n + e.regexes.length, 0);
  const CODE_COUNT = Object.keys(CODE_INDEX).length;

  /* ======================================================================
   * 4. Matching
   * ==================================================================== */
  const WORD_CHAR = /[\p{L}\p{N}\p{M}'’-]/u;

  function normalize(raw) {
    let orig = String(raw).normalize('NFC').replace(/[_*]/g, '').replace(/’/g, "'");
    let low = orig.toLowerCase();
    if (low.length !== orig.length) orig = low; // Sicherheitsnetz für exotische Zeichen
    return { orig, low };
  }

  function blank(s) { return ' '.repeat(s.length); }

  /** Spuren-Hinweise herausschneiden. Gibt Phrasen zurück, Text bleibt gleich lang. */
  function extractTraces(n) {
    const phrases = [];
    for (const re of TRACE_PATTERNS) {
      re.lastIndex = 0;
      n.low = n.low.replace(re, (m, g) => { if (g) phrases.push(g); return blank(m); });
    }
    return phrases;
  }

  function capitalize(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

  /** Prüft ein einzelnes Vorkommen; liefert Treffer oder null. */
  function evaluate(entry, n, start, end) {
    const t = n.low;
    let ws = start, we = end;
    while (ws > 0 && WORD_CHAR.test(t[ws - 1])) ws--;
    while (we < t.length && WORD_CHAR.test(t[we])) we++;
    // Bindestriche/Apostrophe an den Rändern abschneiden
    while (ws < start && /['-]/.test(t[ws])) ws++;
    while (we > end && /['-]/.test(t[we - 1])) we--;
    const word = t.slice(ws, we);
    const prefix = t.slice(ws, start).replace(/['-]+$/, '');
    const suffix = t.slice(end, we);
    const before = t.slice(Math.max(0, ws - 45), ws);
    const after = t.slice(we, we + 80);
    const animal = entry.level === 'bad' || entry.level === 'warn';

    if (entry.xw && entry.xw.test(word)) return null;
    if (entry.xb && entry.xb.test(before)) return null;
    if (entry.xa && entry.xa.test(after)) return null;
    if (animal) {
      if (GLOBAL_WORD_EXCLUDE.test(word)) return null;
      if (entry.plant) {
        const pr = PLANT_RE[entry.plant];
        if (prefix && pr.prefix.test(prefix)) return null;
        if (!prefix && pr.before.test(before)) return null;
      }
      if (!entry.noNeg) {
        if (NEG_SUFFIX.test(suffix) || NEG_AFTER.test(after)) return null;
        if (NEG_BEFORE.test(before)) return null;
      }
    }

    let level = entry.level;
    let sev = entry.sev || (level === 'warn' ? 'low' : null);
    let reason = entry.reason;
    let id = entry.id;
    let display = entry.codes ? entry.name : capitalize(n.orig.slice(ws, we));
    let pf = false;

    // --- ausdrückliche Herkunftsangabe ---
    let methods = findDeclaration(before, after);
    const meatLike = entry.group === 'Fleisch' || entry.group === 'Fisch' || entry.group === 'Krebstiere' || entry.group === 'Weichtiere';
    if (methods.includes(ZK) && !meatLike) methods = methods.filter((m) => m !== ZK);
    if (methods.includes('tierfrei') && /^(?:Milch|Ei|Gelatine|Honig|Insekten)$/.test(entry.group || '')) methods.push(PF);
    const declared = methods.length > 0;
    const cleanMethods = methods.filter((m) => m !== 'tierfrei' && m !== 'vegan');
    const methodText = cleanMethods.length ? cleanMethods.join(' / ') : 'nicht-tierisch';

    if (declared && animal) {
      if (methods.includes(ZK) || entry.id === 'zellkultur') {
        // Zellkultur bleibt tierisch
        reason = 'aus tierischen Zellen gezüchtet (Zellkultur) – nicht vegan';
      } else if (methods.includes(PF)) {
        level = 'warn'; sev = 'low'; pf = true; id += ':pf';
        reason = 'tierfrei fermentiert – je nach Definition vegan' + (/^(?:Milch|Ei)$/.test(entry.group || '') ? '; Allergen bleibt!' : '');
      } else {
        level = 'good'; sev = null; id += ':decl';
        const o = ORIGIN[entry.id];
        reason = 'laut Angabe ' + methodText + ' hergestellt – nicht tierisch' +
          (o && !o.v ? ' (vermutlich Ersatzprodukt unter tierischem Namen)' : '');
      }
    } else if (declared) {
      reason += ' – laut Angabe ' + methodText;
    }

    if (!declared && entry.level === 'bad' && entry.id !== 'aroma' && (FLAVOUR_WORD.test(word.replace(/flavou?r(?=ing)/, '')) || FLAVOUR_AFTER.test(after))) {
      // "Hühnergeschmack", "Käsearoma", "chicken flavour"
      level = 'warn'; sev = 'high'; id += ':aroma';
      reason = 'Aroma/Geschmack nach ' + entry.name + ' – oft ohne tierische Bestandteile, aber nicht sicher';
      const ext = after.match(FLAVOUR_AFTER);
      if (ext && !FLAVOUR_WORD.test(word)) display = capitalize(n.orig.slice(ws, we + ext[0].length).trim());
    }
    const origin = makeOrigin(entry.id, declared, cleanMethods);
    return {
      key: id, level, sev, group: entry.group, ingredient: display, reason,
      source: entry.source, definite: level === 'bad', pf, origin
    };
  }

  /** Scannt einen Freitext und legt Funde in `acc` ab. Gibt Spuren-Gruppen zurück. */
  function scanText(raw, acc, opts) {
    const res = { traceGroups: [], hits: 0 };
    if (raw == null || typeof raw !== 'string' || !raw.trim()) return res;
    const n = normalize(raw);
    const phrases = opts && opts.noTraces ? [] : extractTraces(n);
    for (const ph of phrases) {
      const tmp = new Map();
      scanText(ph, tmp, { noTraces: true });
      for (const f of tmp.values()) if ((f.level === 'bad' || f.level === 'warn') && f.group) res.traceGroups.push(f.group);
    }
    for (const entry of ENTRIES) {
      for (const re of entry.regexes) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(n.low)) !== null) {
          if (m[0].length === 0) { re.lastIndex++; continue; }
          const f = evaluate(entry, n, m.index, m.index + m[0].length);
          if (f) { addFinding(acc, f); if (f.level !== 'info') res.hits++; }
        }
      }
    }
    return res;
  }

  function rank(f) { return f.level === 'warn' ? LEVEL_RANK['warn' + (f.sev || 'low')] : LEVEL_RANK[f.level]; }

  function addFinding(acc, f) {
    const prev = acc.get(f.key);
    if (!prev || rank(f) > rank(prev)) acc.set(f.key, f);
  }

  function arr(x) { return Array.isArray(x) ? x.filter((v) => typeof v === 'string') : []; }
  function tagTail(tag) { return String(tag).toLowerCase().replace(/^[a-z]{2,3}:/, ''); }
  function str(x) { return typeof x === 'string' ? x : ''; }

  /** OFF-Zutaten-Array rekursiv auswerten */
  function walkIngredients(list, acc, depth) {
    if (!Array.isArray(list) || depth > 8) return 0;
    let count = 0;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      count++;
      const text = str(item.text);
      const idText = str(item.id) ? tagTail(item.id).replace(/-/g, ' ') : '';
      const local = new Map();
      const r1 = scanText(text, local, { noTraces: true });
      const r2 = scanText(idText, local, { noTraces: true });
      for (const f of local.values()) addFinding(acc, f);
      const children = Array.isArray(item.ingredients) && item.ingredients.length;
      if (children) count += walkIngredients(item.ingredients, acc, depth + 1);
      else if (r1.hits + r2.hits === 0) {
        const name = capitalize(text || idText || 'Unbekannte Zutat');
        const v = str(item.vegan).toLowerCase();
        if (v === 'no') {
          addFinding(acc, { key: 'off:' + name.toLowerCase(), level: 'bad', ingredient: name, reason: 'laut Open-Food-Facts-Zutatenanalyse nicht vegan', source: 'off-analyse', definite: false, group: null });
        } else if (v === 'maybe') {
          addFinding(acc, { key: 'off:' + name.toLowerCase(), level: 'warn', sev: 'low', ingredient: name, reason: 'laut Open-Food-Facts-Zutatenanalyse möglicherweise tierisch', source: 'off-analyse', definite: false, group: null });
        }
      }
    }
    return count;
  }

  /* ======================================================================
   * 5. Urteilslogik
   * ==================================================================== */
  const VEGAN_LABEL_RE = /vegan/;
  const NOT_VEGAN_LABEL_RE = /non-vegan|not-vegan|nicht-vegan|unvegan|no-vegan/;
  const VEGETARIAN_LABEL_RE = /vegetari|v-label$/;

  function joinNames(list) {
    const names = Array.from(new Set(list.map((f) => f.ingredient).filter(Boolean))).slice(0, 3);
    if (names.length <= 1) return names[0] || '';
    return names.slice(0, -1).join(', ') + ' und ' + names[names.length - 1];
  }

  function analyzeProduct(product) {
    const p = product && typeof product === 'object' ? product : {};
    const acc = new Map();
    const traceGroups = [];
    let hasIngredientData = false;

    // --- Zutatentexte (de bevorzugt, Übersetzungen ergänzend) ---
    const texts = [];
    for (const k of ['ingredients_text_de', 'ingredients_text', 'ingredients_text_en']) {
      const v = str(p[k]).trim();
      if (v && !texts.includes(v)) texts.push(v);
    }
    for (const k of Object.keys(p)) { // weitere Sprachen, nur falls sonst nichts da ist
      if (texts.length) break;
      if (/^ingredients_text_[a-z]{2}$/.test(k) && str(p[k]).trim()) texts.push(str(p[k]).trim());
    }
    for (const t of texts) {
      hasIngredientData = true;
      traceGroups.push(...scanText(t, acc).traceGroups);
    }

    // --- strukturierte Zutatenliste ---
    if (walkIngredients(p.ingredients, acc, 0) > 0) hasIngredientData = true;

    // --- Zusatzstoffe ---
    for (const tag of arr(p.additives_tags)) {
      const code = tagTail(tag);
      const e = CODE_INDEX[code] || CODE_INDEX[code.replace(/(\d)[a-z]+$/, '$1')] ||
        ENTRIES.find((x) => x.codes && x.codes.some((c) => c.startsWith(code)));
      if (!e) continue;
      if (Array.from(acc.keys()).some((k) => k === e.id || k.startsWith(e.id + ':'))) continue; // schon aus dem Text bekannt
      addFinding(acc, { key: e.id, level: e.level, sev: e.sev || (e.level === 'warn' ? 'low' : null), group: e.group, ingredient: e.name, reason: e.reason, source: 'zusatzstoff', definite: e.level === 'bad', origin: makeOrigin(e.id, false) });
    }

    // --- Allergene ---
    const present = new Set(Array.from(acc.values()).filter((f) => (f.level === 'bad' || f.pf) && f.group).map((f) => f.group));
    for (const tag of arr(p.allergens_tags)) {
      const g = ALLERGEN_GROUPS[tagTail(tag)];
      if (!g || present.has(g)) continue;
      present.add(g);
      addFinding(acc, { key: 'allergen:' + g, level: 'bad', group: g, ingredient: g, reason: ALLERGEN_REASON[g], source: 'allergen', definite: true, origin: makeOrigin(GROUP_ORIGIN[g], false) });
    }

    // --- Spuren (nur Info) ---
    for (const tag of arr(p.traces_tags)) {
      const g = ALLERGEN_GROUPS[tagTail(tag)];
      if (g) traceGroups.push(g);
    }
    const traces = Array.from(new Set(traceGroups));
    for (const g of traces) {
      addFinding(acc, { key: 'spur:' + g, level: 'info', group: g, ingredient: g, reason: 'Spuren möglich (Kreuzkontamination) – beeinflusst die Einstufung nicht', source: 'spuren', definite: false });
    }

    // --- Labels ---
    const labels = arr(p.labels_tags).map(tagTail);
    const veganLabel = labels.find((l) => VEGAN_LABEL_RE.test(l) && !NOT_VEGAN_LABEL_RE.test(l));
    if (veganLabel) {
      addFinding(acc, { key: 'label:vegan', level: 'good', ingredient: 'Vegan-Label', reason: 'Produkt ist als vegan gekennzeichnet (' + veganLabel + ')', source: 'label' });
    } else {
      const veg = labels.find((l) => VEGETARIAN_LABEL_RE.test(l));
      if (veg) addFinding(acc, { key: 'label:veg', level: 'info', ingredient: 'Vegetarisch-Label', reason: 'nur als vegetarisch gekennzeichnet – kann Milch, Ei oder Honig enthalten', source: 'label' });
    }

    // --- OFF-Analyse ---
    const analysis = arr(p.ingredients_analysis_tags).map(tagTail);
    let offVegan = null;
    if (analysis.includes('non-vegan')) offVegan = 'no';
    else if (analysis.includes('maybe-vegan')) offVegan = 'maybe';
    else if (analysis.includes('vegan')) offVegan = 'yes';
    else if (analysis.includes('vegan-status-unknown')) offVegan = 'unknown';
    if (offVegan === 'no') addFinding(acc, { key: 'off:status', level: 'bad', ingredient: 'Open-Food-Facts-Analyse', reason: 'die automatische Zutatenanalyse von Open Food Facts stuft das Produkt als nicht vegan ein', source: 'off-analyse', definite: false });
    else if (offVegan === 'maybe') addFinding(acc, { key: 'off:status', level: 'warn', sev: 'low', ingredient: 'Open-Food-Facts-Analyse', reason: 'die automatische Zutatenanalyse von Open Food Facts hält tierische Bestandteile für möglich', source: 'off-analyse', definite: false });
    else if (offVegan === 'yes') addFinding(acc, { key: 'off:status', level: 'good', ingredient: 'Open-Food-Facts-Analyse', reason: 'die automatische Zutatenanalyse von Open Food Facts stuft die Zutaten als vegan ein', source: 'off-analyse' });
    else if (offVegan === 'unknown') addFinding(acc, { key: 'off:status', level: 'info', ingredient: 'Open-Food-Facts-Analyse', reason: 'Open Food Facts konnte nicht alle Zutaten zuordnen', source: 'off-analyse' });

    // --- Wein/Sekt/Bier/Cidre: Klärhilfsstoffe (Schönung) stehen nicht in der Zutatenliste ---
    const cats = arr(p.categories_tags).map(tagTail);
    if (!veganLabel && cats.some((c) => /(^|-)(wines?|beers?|ciders?|sparkling-wines?|champagnes?|proseccos?)$/.test(c))) {
      addFinding(acc, { key: 'klaerung', level: 'warn', sev: 'low', ingredient: 'Klärung/Schönung',
        reason: 'Wein, Sekt, Cidre und Bier können mit Gelatine, Hausenblase, Kasein oder Eiklar geklärt sein – diese Hilfsstoffe müssen nicht auf dem Etikett stehen (bei Wein nur als Allergen Milch/Ei). Bei deutschem Bier nach Reinheitsgebot ist das selten.',
        source: 'kategorie' });
    }

    // --- Urteil ---
    const all = Array.from(acc.values());
    const definiteBad = all.filter((f) => f.level === 'bad' && f.definite);
    const offBad = all.filter((f) => f.level === 'bad' && !f.definite);
    const warns = all.filter((f) => f.level === 'warn');
    const highWarn = warns.filter((f) => f.sev === 'high');
    // Nur das OFF-Gesamtsignal zählt nicht als eigener Zutatenbefund
    const ownWarns = warns.filter((f) => f.key !== 'off:status');

    let verdict, confidence, summary;
    if (definiteBad.length) {
      const ownHit = definiteBad.some((f) => f.source === 'zutaten' || f.source === 'zusatzstoff');
      if (veganLabel) {
        verdict = 'unklar'; confidence = 50;
        summary = 'Widersprüchlich: Das Produkt trägt ein Vegan-Label, die Angaben nennen aber ' + joinNames(definiteBad) + ' – bitte die Verpackung prüfen.';
        addFinding(acc, { key: 'konflikt', level: 'info', ingredient: 'Widerspruch', reason: 'Vegan-Label und eindeutig tierische Zutat schließen sich aus – evtl. Datenfehler in der Datenbank', source: 'label' });
      } else {
        verdict = 'nicht-vegan'; confidence = ownHit ? 95 : 90;
        summary = 'Nicht vegan: enthält ' + joinNames(definiteBad) + '.';
      }
    } else if (offBad.length) {
      if (veganLabel) {
        verdict = 'unklar'; confidence = 50;
        summary = 'Widersprüchlich: Das Produkt trägt ein Vegan-Label, Open Food Facts stuft es aber als nicht vegan ein – bitte die Zutatenliste prüfen.';
      } else {
        verdict = 'nicht-vegan'; confidence = 75;
        summary = 'Wahrscheinlich nicht vegan: Open Food Facts stuft ' + joinNames(offBad) + ' als tierisch ein.';
      }
    } else if (veganLabel) {
      verdict = 'vegan';
      confidence = 95 - (highWarn.length ? 10 : 0) - (ownWarns.length && !highWarn.length ? 5 : 0);
      summary = hasIngredientData
        ? 'Vegan: Das Produkt ist als vegan gekennzeichnet und enthält keine tierischen Zutaten.'
        : 'Vegan: Das Produkt ist als vegan gekennzeichnet.';
    } else if (!hasIngredientData) {
      if (offVegan === 'yes') { verdict = 'vermutlich-vegan'; confidence = 60; summary = 'Vermutlich vegan laut Open-Food-Facts-Analyse, eine Zutatenliste liegt aber nicht vor.'; }
      else if (offVegan === 'maybe') { verdict = 'unklar'; confidence = 35; summary = 'Unklar: Es liegt keine Zutatenliste vor und Open Food Facts hält tierische Bestandteile für möglich.'; }
      else { verdict = 'unbekannt'; confidence = 0; summary = 'Keine Zutatenangaben vorhanden – eine Einschätzung ist nicht möglich.'; }
    } else if (highWarn.length) {
      verdict = 'unklar'; confidence = offVegan === 'yes' ? 50 : 45;
      summary = 'Unklar: ' + joinNames(highWarn) + ' kann tierischen Ursprungs sein – im Zweifel beim Hersteller nachfragen.';
    } else if (warns.length) {
      verdict = 'vermutlich-vegan';
      confidence = Math.max(55, 72 - 4 * (warns.length - 1)) + (offVegan === 'yes' ? 5 : 0);
      const named = ownWarns.length ? ownWarns : warns;
      summary = 'Vermutlich vegan: keine eindeutig tierischen Zutaten, aber ' + joinNames(named) + (named.length > 1 ? ' können' : ' kann') + ' in seltenen Fällen tierisch sein.';
    } else {
      verdict = 'vermutlich-vegan'; confidence = offVegan === 'yes' ? 90 : 85;
      summary = 'Vermutlich vegan: In der Zutatenliste wurden keine tierischen Bestandteile gefunden.';
    }

    // Präzisionsfermentierte (tierfreie) Tierproteine: höchstens "vermutlich vegan"
    const pfFindings = Array.from(acc.values()).filter((f) => f.pf);
    if (pfFindings.length && (verdict === 'vegan' || (verdict === 'vermutlich-vegan' && !highWarn.length))) {
      verdict = 'vermutlich-vegan';
      confidence = Math.min(confidence, 65);
      summary = 'Vermutlich vegan: ' + joinNames(pfFindings) + ' ist laut Angabe tierfrei fermentiert – je nach Definition vegan, das Allergen bleibt aber enthalten.';
    }

    const findings = Array.from(acc.values())
      .sort((a, b) => rank(b) - rank(a))
      .map((f) => {
        const o = { level: f.level, ingredient: f.ingredient, reason: f.reason, source: f.source };
        if (f.origin) o.origin = f.origin;
        return o;
      });
    return { verdict, confidence, summary, findings, traces };
  }

  function analyzeIngredientsText(text, lang) {
    const p = {};
    if (typeof text === 'string') {
      p.ingredients_text = text;
      if (typeof lang === 'string' && /^[a-z]{2}$/i.test(lang)) p['ingredients_text_' + lang.toLowerCase()] = text;
    }
    return analyzeProduct(p);
  }

  /** Herkunftsinfo für einen Zutatennamen (für UI-Tooltips) oder null. */
  function describeOrigin(name) {
    if (typeof name !== 'string' || !name.trim()) return null;
    const acc = new Map();
    scanText(name, acc, { noTraces: true });
    const best = Array.from(acc.values()).filter((f) => f.origin).sort((a, b) => rank(b) - rank(a))[0];
    if (best) return Object.assign({}, best.origin, { methods: best.origin.methods.slice() });
    // Fallback: direkter Treffer auf Eintragsnamen/-IDs
    const low = name.trim().toLowerCase();
    const e = ENTRIES.find((x) => x.id === low || x.name.toLowerCase() === low);
    return e ? makeOrigin(e.id, false) : null;
  }

  analyzeProduct.PATTERN_COUNT = PATTERN_COUNT;
  analyzeProduct.CODE_COUNT = CODE_COUNT;
  analyzeProduct.ENTRY_COUNT = ENTRIES.length;
  return { analyzeProduct, analyzeIngredientsText, describeOrigin };
})();

const VeganEngine = { analyzeProduct, analyzeIngredientsText, describeOrigin, VERSION: '1.0' }; if (typeof module!=='undefined') module.exports = VeganEngine; else window.VeganEngine = VeganEngine;
