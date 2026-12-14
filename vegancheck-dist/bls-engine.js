/*
 * bls-engine.js – Bundeslebensmittelschlüssel (BLS) 4.0 für VeganCheck.
 *
 * Datenquelle: Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0.
 * Karlsruhe. DOI 10.25826/Data20251217-134202-0. Lizenz CC BY 4.0 (https://blsdb.de).
 *
 * Daten: data/bls.json (+ data/bls-meta.json), erzeugt mit tools/build-bls.py.
 * Fehlt bls.json, werden SYNTHETISCHE Testdaten (data/bls.sample.json) geladen und
 * isSample() liefert true – die UI muss dann "Testdaten" anzeigen.
 *
 * Einträge nach dem Laden:
 *   { c: 'G620100', n: 'Karotte/Möhre, roh', g: 'Gemüse', p: 'roh' | null,
 *     v: 'vegan' | 'vegetarisch' | 'tierisch' | null,
 *     k: { 'energy-kcal': 39, proteins: 1, ..., 'vitamin-b12': 0, iron: 0.4 } }   // je 100 g, BLS-Einheiten
 *   (k-Schlüssel = Open-Food-Facts-Namen; Einheiten siehe nutrientLabels())
 */
(function () {
  'use strict';

  var DEFAULT_URL = 'data/bls.json';
  var DEFAULT_META_URL = 'data/bls-meta.json';
  var SAMPLE_URL = 'data/bls.sample.json';
  var SAMPLE_META_URL = 'data/bls-meta.sample.json';
  var CACHE_NAME = 'vegancheck-bls-v1';
  var SOURCE = { id: 'bls', name: 'Bundeslebensmittelschlüssel 4.0', url: 'https://blsdb.de' };
  var CITATION = 'Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0. Karlsruhe. ' +
    'DOI: 10.25826/Data20251217-134202-0. Lizenz: CC BY 4.0';

  // Kurzschlüssel (Spalten in bls.json) -> OFF-Schlüssel, Label, Einheit (Reihenfolge = Default, falls meta.cols fehlt)
  var COMPONENTS = [
    ['e', 'energy-kcal', 'Energie', 'kcal'],
    ['pr', 'proteins', 'Eiweiß', 'g'],
    ['f', 'fat', 'Fett', 'g'],
    ['fs', 'saturated-fat', 'davon gesättigte Fettsäuren', 'g'],
    ['ch', 'carbohydrates', 'Kohlenhydrate', 'g'],
    ['su', 'sugars', 'davon Zucker', 'g'],
    ['fi', 'fiber', 'Ballaststoffe', 'g'],
    ['sa', 'salt', 'Salz', 'g'],
    ['ca', 'calcium', 'Calcium', 'mg'],
    ['fe', 'iron', 'Eisen', 'mg'],
    ['zn', 'zinc', 'Zink', 'mg'],
    ['mg', 'magnesium', 'Magnesium', 'mg'],
    ['k', 'potassium', 'Kalium', 'mg'],
    ['i', 'iodine', 'Jod', 'µg'],
    ['fo', 'folates', 'Folat', 'µg'],
    ['c', 'vitamin-c', 'Vitamin C', 'mg'],
    ['ala', 'alpha-linolenic-acid', 'Alpha-Linolensäure (ALA, Omega-3)', 'g'],
    ['n3', 'omega-3-fat', 'Omega-3-Fettsäuren, gesamt', 'g'],
    ['fru', 'fructose', 'Fruktose', 'g'],
    ['b12', 'vitamin-b12', 'Vitamin B12', 'µg'],
    ['d', 'vitamin-d', 'Vitamin D', 'µg'],
    ['lac', 'lactose', 'Laktose', 'g'],
    ['chol', 'cholesterol', 'Cholesterin', 'mg'],
    ['sor', 'sorbitol', 'Sorbit', 'g'],
    ['epa', 'eicosapentaenoic-acid', 'EPA (Omega-3)', 'g'],
    ['dha', 'docosahexaenoic-acid', 'DHA (Omega-3)', 'g']
  ];
  var BY_SHORT = {};
  var LABELS = {};
  COMPONENTS.forEach(function (c) {
    BY_SHORT[c[0]] = c;
    LABELS[c[1]] = { label: c[2], unit: c[3], short: c[0] };
  });
  var UNIT_TO_G = { g: 1, mg: 1e-3, 'µg': 1e-6, kcal: 1 };

  // ------------------------------------------------------------------ Zustand
  var state = { data: null, byCode: null, meta: null, sample: false, promise: null, url: null };

  // ------------------------------------------------------------------ Normalisierung
  function norm(s) {
    s = String(s == null ? '' : s).toLowerCase()
      .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');
    if (s.normalize) s = s.normalize('NFD').replace(/[̀-ͯ]/g, '');
    return s;
  }
  function tokens(s) {
    return norm(s).split(/[^a-z0-9]+/).filter(Boolean);
  }
  var STOP = { mit: 1, und: 1, der: 1, die: 1, das: 1, in: 1, von: 1, im: 1, aus: 1, a: 1, la: 1, au: 1, de: 1, i: 1, tr: 1, mind: 1, max: 1, fett: 1 };
  var PREP_WORDS = /^(roh|gekocht|gedu?e?nstet|gedaempft|geschmort|gebraten|gegrillt|frittiert|gebacken|geroestet|getrocknet|tiefgefroren|konserve|abgetropft|gegart|pochiert|ohne|pfanne|ofen|zubereitet|gargezogen|pasteurisiert|ultrahocherhitzt)$/;

  // Deutsche/österreichische/schweizerische Synonyme (normalisiert). Jede Gruppe = gleichwertig.
  var SYNONYM_GROUPS = [
    ['moehre', 'karotte', 'mohrruebe', 'gelbe ruebe', 'ruebli'],
    ['kartoffel', 'erdapfel', 'erdaepfel', 'grumbeere'],
    ['quark', 'topfen', 'speisequark'],
    ['sahne', 'schlagobers', 'obers', 'rahm', 'schlagsahne'],
    ['broetchen', 'semmel', 'schrippe', 'weck', 'weckle', 'wecken', 'rundstueck', 'schrippen', 'semmeln'],
    ['tomate', 'paradeiser', 'paradiesapfel'],
    ['paprika', 'gemuesepaprika', 'paprikaschote', 'peperoni'],
    ['blumenkohl', 'karfiol'],
    ['aprikose', 'marille'],
    ['pflaume', 'zwetschge', 'zwetschke', 'zwetsche'],
    ['johannisbeere', 'ribisel', 'ribiseln'],
    ['meerrettich', 'kren'],
    ['gruene bohne', 'fisole', 'fisolen', 'bohne gruen'],
    ['rosenkohl', 'kohlsprossen'],
    ['feldsalat', 'vogerlsalat', 'nuesslisalat', 'rapunzel'],
    ['pfifferling', 'eierschwammerl', 'eierschwamm'],
    ['champignon', 'egerling', 'champignons'],
    ['aubergine', 'melanzani'],
    ['mais', 'kukuruz'],
    ['lauch', 'porree'],
    ['rote bete', 'rote ruebe', 'randen', 'rote beete'],
    ['hackfleisch', 'faschiertes', 'gehacktes', 'hack'],
    ['haehnchen', 'haehnchenfleisch', 'hendl', 'huhn', 'poulet'],
    ['quitte', 'quitten'],
    ['brot', 'laib'],
    ['pfannkuchen', 'palatschinke', 'eierkuchen'],
    ['krapfen', 'berliner', 'kreppel'],
    ['orange', 'apfelsine'],
    ['mandarine', 'clementine'],
    ['zucchini', 'zucchetti'],
    ['sellerie', 'zeller'],
    ['kichererbse', 'kichererbsen'],
    ['sojadrink', 'sojamilch'],
    ['haferdrink', 'hafermilch'],
    ['mandeldrink', 'mandelmilch'],
    ['reisdrink', 'reismilch'],
    ['nuss nougat creme', 'nutella', 'nougatcreme', 'schokocreme', 'schokoaufstrich'],
    ['erdnussbutter', 'erdnusscreme', 'erdnussmus'],
    ['joghurt', 'jogurt', 'yoghurt'],
    ['apfel', 'aepfel'],
    ['nudeln', 'teigwaren', 'pasta'],
    ['heidelbeere', 'blaubeere'],
    ['preiselbeere', 'cranberry'],
    ['rotkohl', 'blaukraut', 'rotkraut'],
    ['weisskohl', 'weisskraut', 'kraut'],
    ['wirsing', 'wirsingkohl', 'kohl'],
    ['rindfleisch', 'rind'],
    ['schweinefleisch', 'schwein'],
    ['ei', 'huehnerei', 'eier'],
    ['pils', 'pilsner', 'pilsener']
  ];
  var SYN = {};
  SYNONYM_GROUPS.forEach(function (grp) {
    grp.forEach(function (w) {
      var others = grp.filter(function (x) { return x !== w; });
      SYN[w] = (SYN[w] || []).concat(others);
    });
  });

  // ------------------------------------------------------------------ Laden
  function isNode() {
    return typeof window === 'undefined' && typeof process !== 'undefined' && !!(process.versions && process.versions.node);
  }
  function notFound(url) { var e = new Error('nicht gefunden: ' + url); e.notFound = true; return e; }

  function readLocal(url) {
    // Node (Tests): Pfad relativ zu dieser Datei
    var fs = require('fs');
    var path = require('path');
    var p = path.isAbsolute(url) ? url : path.join(__dirname, url);
    if (!fs.existsSync(p)) return Promise.reject(notFound(url));
    return Promise.resolve(JSON.parse(fs.readFileSync(p, 'utf8')));
  }

  function openCache() {
    try {
      if (typeof caches === 'undefined' || !caches.open) return Promise.resolve(null);
      return caches.open(CACHE_NAME).catch(function () { return null; });
    } catch (e) { return Promise.resolve(null); }
  }

  function absUrl(url) {
    try { return new URL(url, (typeof location !== 'undefined' && location.href) || 'http://localhost/').href; } catch (e) { return url; }
  }

  // Meta: Netzwerk zuerst (kleine Datei, zeigt neue Daten an), sonst Cache
  function fetchMeta(url, cache) {
    if (isNode()) return readLocal(url).catch(function () { return null; });
    if (!url) return Promise.resolve(null);
    var key = absUrl(url);
    return fetch(url, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw notFound(url);
      if (cache) { try { cache.put(key, r.clone()).catch(function () {}); } catch (e) { /* ignorieren */ } }
      return r.json();
    }).catch(function () {
      if (!cache) return null;
      return cache.match(key).then(function (r) { return r ? r.json() : null; }).catch(function () { return null; });
    });
  }

  // Daten: Cache zuerst (Schlüssel enthält meta.generated -> neue Version wird neu geladen)
  function fetchData(url, meta, cache) {
    if (isNode()) return readLocal(url);
    var key = absUrl(url) + '?v=' + encodeURIComponent((meta && meta.generated) || '0');
    var fromCache = cache ? cache.match(key).then(function (r) { return r ? r.json() : null; }).catch(function () { return null; }) : Promise.resolve(null);
    return fromCache.then(function (hit) {
      if (hit) return hit;
      return fetch(url).then(function (r) {
        if (r.status === 404) throw notFound(url);
        if (!r.ok) throw new Error('HTTP ' + r.status + ' für ' + url);
        if (cache) {
          try {
            cache.put(key, r.clone()).then(function () { return pruneCache(cache, url, key); }).catch(function () {});
          } catch (e) { /* Speicher voll o. Ä. – ohne Cache weiter */ }
        }
        return r.json();
      });
    });
  }

  function pruneCache(cache, url, keepKey) {
    var base = absUrl(url) + '?v=';
    return cache.keys().then(function (reqs) {
      return Promise.all(reqs.filter(function (req) {
        return req.url.indexOf(base) === 0 && req.url !== keepKey;
      }).map(function (req) { return cache.delete(req); }));
    }).catch(function () {});
  }

  function expand(rows, meta) {
    var cols = (meta && Array.isArray(meta.cols) && meta.cols.length) ? meta.cols : COMPONENTS.map(function (c) { return c[0]; });
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r || typeof r !== 'object' || !r.c || !r.n) continue;
      var k = {};
      if (Array.isArray(r.k)) {
        for (var j = 0; j < cols.length; j++) {
          var comp = BY_SHORT[cols[j]];
          if (!comp) continue;
          var v = j < r.k.length ? r.k[j] : 0;     // abgeschnittene Endpositionen = 0
          if (v === null || v === undefined) continue; // kein Wert im BLS
          k[comp[1]] = Number(v);
        }
      } else if (r.k && typeof r.k === 'object') {
        Object.keys(r.k).forEach(function (key) {
          var comp = BY_SHORT[key];
          var v = Number(r.k[key]);
          if (isFinite(v)) k[comp ? comp[1] : key] = v;
        });
      }
      var e = { c: String(r.c), n: String(r.n), g: r.g || null, p: r.p || null, v: r.v || null, k: k };
      Object.defineProperty(e, '_s', { value: indexEntry(e), enumerable: false });
      out.push(e);
    }
    return out;
  }

  function indexEntry(e) {
    var words = tokens(e.n);
    var core = words.filter(function (w) { return !STOP[w] && !PREP_WORDS.test(w) && !/^\d+$/.test(w); });
    return { norm: norm(e.n), joined: ' ' + words.join(' ') + ' ', words: words, core: core.length ? core : words, group: tokens(e.g || ''),
      dish: /^[DXY]/.test(e.c) };
  }

  function setData(rows, meta, sample) {
    state.data = expand(rows || [], meta);
    state.byCode = {};
    state.data.forEach(function (e) { state.byCode[e.c] = e; });
    state.meta = meta || null;
    state.sample = !!sample || !!(meta && meta.sample);
    return info();
  }

  function info() {
    return {
      count: state.data ? state.data.length : 0,
      sample: state.sample,
      meta: state.meta,
      citation: (state.meta && state.meta.citation) || CITATION
    };
  }

  /**
   * Lädt die BLS-Daten (lazy, einmalig). Fällt auf Testdaten zurück, wenn bls.json fehlt (404).
   * opts.data / opts.meta: Daten direkt übergeben (Tests). opts.sampleUrl / opts.sampleMetaUrl / opts.noFallback.
   */
  function load(url, metaUrl, opts) {
    url = url || DEFAULT_URL;
    metaUrl = metaUrl === undefined ? DEFAULT_META_URL : metaUrl;
    opts = opts || {};
    if (opts.data) {
      state.promise = Promise.resolve(setData(opts.data, opts.meta || null, opts.sample));
      state.url = url;
      return state.promise;
    }
    if (state.promise && state.url === url) return state.promise;
    state.url = url;
    var attempts = [{ url: url, meta: metaUrl, sample: false }];
    if (!opts.noFallback && url !== (opts.sampleUrl || SAMPLE_URL)) {
      attempts.push({ url: opts.sampleUrl || SAMPLE_URL, meta: opts.sampleMetaUrl || SAMPLE_META_URL, sample: true });
    }
    state.promise = openCache().then(function (cache) {
      var i = 0;
      function next(lastErr) {
        if (i >= attempts.length) throw lastErr || new Error('BLS-Daten nicht verfügbar');
        var a = attempts[i++];
        return fetchMeta(a.meta, cache).then(function (meta) {
          return fetchData(a.url, meta, cache).then(function (rows) {
            if (!Array.isArray(rows)) throw new Error('Ungültiges Datenformat: ' + a.url);
            return setData(rows, meta, a.sample);
          });
        }).catch(function (err) {
          if (err && err.notFound) return next(err);
          throw err;
        });
      }
      return next();
    }).catch(function (err) {
      state.promise = null; // erneuter Versuch möglich
      throw err;
    });
    return state.promise;
  }

  function isLoaded() { return !!state.data; }
  function isSample() { return !!state.sample; }
  function get(code) {
    if (!state.byCode || code == null) return null;
    return state.byCode[String(code).trim().toUpperCase()] || null;
  }
  function nutrientLabels() {
    var out = {};
    var comps = state.meta && state.meta.components;
    COMPONENTS.forEach(function (c) {
      var m = comps && comps[c[0]];
      out[c[1]] = { label: (m && m.label) || c[2], unit: (m && m.unit) || c[3], bls: (m && m.bls) || null };
    });
    return out;
  }

  // ------------------------------------------------------------------ Suche
  function lev(a, b, max) {
    // Damerau-Levenshtein (Vertauschung zählt 1), Abbruch über max
    if (Math.abs(a.length - b.length) > max) return max + 1;
    var prev2 = null, prev = [], cur, i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur = [i];
      var rowMin = i;
      for (j = 1; j <= b.length; j++) {
        var cost = a[i - 1] === b[j - 1] ? 0 : 1;
        var v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
        cur[j] = v;
        if (v < rowMin) rowMin = v;
      }
      if (rowMin > max) return max + 1;
      prev2 = prev; prev = cur;
    }
    return prev[b.length];
  }

  // Wie gut passt ein Suchwort zu einem Namenswort? 0 = gar nicht
  function wordScore(tok, word) {
    if (word === tok) return 10;
    if (tok.length >= 2 && word.indexOf(tok) === 0) return 8;
    if (word.length >= 4 && tok.indexOf(word) === 0 && tok.length - word.length <= 2) return 7; // Plural: möhren -> möhre
    if (tok.length >= 3 && word.indexOf(tok) > 0) return 5;                                    // Kompositum: gemüsepaprika
    if (tok.length >= 4) {
      var maxD = tok.length <= 6 ? 1 : 2;
      if (lev(tok, word, maxD) <= maxD) return 4;
      if (word.length > tok.length && lev(tok, word.slice(0, tok.length), maxD) <= maxD) return 3;
    }
    return 0;
  }

  function variants(tok) {
    var list = [{ t: tok, f: 1 }];
    var syn = SYN[tok];
    if (!syn) {
      // Plural/Flexion: möhren -> moehre, äpfel -> aepfel
      var stem = tok.replace(/(en|n|e|s)$/, '');
      Object.keys(SYN).some(function (w) {
        if (w.indexOf(' ') < 0 && w.length >= 4 && (w === stem || (tok.indexOf(w) === 0 && tok.length - w.length <= 2))) { syn = [w].concat(SYN[w]); return true; }
        return false;
      });
    }
    (syn || []).forEach(function (s) {
      // Mehrwort-Synonyme ("gelbe ruebe") gelten als Phrase im normalisierten Namen
      list.push({ t: s, f: 0.9 });
    });
    return list;
  }

  // Bestes (Variante, Namenswort)-Paar; Treffer auf dem ersten Namenswort zählt +3
  function scoreToken(vars, s) {
    var best = 0;
    for (var v = 0; v < vars.length; v++) {
      var t = vars[v].t;
      if (t.indexOf(' ') >= 0) {
        var pos = s.joined.indexOf(' ' + t + ' ');
        if (pos >= 0) { var ph = 9 * vars[v].f + (pos === 0 ? 3 : 0); if (ph > best) best = ph; }
        continue;
      }
      for (var w = 0; w < s.words.length; w++) {
        var ws = wordScore(t, s.words[w]);
        if (!ws) continue;
        var sc = ws * vars[v].f + (w === 0 ? 3 : 0);
        if (sc > best) best = sc;
      }
    }
    return best;
  }

  function prepMatch(e, prep) {
    if (!prep) return true;
    var list = Array.isArray(prep) ? prep : [prep];
    return list.some(function (p) {
      if (p === null || p === 'null' || p === '') return !e.p;
      return norm(e.p || '') === norm(p);
    });
  }

  /**
   * Tolerante Suche. opts: { limit=20, prep=null (String oder Array, 'null' = ohne Angabe) }
   * Gibt Einträge zurück (sortiert, beste zuerst).
   */
  function search(query, opts) {
    opts = opts || {};
    var limit = opts.limit > 0 ? opts.limit : 20;
    if (!state.data) return [];
    var qt = tokens(query).filter(function (t) { return !STOP[t]; });
    if (!qt.length) return [];
    var tv = qt.map(variants);
    var hits = [];
    for (var i = 0; i < state.data.length; i++) {
      var e = state.data[i];
      if (!prepMatch(e, opts.prep)) continue;
      var s = e._s, total = 0, ok = true;
      for (var q = 0; q < tv.length; q++) {
        var r = scoreToken(tv[q], s);
        if (!r) {
          // Fallback: Hauptgruppe ("obst", "gemüse")
          var gs = 0;
          for (var g = 0; g < s.group.length; g++) gs = Math.max(gs, wordScore(qt[q], s.group[g]) >= 8 ? 2 : 0);
          if (!gs) { ok = false; break; }
          total += gs;
          continue;
        }
        total += r;
      }
      if (!ok) continue;
      // kürzere, allgemeinere Namen leicht bevorzugen; Gerichte/Kuchen (D, X, Y) leicht nach hinten;
      // "roh" als Grundform minimal bevorzugt
      var sc = total - s.norm.length * 0.02 - (s.dish ? 1.5 : 0) + (e.p === 'roh' ? 0.3 : 0);
      hits.push({ e: e, s: sc });
    }
    hits.sort(function (a, b) { return b.s - a.s || a.e.n.length - b.e.n.length || (a.e.c < b.e.c ? -1 : 1); });
    return hits.slice(0, limit).map(function (h) { return h.e; });
  }

  // ------------------------------------------------------------------ OFF-Brücke
  function offNutriments(k) {
    var n = {};
    Object.keys(k || {}).forEach(function (key) {
      var v = Number(k[key]);
      if (!isFinite(v)) return;
      var lab = LABELS[key];
      var unit = lab ? lab.unit : 'g';
      var f = UNIT_TO_G[unit] || 1;
      n[key + '_100g'] = round(v * f, 9);
      n[key + '_value'] = v;
      n[key + '_unit'] = unit;
      n[key] = round(v * f, 9);
    });
    if (k && isFinite(k['energy-kcal'])) {
      n.energy_100g = Math.round(k['energy-kcal'] * 4.184);
      n.energy_unit = 'kJ';
      n['energy-kj_100g'] = n.energy_100g;
    }
    if (k && isFinite(k.salt)) n.sodium_100g = round(k.salt / 2.5, 6);
    return n;
  }

  function round(v, d) { var f = Math.pow(10, d); return Math.round(v * f) / f; }

  var PREP_CATEGORY = {
    gekocht: 'en:cooked-foods', 'gedünstet': 'en:cooked-foods', 'gedämpft': 'en:cooked-foods',
    geschmort: 'en:cooked-foods', gegart: 'en:cooked-foods', zubereitet: 'en:cooked-foods',
    gebraten: 'en:fried-foods', frittiert: 'en:fried-foods', gebacken: 'en:baked-foods',
    'geröstet': 'en:roasted-foods', gegrillt: 'en:grilled-foods', konserviert: 'en:canned-foods',
    erhitzt: 'en:pasteurized-foods', 'geräuchert': 'en:smoked-foods', tiefgefroren: 'en:frozen-foods'
  };

  function categoriesFor(e) {
    var cats = [];
    var grp = (e.c || '?').charAt(0);
    var n = norm(e.n);
    var plantDrink = /(hafer|soja|mandel|reis|kokos|erbsen|dinkel|cashew)(drink|milch)/.test(n);
    if (grp === 'F') cats.push('en:fruits');
    if (grp === 'G' || grp === 'K') cats.push('en:vegetables');
    if (plantDrink) cats.push('en:plant-based-milk-alternatives', 'en:beverages');
    else if (grp === 'N' || grp === 'P' || /saft|nektar|getraenk|(^|[^a-z])tee([^a-z]|$)|kaffee/.test(n)) cats.push('en:beverages');
    if (e.p === 'roh') {
      cats.push(grp === 'F' ? 'en:fresh-fruits' : (grp === 'G' || grp === 'K') ? 'en:fresh-vegetables' : 'en:raw-foods');
    } else if (e.p === 'getrocknet') {
      cats.push(grp === 'F' ? 'en:dried-fruits' : 'en:dried-foods');
    } else if (e.p && PREP_CATEGORY[e.p]) {
      cats.push(PREP_CATEGORY[e.p]);
    }
    return cats;
  }

  /**
   * BLS-Eintrag -> Open-Food-Facts-ähnliches Produkt, damit HealthEngine/VeganEngine
   * wiederverwendet werden können. Nährwerte wie bei OFF: *_100g in g (mg/µg umgerechnet),
   * *_value/*_unit in BLS-Einheit.
   */
  function toOffLikeProduct(entry) {
    var e = typeof entry === 'string' ? get(entry) : entry;
    if (!e || !e.n) return null;
    return {
      code: 'bls-' + e.c,
      product_name: e.n,
      product_name_de: e.n,
      generic_name_de: e.g || '',
      brands: '',
      lang: 'de',
      categories_tags: categoriesFor(e),
      ingredients_text: e.n,
      ingredients_text_de: e.n,
      nutrition_data_per: '100g',
      nutriments: offNutriments(e.k),
      _bls_prep: e.p || null,
      _bls: { code: e.c, group: e.g || null, prep: e.p || null, vegan: e.v || null, sample: state.sample },
      _source: { id: SOURCE.id, name: SOURCE.name, url: SOURCE.url, sample: state.sample, citation: info().citation }
    };
  }

  // ------------------------------------------------------------------ Produktvergleich
  // OFF-Kategorie (ohne Sprachpräfix) -> BLS-Suchbegriff. Spezifische Kategorien zuerst prüfen.
  var CATEGORY_MAP = [
    // Pflanzliche Alternativen zuerst – sonst trifft /salamis?/ auch "salami-substitutes"
    [/(salami|sausage|cold-cut|ham|meat)[a-z-]*(substitutes|alternatives|analogues)/, 'veganer aufschnitt'],
    [/cheese-(substitutes|alternatives|analogues)|vegan-cheeses|plant-based-cheeses/, 'kaesealternative vegan'],
    [/hazelnut-spreads?|cocoa-and-hazelnuts-spreads?|chocolate-spreads?|nut-nougat/, 'nuss nougat creme'],
    [/peanut-butters?/, 'erdnussbutter'],
    [/fruit-yogh?urts?/, 'joghurt fruchtzubereitung'],
    [/plain-yogh?urts?|natural-yogh?urts?/, 'joghurt natur'],
    [/(^|-)yogh?urts?$/, 'joghurt'],
    [/oat-based-drinks|oat-drinks|oat-milks/, 'haferdrink'],
    [/soy-milks|soya-milks|soy-based-drinks|soy-drinks/, 'sojadrink'],
    [/almond-milks|almond-based-drinks|almond-drinks/, 'mandeldrink'],
    [/rice-milks|rice-drinks/, 'reisdrink'],
    [/whole-milks/, 'vollmilch'],
    [/semi-skimmed-milks/, 'milch fettarm'],
    [/(^|-)milks$/, 'milch'],
    [/tofus?$/, 'tofu'],
    [/hummus/, 'hummus'],
    [/(^|-)quarks?$|fromage-blanc/, 'speisequark'],
    [/mozzarella/, 'mozzarella'],
    [/goudas?$/, 'gouda'],
    [/(^|-)cheeses$/, 'kaese'],
    [/(^|-)creams$|whipping-creams/, 'schlagsahne'],
    [/(^|-)butters$/, 'butter'],
    [/margarines?/, 'margarine'],
    [/rapeseed-oils?|canola-oils?/, 'rapsoel'],
    [/olive-oils?/, 'olivenoel'],
    [/sunflower-oils?/, 'sonnenblumenoel'],
    [/(^|-)eggs$/, 'huehnerei'],
    [/salmons?/, 'lachs'],
    [/tunas?/, 'thunfisch'],
    [/salamis?/, 'salami'],
    [/hams?$/, 'schinken'],
    [/dark-chocolates?/, 'zartbitterschokolade'],
    [/milk-chocolates?/, 'vollmilchschokolade'],
    [/white-chocolates?/, 'schokolade weiss'],
    [/(^|-)chocolates$/, 'schokolade'],
    [/gumm(y|ies)|jelly-candies|fruit-gums/, 'fruchtgummi'],
    [/crisps|potato-chips/, 'kartoffelchips'],
    [/ketchups?/, 'tomatenketchup'],
    [/orange-juices?/, 'orangensaft'],
    [/apple-juices?/, 'apfelsaft'],
    [/colas?$/, 'cola'],
    [/pilsners?$|pils$/, 'pilsner bier'],
    [/(^|-)beers$/, 'pilsner bier'], // häufigstes Bier; 'bier' allein liefert 'Bier mit Sekt' zuerst
    [/red-wines/, 'rotwein'],
    [/white-wines/, 'weisswein'],
    [/ice-creams?/, 'speiseeis'],
    [/rolled-oats|oat-flakes/, 'hafer flocken'],
    [/mueslis?|granolas?/, 'muesli'],
    [/croissants?/, 'croissant'],
    [/rye-breads?/, 'roggenbrot'],
    [/wholemeal-breads?|whole-grain-breads?/, 'vollkornbrot'],
    [/toasts?$|sandwich-breads|sliced-breads|toast-breads/, 'weizentoastbrot'],
    [/(^|-)breads$/, 'brot'],
    [/biscuits|cookies/, 'kekse'],
    [/pastas?$|spaghetti|noodles/, 'teigwaren'],
    [/(^|-)rices$/, 'reis'],
    [/honeys?$/, 'honig'],
    [/jams?$|fruit-spreads|marmalades?/, 'konfituere'],
    [/apple-?sauces?|apple-compotes?/, 'apfelmus'],
    [/(^|-)sugars$/, 'zucker'],
    [/wheat-flours?/, 'weizenmehl'],
    [/lentils/, 'linsen'],
    [/chickpeas/, 'kichererbse'],
    [/peanuts/, 'erdnuss'],
    [/hazelnuts$/, 'haselnuss'],
    [/almonds$/, 'mandel'],
    [/walnuts$/, 'walnuss'],
    [/(^|-)apples$/, 'apfel'],
    [/bananas$/, 'banane'],
    [/carrots$/, 'karotte'],
    [/potatoes$/, 'kartoffel'],
    [/tomatoes$/, 'tomate'],
    [/spinachs?$/, 'spinat']
  ];
  var COMPARE_KEYS = ['energy-kcal', 'fat', 'saturated-fat', 'carbohydrates', 'sugars', 'fiber', 'proteins', 'salt',
    'calcium', 'iron', 'zinc', 'iodine', 'vitamin-b12', 'vitamin-d', 'potassium', 'magnesium', 'vitamin-c', 'folates', 'omega-3-fat'];
  var NAME_STOP = { bio: 1, organic: 1, natur: 1, classic: 1, original: 1, premium: 1, fein: 1, feine: 1, extra: 1, light: 1, das: 1, die: 1, der: 1, mit: 1, und: 1, von: 1, aus: 1, ja: 1, gut: 1, guenstig: 1 };

  function productValue(n, key) {
    if (!n) return null;
    var lab = LABELS[key];
    if (key === 'energy-kcal') {
      var kc = num(n['energy-kcal_100g']);
      if (kc !== null) return kc;
      var kj = num(n['energy-kj_100g']);
      if (kj === null && num(n.energy_100g) !== null && (!n.energy_unit || /kj/i.test(n.energy_unit))) kj = num(n.energy_100g);
      return kj !== null ? Math.round(kj / 4.184) : null;
    }
    var offKey = key === 'folates' && n['folates_100g'] == null ? 'vitamin-b9' : key;
    var v = num(n[offKey + '_100g']);
    if (v === null && key === 'salt' && num(n.sodium_100g) !== null) v = num(n.sodium_100g) * 2.5;
    if (v === null) return null;
    var f = lab ? (UNIT_TO_G[lab.unit] || 1) : 1;
    return v / f; // OFF speichert *_100g in g -> zurück in BLS-Einheit
  }
  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    var n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
    return isFinite(n) ? n : null;
  }
  function fmtNum(v) {
    var a = Math.abs(v);
    var d = a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 1 : 2;
    return String(round(v, d)).replace('.', ',');
  }

  function nameScore(ptoks, e) {
    if (!ptoks.length) return 0;
    var s = e._s, mp = 0, me = 0;
    ptoks.forEach(function (t) {
      var vars = variants(t);
      var hit = s.words.some(function (w) {
        return vars.some(function (v) {
          if (v.t.indexOf(' ') >= 0) return s.joined.indexOf(' ' + v.t + ' ') >= 0;
          var ws = wordScore(v.t, w);
          return ws >= 7 || ws === 4 || (w.length >= 5 && v.t.indexOf(w) >= 0); // auch "fruchtjoghurt" ⊃ "joghurt"
        });
      });
      if (hit) mp++;
    });
    s.core.forEach(function (w) {
      var hit = ptoks.some(function (t) {
        return variants(t).some(function (v) {
          if (v.t.indexOf(' ') >= 0) return v.t.split(' ').indexOf(w) >= 0;
          var ws = wordScore(v.t, w);
          return ws >= 7 || ws === 4 || (w.length >= 5 && v.t.indexOf(w) >= 0);
        });
      });
      if (hit) me++;
    });
    if (!mp) return 0;
    return 0.55 * (mp / ptoks.length) + 0.45 * (me / s.core.length);
  }

  /**
   * Sucht den ähnlichsten BLS-Eintrag zu einem Open-Food-Facts-Produkt.
   * Rückgabe null (kein ausreichend ähnlicher Eintrag) oder
   * { entry, score, diffs:[{key,label,product,bls,unit,pct,text}], filled:[{key,label,bls,unit,note}],
   *   summary:[String], note, sample }
   */
  // Varianten-Wörter im BLS-Namen, die nur passen, wenn das Produkt sie auch trägt
  var MODIFIERS = ['zuckerfrei', 'glutenfrei', 'laktosefrei', 'energiereduziert', 'kohlenhydratreduziert', 'fettreduziert',
    'alkoholfrei', 'diaet', 'gesuesst', 'aromatisiert', 'getoastet', 'sekt', 'konserve', 'cola', 'limonade'];
  function compareToProduct(product, opts) {
    opts = opts || {};
    if (!state.data || !product || typeof product !== 'object') return null;
    // Kosmetik, Tierfutter usw. (Open Beauty/Pet Food Facts) nie mit Lebensmitteln vergleichen
    if (product.product_type && product.product_type !== 'food') return null;
    var threshold = opts.threshold || 0.5;
    var name = String(product.product_name_de || product.product_name || product.product_name_en || '');
    var cats = (Array.isArray(product.categories_tags) ? product.categories_tags : [])
      .filter(function (c) { return typeof c === 'string'; })
      .map(function (c) { return c.toLowerCase().replace(/^[a-z]{2,3}:/, ''); });

    var cand = {}; // code -> {e, cat, name}
    function add(e, field, val) {
      var c = cand[e.c] || (cand[e.c] = { e: e, cat: 0, name: 0 });
      if (val > c[field]) c[field] = val;
    }

    // 1) Kategorien (OFF: allgemein -> spezifisch, daher von hinten)
    var spec = 0, seenTerms = {};
    for (var i = cats.length - 1; i >= 0; i--) {
      for (var m = 0; m < CATEGORY_MAP.length; m++) {
        if (!CATEGORY_MAP[m][0].test(cats[i])) continue;
        var term = CATEGORY_MAP[m][1];
        if (seenTerms[term]) break;
        seenTerms[term] = 1;
        var res = search(term, { limit: 8 });
        for (var r = 0; r < res.length; r++) add(res[r], 'cat', Math.max(0, 0.85 - 0.04 * r - 0.05 * spec));
        spec++;
        break;
      }
    }

    // 2) Produktname
    var ptoks = tokens(name).filter(function (t) { return t.length >= 3 && !STOP[t] && !NAME_STOP[t] && !/^\d/.test(t); });
    if (ptoks.length) {
      for (var j = 0; j < state.data.length; j++) {
        var ns = nameScore(ptoks, state.data[j]);
        if (ns > 0.3) add(state.data[j], 'name', ns);
      }
    }

    var pn = product.nutriments || {};
    var pk = productValue(pn, 'energy-kcal');
    var pSug = productValue(pn, 'sugars'), pFat = productValue(pn, 'fat');
    var pNameNorm = ' ' + tokens(name).join(' ') + ' ' + cats.join(' ').replace(/-/g, ' ') + ' ';
    var lbls = (Array.isArray(product.labels_tags) ? product.labels_tags : []).join(' ');
    var plantProduct = /(^|:)vegan\b/.test(lbls) || cats.some(function (c) { return /substitutes|alternatives|analogues|plant-based-(milk|beverages|yogh?urts|cheeses)/.test(c); });
    var best = null;
    Object.keys(cand).forEach(function (code) {
      var c = cand[code];
      var sc = Math.max(c.cat, c.name) + 0.15 * Math.min(c.cat, c.name);
      // Variante (z. B. "zuckerfrei", "mit Sekt"), die das Produkt nicht trägt → abwerten
      var en = ' ' + tokens(c.e.n).join(' ') + ' ';
      MODIFIERS.forEach(function (m) {
        if (en.indexOf(' ' + m + ' ') >= 0 && pNameNorm.indexOf(m) < 0) sc -= 0.15;
      });
      // Nährwertprofil grob unplausibel (z. B. 46 g vs. 0,1 g Zucker) → abwerten
      var bs = c.e.k.sugars, bf = c.e.k.fat;
      if (pSug !== null && bs != null && Math.abs(pSug - bs) > 15) sc *= 0.8;
      if (pFat !== null && bf != null && Math.abs(pFat - bf) > 15) sc *= 0.85;
      // Vegane Produkte nicht mit tierischen Lebensmitteln vergleichen
      if (plantProduct && (c.e.v === 'tierisch' || c.e.v === 'vegetarisch')) sc *= 0.6;
      var bk = c.e.k['energy-kcal'];
      if (pk !== null && bk != null && Math.max(pk, bk) > 0) {
        var ratio = Math.abs(pk - bk) / Math.max(pk, bk);
        if (ratio > 0.5) sc *= 0.75;
        else if (ratio < 0.15) sc += 0.03;
      }
      sc = Math.min(1, sc);
      if (!best || sc > best.s || (sc === best.s && c.e.n.length < best.e.n.length)) best = { e: c.e, s: sc };
    });
    if (!best || best.s < threshold) return null;

    var e = best.e;
    var diffs = [], filled = [], summary = [];
    var catLabel = e.n;
    COMPARE_KEYS.forEach(function (key) {
      var lab = LABELS[key];
      var bv = e.k[key];
      if (bv == null) return;
      var pv = productValue(pn, key);
      if (pv === null) {
        filled.push({ key: key, label: lab.label, bls: bv, unit: lab.unit, note: 'Durchschnittswert BLS, nicht dieses Produkt' });
        return;
      }
      var pct = bv > 0 ? Math.round((pv - bv) / bv * 100) : null;
      var text = null;
      // Winzige absolute Unterschiede (0,01 vs. 0,002 g Salz = "+400 %") nicht als Unterschied melden
      var minAbs = { 'energy-kcal': 10, salt: 0.1 }[key] || (['fat', 'saturated-fat', 'carbohydrates', 'sugars', 'fiber', 'proteins'].indexOf(key) >= 0 ? 0.5 : 0);
      if (pct !== null && Math.abs(pct) >= 10 && Math.abs(pv - bv) >= minAbs) {
        text = 'Dieses Produkt hat ' + Math.abs(pct) + ' % ' + (pct > 0 ? 'mehr' : 'weniger') + ' ' + lab.label.replace(/^davon /, '') +
          ' als der Durchschnitt für „' + catLabel + '“ (BLS).';
        if (['energy-kcal', 'fat', 'saturated-fat', 'sugars', 'salt', 'proteins', 'fiber'].indexOf(key) >= 0) summary.push(text);
      }
      diffs.push({ key: key, label: lab.label, product: round(pv, 3), bls: bv, unit: lab.unit, pct: pct, text: text });
    });
    // weitere BLS-Werte (Mikronährstoffe) als Ergänzung
    Object.keys(e.k).forEach(function (key) {
      if (COMPARE_KEYS.indexOf(key) >= 0) return;
      var lab = LABELS[key] || { label: key, unit: '' };
      if (productValue(pn, key) === null) filled.push({ key: key, label: lab.label, bls: e.k[key], unit: lab.unit, note: 'Durchschnittswert BLS, nicht dieses Produkt' });
    });

    var note = 'Vergleich mit dem BLS-Durchschnittswert für „' + e.n + '“ (' + (state.meta && state.meta.citation || CITATION) + '). ' +
      'Ergänzte Werte sind Durchschnittswerte aus dem BLS, nicht die Werte dieses Produkts.' +
      (state.sample ? ' ACHTUNG: Testdaten, keine echten BLS-Werte.' : '');
    return { entry: e, score: round(best.s, 2), diffs: diffs, filled: filled, summary: summary, note: note, sample: state.sample };
  }

  // ------------------------------------------------------------------ Export
  var BLSEngine = {
    load: load, search: search, get: get, compareToProduct: compareToProduct, nutrientLabels: nutrientLabels,
    isLoaded: isLoaded, isSample: isSample, toOffLikeProduct: toOffLikeProduct,
    info: info, normalize: norm, CITATION: CITATION, SOURCE: SOURCE
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = BLSEngine; else window.BLSEngine = BLSEngine;
})();
