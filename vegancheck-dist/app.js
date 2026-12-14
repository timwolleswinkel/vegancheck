/*
 * VeganCheck – App-Logik (Oberfläche, Scanner, Datenabruf, Verlauf)
 * Die Vegan-Analyse kommt aus vegan-engine.js (window.VeganEngine).
 * Fremddaten werden ausschließlich per textContent / DOM-Knoten ausgegeben.
 */
(function () {
  'use strict';

  var APP_VERSION = '1.6.0';
  var ZXING_URL = 'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js';
  var OFF_FIELDS = [
    'code', 'product_name', 'product_name_de', 'generic_name', 'brands',
    'image_front_small_url', 'image_front_url',
    'ingredients_text', 'ingredients_text_de', 'ingredients_text_en', 'ingredients',
    'ingredients_analysis_tags', 'labels_tags', 'allergens_tags', 'traces_tags',
    'additives_tags', 'categories_tags', 'nutriscore_grade', 'lang',
    'nutriments', 'nutrient_levels', 'nutrition_grades', 'nova_group', 'serving_size', 'quantity'
  ].join(',');
  var SOURCES = [
    { id: 'off', name: 'Open Food Facts', api: 'https://world.openfoodfacts.org', web: 'https://world.openfoodfacts.org' },
    { id: 'obf', name: 'Open Beauty Facts', api: 'https://world.openbeautyfacts.org', web: 'https://world.openbeautyfacts.org' }
  ];
  var FETCH_TIMEOUT = 10000;
  var HISTORY_MAX = 100;
  var CACHE_MAX = 150;
  var CACHE_TTL = 1000 * 60 * 60 * 24 * 7; // 7 Tage: danach bei Online-Zugriff neu laden
  var LS = {
    history: 'vc.history.v1',
    cache: 'vc.cache.v1',
    camOk: 'vc.camera.ok',
    profile: 'vc.profile',
    usdaKey: 'vc.usdaKey',
    settings: 'vc.settings',
    own: 'vc.own.v1'
  };

  var VERDICTS = {
    'vegan':            { label: 'Vegan',            kicker: 'Unser Urteil', icon: 'i-check',    short: 'Vegan' },
    'vermutlich-vegan': { label: 'Vermutlich vegan', kicker: 'Unser Urteil', icon: 'i-check',    short: 'Vermutlich vegan' },
    'unklar':           { label: 'Unklar',           kicker: 'Bitte prüfen', icon: 'i-question', short: 'Unklar' },
    'nicht-vegan':      { label: 'Nicht vegan',      kicker: 'Unser Urteil', icon: 'i-x',        short: 'Nicht vegan' },
    'unbekannt':        { label: 'Unbekannt',        kicker: 'Keine Daten',  icon: 'i-question', short: 'Unbekannt' }
  };
  var VERDICT_COLORS = {
    'vegan': 'var(--v-vegan)', 'vermutlich-vegan': 'var(--v-likely)', 'unklar': 'var(--v-unclear)',
    'nicht-vegan': 'var(--v-bad)', 'unbekannt': 'var(--v-unknown)'
  };
  var LEVEL_RANK = { bad: 4, warn: 3, good: 2, info: 1 };
  var HEALTH = {
    ok:        { label: 'Unbedenklich', icon: 'i-check',    color: 'var(--v-vegan)' },
    vorsicht:  { label: 'Vorsicht',     icon: 'i-alert',    color: 'var(--v-unclear)' },
    meiden:    { label: 'Meiden',       icon: 'i-x',        color: 'var(--v-bad)' },
    unbekannt: { label: 'Unbekannt',    icon: 'i-question', color: 'var(--v-unknown)' }
  };
  var TYPE_LABEL = { allergie: 'Allergie', unvertraeglichkeit: 'Unverträglichkeit' };
  var REACTS_LABEL = { 'roh': 'Nur roh', 'roh-und-gekocht': 'Roh und gekocht', 'unbekannt': 'Weiß nicht' };
  var REACTS_CHIP = { 'roh': 'reagierst nur roh', 'roh-und-gekocht': 'roh & gekocht relevant', 'unbekannt': 'roh/gekocht: unklar' };
  var SEVERITY_LABEL = { leicht: 'Leicht', mittel: 'Mittel', schwer: 'Schwer' };
  var GROUPS = [
    { id: 'eu14', title: '14 Hauptallergene' },
    { id: 'obst-gemuese', title: 'Obst & Gemüse / Kreuzallergien' },
    { id: 'unvertraeglichkeit', title: 'Unverträglichkeiten' }
  ];
  var PROCESSING_LABEL = {
    erhitzt: 'Vermutlich erhitzt', roh: 'Vermutlich roh', gemischt: 'Teils roh, teils erhitzt', unklar: 'Verarbeitung unklar'
  };

  // ---------------------------------------------------------------------------
  // Hilfsfunktionen
  // ---------------------------------------------------------------------------
  function $(id) { return document.getElementById(id); }

  /** Element bauen. Text-Kinder werden als Textknoten eingefügt (sicher). */
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v == null || v === false) return;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : String(v));
      });
    }
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, child) {
    if (child == null || child === false) return;
    if (Array.isArray(child)) { child.forEach(function (c) { append(el, c); }); return; }
    el.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
  var SVG_NS = 'http://www.w3.org/2000/svg';
  function icon(id, cls) {
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    if (cls) svg.setAttribute('class', cls);
    var use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', '#' + id);
    svg.appendChild(use);
    return svg;
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
  function str(v) { return typeof v === 'string' ? v.trim() : (v == null ? '' : String(v).trim()); }

  /** Nur http(s)-Bild-URLs von bekannten Hosts zulassen. */
  function safeImageUrl(u) {
    u = str(u);
    if (!u) return '';
    try {
      var url = new URL(u);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
      url.protocol = 'https:';
      return url.href;
    } catch (e) { return ''; }
  }

  function lsGet(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function lsSet(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { return false; }
  }

  var toastTimer;
  function toast(msg, ms) {
    var t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, ms || 2600);
  }

  function formatDate(ts) {
    var d = new Date(ts);
    var now = new Date();
    var time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    var startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (ts >= startToday) return 'Heute, ' + time;
    if (ts >= startToday - 86400000) return 'Gestern, ' + time;
    return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });
  }

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // ---------------------------------------------------------------------------
  // Barcode-Prüfziffern
  // ---------------------------------------------------------------------------
  function gtinCheckOk(code) {
    // Gilt für EAN-8, UPC-A (12), EAN-13, GTIN-14
    if (!/^\d+$/.test(code)) return false;
    var sum = 0;
    var len = code.length;
    for (var i = 0; i < len - 1; i++) {
      var d = code.charCodeAt(len - 2 - i) - 48;
      sum += d * (i % 2 === 0 ? 3 : 1);
    }
    return (10 - (sum % 10)) % 10 === code.charCodeAt(len - 1) - 48;
  }

  /** UPC-E (8-stellig, inkl. Zahlensystem + Prüfziffer) → UPC-A (12) */
  function upcEtoA(e) {
    if (!/^[01]\d{7}$/.test(e)) return null;
    var ns = e[0], d = e.slice(1, 7), check = e[7], m;
    var last = d[5];
    if (last <= '2') m = d[0] + d[1] + last + '0000' + d[2] + d[3] + d[4];
    else if (last === '3') m = d[0] + d[1] + d[2] + '00000' + d[3] + d[4];
    else if (last === '4') m = d[0] + d[1] + d[2] + d[3] + '00000' + d[4];
    else m = d[0] + d[1] + d[2] + d[3] + d[4] + '0000' + last;
    return ns + m + check;
  }

  /**
   * Prüft und normalisiert einen gelesenen Code.
   * format: 'ean_13' | 'ean_8' | 'upc_a' | 'upc_e' | undefined (manuell)
   * Rückgabe: { code } (normalisiert, für OFF) oder { error }
   */
  function normalizeBarcode(raw, format) {
    var code = str(raw).replace(/[\s-]/g, '');
    if (!/^\d+$/.test(code)) return { error: 'Bitte nur Ziffern eingeben.' };
    format = (format || '').toLowerCase();

    if (format === 'upc_e' || (!format && code.length === 8 && !gtinCheckOk(code))) {
      var a = upcEtoA(code.length === 6 ? '0' + code : code);
      if (a && gtinCheckOk(a)) return { code: '0' + a };
      if (format === 'upc_e') return { error: 'Prüfziffer ungültig.' };
    }
    if (code.length === 8 || code.length === 13 || code.length === 14) {
      if (!gtinCheckOk(code)) return { error: 'Die Prüfziffer passt nicht – bitte Nummer kontrollieren.' };
      if (code.length === 14 && code[0] === '0') code = code.slice(1);
      return { code: code };
    }
    if (code.length === 12) {
      if (!gtinCheckOk(code)) return { error: 'Die Prüfziffer passt nicht – bitte Nummer kontrollieren.' };
      return { code: '0' + code }; // UPC-A → EAN-13
    }
    return { error: 'Ein Barcode hat 8, 12 oder 13 Ziffern.' };
  }

  // ---------------------------------------------------------------------------
  // Speicher: Produkt-Cache + Verlauf
  // ---------------------------------------------------------------------------
  // Dauerhafter interner Speicher für selbst erfasste Zutatenlisten (abgetippt oder per Foto).
  // Getrennt vom Produkt-Cache: wird nie automatisch gekürzt oder geleert – nur der Nutzer löscht.
  var OwnStore = {
    data: null,
    load: function () {
      var d = lsGet(LS.own, {});
      this.data = d && typeof d === 'object' && !Array.isArray(d) ? d : {};
    },
    get: function (code) { if (!this.data) this.load(); return this.data[code] || null; },
    all: function () {
      if (!this.data) this.load();
      var d = this.data;
      return Object.keys(d).map(function (c) { return Object.assign({ code: c }, d[c]); })
        .sort(function (a, b) { return (b.savedAt || 0) - (a.savedAt || 0); });
    },
    count: function () { if (!this.data) this.load(); return Object.keys(this.data).length; },
    set: function (code, rec) {
      if (!this.data) this.load();
      var prev = this.data[code] || {};
      this.data[code] = {
        text: str(rec.text).slice(0, 5000),
        source: rec.source === 'ocr' ? 'ocr' : 'manual',
        name: str(rec.name) || prev.name || '',
        brand: str(rec.brand) || prev.brand || '',
        image: /^https:\/\//.test(str(rec.image)) ? str(rec.image) : (prev.image || ''),
        savedAt: rec.savedAt || Date.now()
      };
      var ok = lsSet(LS.own, this.data);
      if (!ok) toast('Speicher voll – eigene Zutaten konnten nicht dauerhaft gesichert werden');
      // Browser bitten, die Daten nicht bei Speicherknappheit zu löschen (Android/Chrome; iOS ignoriert es)
      try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* egal */ }
      return ok;
    },
    remove: function (code) {
      if (!this.data) this.load();
      delete this.data[code];
      lsSet(LS.own, this.data);
    },
    exportText: function () {
      return JSON.stringify({ app: 'VeganCheck', typ: 'eigene-zutaten', version: 1, exportiert: new Date().toISOString(), eintraege: this.all() });
    },
    /** Führt einen Export zusammen; bei gleichem Barcode gewinnt der neuere Eintrag. → Anzahl übernommen */
    importText: function (txt) {
      var obj = JSON.parse(txt);
      var list = obj && Array.isArray(obj.eintraege) ? obj.eintraege : null;
      if (!list || obj.typ !== 'eigene-zutaten') throw new Error('Das ist kein VeganCheck-Export eigener Zutaten.');
      if (!this.data) this.load();
      var n = 0, self = this;
      list.forEach(function (r) {
        var code = str(r && r.code);
        if (!/^\d{6,14}$/.test(code) || str(r.text).length < 3) return;
        var cur = self.data[code];
        if (cur && (cur.savedAt || 0) >= (Number(r.savedAt) || 0)) return;
        self.data[code] = {
          text: str(r.text).slice(0, 5000), source: r.source === 'ocr' ? 'ocr' : 'manual',
          name: str(r.name).slice(0, 200), brand: str(r.brand).slice(0, 200),
          image: /^https:\/\//.test(str(r.image)) ? str(r.image) : '', savedAt: Number(r.savedAt) || Date.now()
        };
        n++;
      });
      lsSet(LS.own, this.data);
      return n;
    }
  };

  var Store = {
    cache: null,
    history: null,

    load: function () {
      this.cache = lsGet(LS.cache, {}) || {};
      var hist = lsGet(LS.history, []);
      this.history = Array.isArray(hist) ? hist : [];
    },
    /** Cache-Eintrag, überlagert mit dauerhaft gespeicherten eigenen Zutaten (OwnStore). */
    getEntry: function (code) {
      var e = this.cache[code] || null;
      var o = OwnStore.get(code);
      if (!o) return e;
      var base = e || (o.name || o.brand
        ? { status: 'found', source: null, product: { code: code, product_name: o.name || '', brands: o.brand || '', image_front_small_url: o.image || '' }, fetchedAt: 0 }
        : { status: 'missing', source: null, product: null, fetchedAt: 0 });
      return Object.assign({}, base, { manualText: o.text, manualSource: o.source });
    },

    /** entry: { status:'found'|'missing', source, product, fetchedAt, manualText? } */
    putEntry: function (code, entry) {
      this.cache[code] = entry;
      if (entry && entry.manualText) {
        var p = entry.product;
        OwnStore.set(code, {
          text: entry.manualText, source: entry.manualSource === 'ocr' ? 'ocr' : 'manual',
          name: productName(p), brand: productBrand(p), image: p ? str(p.image_front_small_url) : ''
        });
      }
      this.saveCache();
    },
    saveCache: function () {
      var self = this;
      var codes = Object.keys(this.cache);
      if (codes.length > CACHE_MAX) {
        var keep = {};
        this.history.forEach(function (h) { keep[h.code] = true; });
        codes.sort(function (a, b) { return (self.cache[a].fetchedAt || 0) - (self.cache[b].fetchedAt || 0); });
        for (var i = 0; i < codes.length && Object.keys(this.cache).length > CACHE_MAX; i++) {
          if (!keep[codes[i]]) delete this.cache[codes[i]];
        }
      }
      // Bei vollem Speicher: älteste Einträge entfernen und erneut versuchen
      var tries = 0;
      while (!lsSet(LS.cache, this.cache) && tries < 30) {
        var list = Object.keys(this.cache).sort(function (a, b) {
          return (self.cache[a].fetchedAt || 0) - (self.cache[b].fetchedAt || 0);
        });
        if (!list.length) break;
        list.slice(0, Math.max(1, Math.ceil(list.length / 5))).forEach(function (c) { delete self.cache[c]; });
        tries++;
      }
    },
    saveHistory: function () {
      if (!lsSet(LS.history, this.history)) {
        // Notfall: Bilder-URLs sind klein, also eher Cache verkleinern
        this.cache = {};
        lsSet(LS.cache, {});
        lsSet(LS.history, this.history);
      }
    },
    addHistory: function (item) {
      var existing = null;
      this.history = this.history.filter(function (x) {
        if (x.code === item.code) { existing = x; return false; }
        return true;
      });
      item.fav = existing ? !!existing.fav : !!item.fav;
      this.history.unshift(item);
      // auf 100 begrenzen, Favoriten bleiben erhalten
      var count = 0;
      this.history = this.history.filter(function (x) {
        count++;
        return count <= HISTORY_MAX || x.fav;
      });
      this.saveHistory();
    },
    updateHistory: function (code, patch) {
      this.history.forEach(function (x) { if (x.code === code) Object.assign(x, patch); });
      this.saveHistory();
    },
    removeHistory: function (code) {
      this.history = this.history.filter(function (x) { return x.code !== code; });
      this.saveHistory();
    },
    clearHistory: function () {
      this.history = [];
      this.saveHistory();
    },
    isFav: function (code) {
      return this.history.some(function (x) { return x.code === code && x.fav; });
    }
  };

  /** Produkt für den Cache verkleinern (nur Felder, die wir brauchen). */
  function slimProduct(p) {
    var out = {};
    OFF_FIELDS.split(',').forEach(function (f) { if (p[f] != null) out[f] = p[f]; });
    ['product_type', '_source', '_ingredientsSource'].forEach(function (k) { if (p[k] != null) out[k] = p[k]; });
    if (Array.isArray(out.ingredients)) out.ingredients = out.ingredients.map(slimIngredient);
    if (out.nutriments && typeof out.nutriments === 'object') {
      var n = {};
      Object.keys(out.nutriments).forEach(function (k) {
        if (/_100g$|_unit$|_serving$/.test(k) || k === 'nova-group') n[k] = out.nutriments[k];
      });
      out.nutriments = n;
    }
    return out;
  }
  function slimIngredient(i) {
    var o = {};
    ['id', 'text', 'vegan', 'vegetarian', 'from_palm_oil', 'percent_estimate'].forEach(function (k) {
      if (i && i[k] != null) o[k] = i[k];
    });
    if (i && Array.isArray(i.ingredients)) o.ingredients = i.ingredients.map(slimIngredient);
    return o;
  }

  // ---------------------------------------------------------------------------
  // Datenabruf Open Food Facts / Open Beauty Facts
  // ---------------------------------------------------------------------------
  function fetchWithTimeout(url, ms) {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, ms);
    return fetch(url, { signal: ctrl ? ctrl.signal : undefined, credentials: 'omit', mode: 'cors' })
      .finally(function () { clearTimeout(timer); });
  }

  /** Fragt eine Quelle ab. Liefert {status:'found', product} | {status:'missing'}; wirft bei Netzwerkfehler. */
  function fetchFromSource(source, code) {
    var url = source.api + '/api/v2/product/' + encodeURIComponent(code) + '.json?fields=' + OFF_FIELDS;
    return fetchWithTimeout(url, FETCH_TIMEOUT).then(function (res) {
      if (res.status === 404) return { status: 'missing' };
      if (!res.ok) {
        var err = new Error('HTTP ' + res.status);
        err.kind = res.status === 429 ? 'ratelimit' : 'server';
        throw err;
      }
      return res.json().then(function (json) {
        if (json && json.status === 1 && json.product) return { status: 'found', product: json.product };
        return { status: 'missing' };
      });
    });
  }

  /** Lädt ein Produkt über die Quellen-Kette (sources.js), sonst OFF → OBF (v2). */
  function loadProduct(code) {
    if (window.VCSources && typeof window.VCSources.lookup === 'function') {
      return window.VCSources.lookup(code, { usdaKey: getUsdaKey() }).then(function (r) {
        if (r.status === 'found' && r.product) {
          var sp = slimProduct(r.product);
          return { status: 'found', source: (sp._source && sp._source.id) || 'off', product: sp };
        }
        return { status: 'missing', source: null, product: null };
      });
    }
    return fetchFromSource(SOURCES[0], code).then(function (r) {
      if (r.status === 'found') return { status: 'found', source: 'off', product: slimProduct(r.product) };
      return fetchFromSource(SOURCES[1], code).then(function (r2) {
        if (r2.status === 'found') return { status: 'found', source: 'obf', product: slimProduct(r2.product) };
        return { status: 'missing', source: null, product: null };
      }, function () {
        // OBF nicht erreichbar → als "nicht gefunden" behandeln (OFF hat ja geantwortet)
        return { status: 'missing', source: null, product: null };
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Analyse (Engine-Aufruf, abgesichert)
  // ---------------------------------------------------------------------------
  function engineAvailable() {
    return !!(window.VeganEngine && typeof window.VeganEngine.analyzeProduct === 'function');
  }

  function normalizeResult(r) {
    r = r || {};
    var verdict = VERDICTS[r.verdict] ? r.verdict : 'unbekannt';
    var conf = Number(r.confidence);
    if (!isFinite(conf)) conf = 0;
    conf = Math.max(0, Math.min(100, Math.round(conf)));
    var findings = Array.isArray(r.findings) ? r.findings.filter(Boolean).map(function (f) {
      return {
        level: LEVEL_RANK[f.level] ? f.level : 'info',
        ingredient: str(f.ingredient),
        reason: str(f.reason),
        source: str(f.source),
        origin: normalizeOrigin(f.origin)
      };
    }) : [];
    var traces = Array.isArray(r.traces) ? r.traces.map(str).filter(Boolean) : [];
    return { verdict: verdict, confidence: conf, summary: str(r.summary), findings: findings, traces: traces };
  }

  var ORIGIN_METHODS = ['synthetisch', 'mikrobielle Fermentation', 'Präzisionsfermentation', 'pflanzlich', 'mineralisch', 'Zellkultur'];
  var ORIGIN_TYPICAL = { tierisch: 'meist tierisch', pflanzlich: 'meist pflanzlich', synthetisch: 'meist synthetisch oder fermentativ', gemischt: 'tierisch oder pflanzlich' };
  /** Herkunftsangabe der Engine absichern (optional). */
  function normalizeOrigin(o) {
    if (!o || typeof o !== 'object') return null;
    var methods = Array.isArray(o.methods) ? o.methods.map(str).filter(Boolean).slice(0, 6) : [];
    return {
      veganPossible: o.veganPossible === true ? true : o.veganPossible === false ? false : null,
      methods: methods,
      typical: ORIGIN_TYPICAL[o.typical] ? o.typical : '',
      note: str(o.note),
      declared: o.declared === true
    };
  }

  function analyze(entry) {
    if (!engineAvailable()) {
      return normalizeResult({
        verdict: 'unbekannt', confidence: 0,
        summary: 'Das Analyse-Modul konnte nicht geladen werden. Bitte Seite neu laden.',
        findings: [], traces: []
      });
    }
    try {
      if (entry.manualText) return normalizeResult(window.VeganEngine.analyzeIngredientsText(entry.manualText));
      return normalizeResult(window.VeganEngine.analyzeProduct(entry.product || {}));
    } catch (e) {
      console.error('Analyse fehlgeschlagen', e);
      return normalizeResult({
        verdict: 'unbekannt', confidence: 0,
        summary: 'Bei der Analyse ist ein Fehler aufgetreten.', findings: [], traces: []
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Profil (Allergien/Unverträglichkeiten) + Einstellungen – nur lokal
  // ---------------------------------------------------------------------------
  var Profile = {
    data: { entries: [] },
    settings: { showVegan: true },
    load: function () {
      var d = lsGet(LS.profile, null);
      var entries = d && Array.isArray(d.entries) ? d.entries : [];
      this.data = {
        entries: entries.filter(function (e) { return e && typeof e.id === 'string'; }).map(function (e) {
          return {
            id: e.id,
            type: TYPE_LABEL[e.type] ? e.type : 'allergie',
            reactsTo: REACTS_LABEL[e.reactsTo] ? e.reactsTo : 'unbekannt',
            severity: SEVERITY_LABEL[e.severity] ? e.severity : 'mittel'
          };
        })
      };
      var st = lsGet(LS.settings, null) || {};
      this.settings = { showVegan: st.showVegan !== false };
    },
    save: function () { lsSet(LS.profile, this.data); },
    saveSettings: function () { lsSet(LS.settings, this.settings); },
    get: function (id) {
      for (var i = 0; i < this.data.entries.length; i++) if (this.data.entries[i].id === id) return this.data.entries[i];
      return null;
    },
    add: function (cat) {
      if (this.get(cat.id)) return;
      var type = cat.defaultType === 'unvertraeglichkeit' ? 'unvertraeglichkeit' : 'allergie';
      this.data.entries.push({
        id: cat.id, type: type,
        reactsTo: type === 'unvertraeglichkeit' ? 'roh-und-gekocht' : 'unbekannt',
        severity: 'mittel'
      });
      this.save();
    },
    remove: function (id) {
      this.data.entries = this.data.entries.filter(function (e) { return e.id !== id; });
      this.save();
    },
    update: function (id, patch) {
      var e = this.get(id);
      if (!e) return;
      Object.assign(e, patch);
      this.save();
    }
  };

  function getUsdaKey() {
    try { return str(localStorage.getItem(LS.usdaKey)); } catch (e) { return ''; }
  }

  function healthAvailable() {
    return !!(window.HealthEngine && typeof window.HealthEngine.checkProduct === 'function');
  }
  function catalog() {
    return healthAvailable() && Array.isArray(window.HealthEngine.CATALOG) ? window.HealthEngine.CATALOG : [];
  }
  function catalogItem(id) {
    var c = catalog();
    for (var i = 0; i < c.length; i++) if (c[i] && c[i].id === id) return c[i];
    return null;
  }

  function normalizeHealth(r) {
    r = r || {};
    var status = HEALTH[r.status] ? r.status : 'unbekannt';
    var proc = r.processing && typeof r.processing === 'object' ? r.processing : {};
    var findings = Array.isArray(r.findings) ? r.findings.filter(Boolean).map(function (f) {
      return {
        entryId: str(f.entryId),
        name: str(f.name),
        type: TYPE_LABEL[f.type] ? f.type : 'allergie',
        level: LEVEL_RANK[f.level] ? f.level : 'info',
        reason: str(f.reason),
        source: str(f.source),
        matched: str(f.matched)
      };
    }) : [];
    return {
      status: status,
      summary: str(r.summary),
      processing: { state: PROCESSING_LABEL[proc.state] ? proc.state : 'unklar', reason: str(proc.reason) },
      findings: findings
    };
  }

  /** Allergie-/Unverträglichkeitsprüfung mit aktuellem Profil. null = Modul fehlt. */
  function runHealth(entry) {
    if (!healthAvailable()) return null;
    try {
      var profile = { entries: Profile.data.entries.slice() };
      if (entry.manualText) {
        if (typeof window.HealthEngine.checkIngredientsText !== 'function') return null;
        return normalizeHealth(window.HealthEngine.checkIngredientsText(entry.manualText, profile));
      }
      if (entry.status !== 'found' || !entry.product) return null;
      return normalizeHealth(window.HealthEngine.checkProduct(entry.product, profile));
    } catch (e) {
      console.error('Allergie-Prüfung fehlgeschlagen', e);
      return normalizeHealth({ status: 'unbekannt', summary: 'Bei der Allergie-Prüfung ist ein Fehler aufgetreten.' });
    }
  }

  function runNutrition(entry) {
    if (!healthAvailable() || typeof window.HealthEngine.nutritionAdvice !== 'function') return null;
    if (entry.status !== 'found' || !entry.product) return null;
    try {
      var r = window.HealthEngine.nutritionAdvice(entry.product) || {};
      var levels = Array.isArray(r.levels) ? r.levels.filter(function (l) { return l && (l.per100 != null || l.level); }) : [];
      var highlights = Array.isArray(r.highlights) ? r.highlights.filter(function (x) { return x && x.per100 != null; }) : [];
      var tips = Array.isArray(r.tips) ? r.tips.filter(function (t) { return t && str(t.text); }) : [];
      var ns = /^[a-e]$/.test(str(r.nutriscore).toLowerCase()) ? str(r.nutriscore).toLowerCase() : null;
      var nova = [1, 2, 3, 4].indexOf(Number(r.nova)) !== -1 ? Number(r.nova) : null;
      if (!ns && !nova && !levels.length && !highlights.length) return null;
      return { nutriscore: ns, nova: nova, levels: levels, highlights: highlights, tips: tips, disclaimer: str(r.disclaimer) };
    } catch (e) {
      console.error('Nährwert-Auswertung fehlgeschlagen', e);
      return null;
    }
  }

  function productName(p) {
    if (!p) return '';
    return str(p.product_name_de) || str(p.product_name) || str(p.generic_name) || '';
  }
  function productBrand(p) {
    var b = p ? str(p.brands) : '';
    return b.split(',').map(str).filter(Boolean).slice(0, 2).join(', ');
  }
  function productIngredientsText(p) {
    if (!p) return '';
    var preferred = [];
    var lang = str(p.lang);
    if (lang) preferred.push('ingredients_text_' + lang);
    preferred.push('ingredients_text_de', 'ingredients_text', 'ingredients_text_en');
    for (var i = 0; i < preferred.length; i++) {
      var t = str(p[preferred[i]]);
      if (t) return t;
    }
    return '';
  }
  function hasIngredients(p) {
    return !!productIngredientsText(p) || (p && Array.isArray(p.ingredients) && p.ingredients.length > 0);
  }

  // ---------------------------------------------------------------------------
  // Zutaten markieren (sicher via DOM, ohne innerHTML)
  // ---------------------------------------------------------------------------
  function escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function cleanTerm(term) {
    // "en:milk" → "milk", Unterstriche/Klammern weg
    return str(term).replace(/^[a-z]{2}:/i, '').replace(/[_*]/g, '').replace(/-/g, ' ').trim();
  }

  /**
   * Erzeugt Fragment mit <mark>-Elementen.
   * findings: Vegan-Treffer (Hintergrundfarbe), healthFindings: Allergie-Treffer (Unterstreichung).
   */
  function highlightIngredients(text, findings, healthFindings) {
    var frag = document.createDocumentFragment();
    // OFF markiert Allergene mit _Unterstrichen_ – zur Anzeige entfernen
    text = text.replace(/_/g, '');
    var ranges = [];
    var terms = (findings || []).map(function (f) { return { term: f.ingredient, level: f.level, kind: 'v' }; });
    (healthFindings || []).forEach(function (f) {
      if (f.level !== 'bad' && f.level !== 'warn') return;
      var t = f.matched || f.name;
      if (t) terms.push({ term: t, level: f.level, kind: 'h' });
    });
    terms.forEach(function (f) {
      var term = cleanTerm(f.term);
      if (term.length < 2) return;
      var pattern = escapeRegExp(term).replace(/\s+/g, '[\\s-]+');
      // kurze Begriffe (z.B. "Ei") nur als ganzes Wort, längere auch in Komposita (z.B. "Magermilchpulver")
      var re;
      try {
        re = term.length <= 3
          ? new RegExp('(^|[^\\p{L}\\p{N}])(' + pattern + ')(?![\\p{L}\\p{N}])', 'giu')
          : new RegExp('()(' + pattern + ')', 'giu');
      } catch (e) {
        re = new RegExp('()(' + pattern + ')', 'gi');
      }
      var m, guard = 0;
      while ((m = re.exec(text)) && guard++ < 200) {
        var start = m.index + m[1].length;
        var end = start + m[2].length;
        if (end > start) ranges.push({ start: start, end: end, level: f.level, kind: f.kind });
        if (m[0].length === 0) re.lastIndex++;
      }
    });
    // Text an allen Treffergrenzen zerlegen; je Abschnitt höchste Vegan- und Allergie-Stufe
    var cuts = [0, text.length];
    ranges.forEach(function (r) { cuts.push(r.start, r.end); });
    cuts = cuts.filter(function (c, i, a) { return a.indexOf(c) === i; }).sort(function (a, b) { return a - b; });
    var segs = [];
    for (var i = 0; i < cuts.length - 1; i++) {
      var a = cuts[i], b = cuts[i + 1];
      if (b <= a) continue;
      var v = null, hl = null;
      ranges.forEach(function (r) {
        if (r.start <= a && r.end >= b) {
          if (r.kind === 'h') { if (!hl || LEVEL_RANK[r.level] > LEVEL_RANK[hl]) hl = r.level; }
          else if (!v || LEVEL_RANK[r.level] > LEVEL_RANK[v]) v = r.level;
        }
      });
      var cls = (v ? 'm-' + v : '') + (hl ? (v ? ' ' : '') + 'hx hx-' + hl : '');
      var last = segs[segs.length - 1];
      if (last && last.cls === cls) last.end = b;
      else segs.push({ start: a, end: b, cls: cls });
    }
    var vCount = 0, hCount = 0;
    segs.forEach(function (sg) {
      var chunk = text.slice(sg.start, sg.end);
      if (!sg.cls) { frag.appendChild(document.createTextNode(chunk)); return; }
      var mark = document.createElement('mark');
      mark.className = sg.cls;
      mark.textContent = chunk;
      frag.appendChild(mark);
      if (/\bm-/.test(sg.cls)) vCount++;
      if (/\bhx\b/.test(sg.cls)) hCount++;
    });
    return { fragment: frag, count: vCount + hCount, vCount: vCount, hCount: hCount };
  }

  // ---------------------------------------------------------------------------
  // Scanner
  // ---------------------------------------------------------------------------
  var Scanner = {
    stream: null,
    track: null,
    running: false,
    starting: false,
    detector: null,
    zxing: null,          // { reader, hints } nach Laden
    zxingPromise: null,
    loopTimer: null,
    canvas: null,
    torchOn: false,
    lastCode: null,
    lastCodeAt: 0,
    onDetect: null,

    supportsCamera: function () {
      return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
    },

    initNativeDetector: function () {
      if (this.detector !== null) return Promise.resolve(this.detector);
      var self = this;
      if (!('BarcodeDetector' in window)) { self.detector = false; return Promise.resolve(false); }
      var wanted = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
      var p = typeof window.BarcodeDetector.getSupportedFormats === 'function'
        ? window.BarcodeDetector.getSupportedFormats()
        : Promise.resolve(wanted);
      return p.then(function (formats) {
        var use = wanted.filter(function (f) { return formats.indexOf(f) !== -1; });
        if (use.indexOf('ean_13') === -1) { self.detector = false; return false; }
        self.detector = new window.BarcodeDetector({ formats: use });
        return self.detector;
      }).catch(function () { self.detector = false; return false; });
    },

    loadZXing: function () {
      var self = this;
      if (this.zxing) return Promise.resolve(this.zxing);
      if (this.zxingPromise) return this.zxingPromise;
      this.zxingPromise = new Promise(function (resolve, reject) {
        if (window.ZXing) return resolve();
        var s = document.createElement('script');
        s.src = ZXING_URL;
        s.async = true;
        s.crossOrigin = 'anonymous';
        s.onload = function () { resolve(); };
        s.onerror = function () { reject(new Error('ZXing konnte nicht geladen werden')); };
        document.head.appendChild(s);
      }).then(function () {
        var Z = window.ZXing;
        var hints = new Map();
        hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [
          Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E
        ]);
        hints.set(Z.DecodeHintType.TRY_HARDER, true);
        var reader = new Z.MultiFormatReader();
        reader.setHints(hints);
        self.zxing = { Z: Z, reader: reader };
        return self.zxing;
      }).catch(function (e) {
        self.zxingPromise = null;
        throw e;
      });
      return this.zxingPromise;
    },

    zxingFormatName: function (fmt) {
      var Z = this.zxing && this.zxing.Z;
      if (!Z) return '';
      if (fmt === Z.BarcodeFormat.EAN_13) return 'ean_13';
      if (fmt === Z.BarcodeFormat.EAN_8) return 'ean_8';
      if (fmt === Z.BarcodeFormat.UPC_A) return 'upc_a';
      if (fmt === Z.BarcodeFormat.UPC_E) return 'upc_e';
      return '';
    },

    /** Dekodiert ein Canvas mit ZXing. Gibt {raw, format} oder null zurück. */
    zxingDecodeCanvas: function (canvas) {
      var Z = this.zxing.Z;
      try {
        var source = new Z.HTMLCanvasElementLuminanceSource(canvas);
        var bitmap = new Z.BinaryBitmap(new Z.HybridBinarizer(source));
        var result = this.zxing.reader.decodeWithState(bitmap);
        return { raw: result.getText(), format: this.zxingFormatName(result.getBarcodeFormat()) };
      } catch (e) {
        return null; // NotFound / Checksum / Format → einfach weiter
      } finally {
        try { this.zxing.reader.reset(); } catch (e2) { /* egal */ }
      }
    },

    start: function () {
      var self = this;
      if (this.running || this.starting) return Promise.resolve();
      if (!window.isSecureContext) {
        UI.cameraState('insecure');
        return Promise.resolve();
      }
      if (!this.supportsCamera()) {
        UI.cameraState('unsupported');
        return Promise.resolve();
      }
      this.starting = true;
      UI.cameraState(null);
      UI.scanHint('Kamera wird gestartet …');

      var constraints = {
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        }
      };
      return navigator.mediaDevices.getUserMedia(constraints).then(function (stream) {
        // Während des Startens weggenavigiert?
        if (!self.starting || Router.current !== 'scan' || document.hidden) {
          stream.getTracks().forEach(function (t) { t.stop(); });
          self.starting = false;
          return;
        }
        self.stream = stream;
        self.track = stream.getVideoTracks()[0] || null;
        try { localStorage.setItem(LS.camOk, '1'); } catch (e) { /* egal */ }
        var video = $('video');
        video.srcObject = stream;
        video.setAttribute('playsinline', '');
        video.muted = true;
        return video.play().catch(function () { /* iOS: autoplay ist via muted+playsinline erlaubt */ }).then(function () {
          self.starting = false;
          self.running = true;
          self.setupTorch();
          // Autofokus, wenn möglich (Android)
          self.tryConstraints({ advanced: [{ focusMode: 'continuous' }] });
          $('camera').classList.add('is-live');
          UI.scanHint('Barcode in den Rahmen halten');
          return self.initNativeDetector().then(function (det) {
            if (det) return;
            UI.scanHint('Scanner wird geladen …');
            return self.loadZXing().then(function () {
              if (self.running) UI.scanHint('Barcode in den Rahmen halten');
            });
          }).then(function () {
            if (self.running) self.loop();
          }).catch(function () {
            UI.scanHint('Scanner konnte nicht geladen werden – bitte Nummer eingeben.');
          });
        });
      }).catch(function (err) {
        self.starting = false;
        self.stopStream();
        var name = err && err.name;
        if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
          try { localStorage.removeItem(LS.camOk); } catch (e) { /* egal */ }
          UI.cameraState('denied');
        } else if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') {
          UI.cameraState('nocamera');
        } else if (name === 'NotReadableError' || name === 'TrackStartError') {
          UI.cameraState('busy');
        } else {
          UI.cameraState('error');
        }
      });
    },

    tryConstraints: function (c) {
      if (!this.track || !this.track.applyConstraints) return Promise.resolve(false);
      return this.track.applyConstraints(c).then(function () { return true; }, function () { return false; });
    },

    setupTorch: function () {
      var btn = $('torch-btn');
      var caps = {};
      try { caps = (this.track && this.track.getCapabilities) ? this.track.getCapabilities() : {}; } catch (e) { caps = {}; }
      btn.hidden = !caps.torch;
      this.torchOn = false;
      UI.setTorch(false);
    },

    toggleTorch: function () {
      var self = this;
      var next = !this.torchOn;
      this.tryConstraints({ advanced: [{ torch: next }] }).then(function (ok) {
        if (ok) { self.torchOn = next; UI.setTorch(next); }
        else toast('Taschenlampe wird nicht unterstützt');
      });
    },

    loop: function () {
      var self = this;
      if (!this.running) return;
      var video = $('video');
      var busy = false;
      var interval = this.detector ? 120 : 220;

      function tick() {
        if (!self.running) return;
        if (busy || video.readyState < 2 || !video.videoWidth) {
          self.loopTimer = setTimeout(tick, interval);
          return;
        }
        busy = true;
        self.detectFrame(video).then(function (hit) {
          busy = false;
          if (hit && self.running) self.handleHit(hit);
          if (self.running) self.loopTimer = setTimeout(tick, interval);
        }, function () {
          busy = false;
          if (self.running) self.loopTimer = setTimeout(tick, interval);
        });
      }
      tick();
    },

    detectFrame: function (video) {
      if (this.detector) {
        return this.detector.detect(video).then(function (codes) {
          if (!codes || !codes.length) return null;
          return { raw: codes[0].rawValue, format: codes[0].format };
        });
      }
      if (!this.zxing) return Promise.resolve(null);
      // Mittleren Bereich ausschneiden (schneller + weniger Fehltreffer)
      var vw = video.videoWidth, vh = video.videoHeight;
      var cw = Math.round(vw * 0.86), ch = Math.round(vh * 0.5);
      var scale = Math.min(1, 1000 / cw);
      var c = this.canvas || (this.canvas = document.createElement('canvas'));
      c.width = Math.round(cw * scale);
      c.height = Math.round(ch * scale);
      var ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(video, (vw - cw) / 2, (vh - ch) / 2, cw, ch, 0, 0, c.width, c.height);
      return Promise.resolve(this.zxingDecodeCanvas(c));
    },

    handleHit: function (hit) {
      var norm = normalizeBarcode(hit.raw, hit.format);
      if (!norm.code) return; // ungültige Prüfziffer → ignorieren, weiter scannen
      var now = Date.now();
      // gleiche Nummer nicht doppelt hintereinander auslösen
      if (norm.code === this.lastCode && now - this.lastCodeAt < 4000) return;
      this.lastCode = norm.code;
      this.lastCodeAt = now;
      if (navigator.vibrate) { try { navigator.vibrate(60); } catch (e) { /* egal */ } }
      $('camera').classList.add('is-hit');
      this.stop();
      if (this.onDetect) this.onDetect(norm.code);
    },

    stopStream: function () {
      if (this.stream) this.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { /* egal */ } });
      this.stream = null;
      this.track = null;
      var video = $('video');
      if (video) { try { video.pause(); } catch (e) { /* egal */ } video.srcObject = null; }
    },

    stop: function () {
      this.running = false;
      this.starting = false;
      clearTimeout(this.loopTimer);
      this.stopStream();
      this.torchOn = false;
      UI.setTorch(false);
      $('torch-btn').hidden = true;
      $('camera').classList.remove('is-live');
    },

    /** Barcode aus einem Foto lesen */
    decodeFile: function (file) {
      var self = this;
      return this.initNativeDetector().then(function (det) {
        if (det && typeof createImageBitmap === 'function') {
          return createImageBitmap(file).then(function (bmp) {
            return det.detect(bmp).then(function (codes) {
              if (bmp.close) bmp.close();
              if (codes && codes.length) return { raw: codes[0].rawValue, format: codes[0].format };
              return self.decodeFileZXing(file);
            });
          }).catch(function () { return self.decodeFileZXing(file); });
        }
        return self.decodeFileZXing(file);
      });
    },

    decodeFileZXing: function (file) {
      var self = this;
      return this.loadZXing().then(function () {
        return loadImage(file);
      }).then(function (img) {
        var maxSide = 1600;
        var w = img.naturalWidth || img.width, hgt = img.naturalHeight || img.height;
        var s = Math.min(1, maxSide / Math.max(w, hgt));
        var attempts = [0, 90];
        for (var i = 0; i < attempts.length; i++) {
          var rot = attempts[i];
          var c = document.createElement('canvas');
          var dw = Math.round(w * s), dh = Math.round(hgt * s);
          c.width = rot ? dh : dw;
          c.height = rot ? dw : dh;
          var ctx = c.getContext('2d', { willReadFrequently: true });
          if (rot) { ctx.translate(c.width / 2, c.height / 2); ctx.rotate(rot * Math.PI / 180); ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh); }
          else ctx.drawImage(img, 0, 0, dw, dh);
          var r = self.zxingDecodeCanvas(c);
          if (r) return r;
        }
        return null;
      });
    }
  };

  function loadImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('Bild konnte nicht gelesen werden')); };
      img.src = url;
    });
  }

  // ---------------------------------------------------------------------------
  // UI-Bausteine
  // ---------------------------------------------------------------------------
  var UI = {
    scanHint: function (text) { $('scan-hint').textContent = text; },

    setTorch: function (on) {
      var b = $('torch-btn');
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.setAttribute('aria-label', on ? 'Taschenlampe ausschalten' : 'Taschenlampe einschalten');
    },

    /** state: null | 'idle' | 'denied' | 'insecure' | 'unsupported' | 'nocamera' | 'busy' | 'error' */
    cameraState: function (state) {
      var box = $('camera-state');
      if (!state) { box.hidden = true; return; }
      var t = $('camera-state-title'), p = $('camera-state-text'), btn = $('camera-start');
      btn.hidden = false;
      btn.textContent = 'Kamera starten';
      switch (state) {
        case 'denied':
          t.textContent = 'Kein Kamerazugriff';
          p.textContent = 'Erlaube den Kamerazugriff in den Browser-Einstellungen (iPhone: Einstellungen › Safari › Kamera). Du kannst den Barcode auch eintippen oder ein Foto nutzen.';
          btn.textContent = 'Erneut versuchen';
          break;
        case 'insecure':
          t.textContent = 'Kamera braucht HTTPS';
          p.textContent = 'Browser erlauben die Kamera nur auf sicheren Seiten (https://). Öffne VeganCheck über die HTTPS-Adresse – oder nutze Nummer/Foto unten.';
          btn.hidden = true;
          break;
        case 'unsupported':
          t.textContent = 'Kamera nicht verfügbar';
          p.textContent = 'Dieser Browser unterstützt keinen Kamerazugriff. Nutze „Eintippen“ oder „Foto“ unten.';
          btn.hidden = true;
          break;
        case 'nocamera':
          t.textContent = 'Keine Kamera gefunden';
          p.textContent = 'Nutze „Eintippen“ oder „Foto“ unten.';
          break;
        case 'busy':
          t.textContent = 'Kamera ist belegt';
          p.textContent = 'Eine andere App nutzt gerade die Kamera. Schließe sie und versuche es erneut.';
          btn.textContent = 'Erneut versuchen';
          break;
        case 'error':
          t.textContent = 'Kamera-Fehler';
          p.textContent = 'Die Kamera konnte nicht gestartet werden.';
          btn.textContent = 'Erneut versuchen';
          break;
        default:
          t.textContent = 'Bereit zum Scannen';
          p.textContent = 'Halte den Strichcode eines Produkts in den Rahmen – das Ergebnis erscheint sofort.';
      }
      box.hidden = false;
    },

    loading: function (on, code) {
      $('loading').hidden = !on;
      $('loading-code').textContent = code ? code : '';
    }
  };

  // Bestätigungsdialog (statt confirm())
  function confirmDialog(opts) {
    return new Promise(function (resolve) {
      var box = $('confirm');
      var yes = $('confirm-yes'), no = $('confirm-no');
      var prevFocus = document.activeElement;
      $('confirm-title').textContent = opts.title || 'Sicher?';
      $('confirm-text').textContent = opts.text || '';
      yes.textContent = opts.yes || 'Löschen';
      no.textContent = opts.no || 'Abbrechen';
      box.hidden = false;
      no.focus();
      function done(v) {
        box.hidden = true;
        yes.removeEventListener('click', onYes);
        no.removeEventListener('click', onNo);
        box.removeEventListener('click', onBackdrop);
        document.removeEventListener('keydown', onKey);
        if (prevFocus && prevFocus.focus) { try { prevFocus.focus(); } catch (e) { /* egal */ } }
        resolve(v);
      }
      function onYes() { done(true); }
      function onNo() { done(false); }
      function onBackdrop(e) { if (e.target === box) done(false); }
      function onKey(e) {
        if (e.key === 'Escape') done(false);
        if (e.key === 'Tab') { // Fokus im Dialog halten
          var first = no, last = yes;
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
      }
      yes.addEventListener('click', onYes);
      no.addEventListener('click', onNo);
      box.addEventListener('click', onBackdrop);
      document.addEventListener('keydown', onKey);
    });
  }

  // Bottom-Sheet für manuelle Eingabe
  var ManualSheet = {
    open: function () {
      $('manual-sheet').hidden = false;
      $('manual-error').textContent = '';
      var input = $('manual-code');
      input.value = '';
      setTimeout(function () { input.focus(); }, 60);
    },
    close: function () {
      $('manual-sheet').hidden = true;
    },
    submit: function (e) {
      e.preventDefault();
      var val = $('manual-code').value;
      var norm = normalizeBarcode(val);
      if (!norm.code) {
        $('manual-error').textContent = norm.error;
        $('manual-code').focus();
        return;
      }
      ManualSheet.close();
      onScanned(norm.code);
    }
  };

  // ---------------------------------------------------------------------------
  // Produkt öffnen / Ergebnis rendern
  // ---------------------------------------------------------------------------
  var currentCode = null;
  var loadToken = 0;

  /** Zentrale Weiche für gescannte/eingegebene Barcodes: Schnellerfassung oder Ergebnisseite. */
  function onScanned(code) {
    if (Quick.active) Quick.open(code);
    else openProduct(code);
  }

  // ---------------------------------------------------------------------------
  // Schnellerfassung: Barcode scannen → Zutatenliste fotografieren → speichern → nächster
  // ---------------------------------------------------------------------------
  var Quick = {
    active: false,
    count: 0,
    code: null,
    token: 0,
    fromOcr: false,
    init: function () {
      var self = this;
      try { this.active = sessionStorage.getItem('vc.quick') === '1'; this.count = Number(sessionStorage.getItem('vc.quick.n')) || 0; } catch (e) { /* egal */ }
      $('quick-start').addEventListener('click', function () { self.toggle(); });
      $('quick-end').addEventListener('click', function () { self.setActive(false); });
      if ($('own-quick')) $('own-quick').addEventListener('click', function () { self.setActive(true); location.hash = '#scan'; });
      $('quick-skip').addEventListener('click', function () { self.close(true); });
      $('quick-sheet').addEventListener('click', function (e) { if (e.target === this) self.close(true); });
      $('quick-form').addEventListener('submit', function (e) { e.preventDefault(); self.save(); });
      $('quick-text').addEventListener('input', function () { $('quick-error').textContent = ''; });
      $('quick-photo').addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('quick-file').click(); } });
      $('quick-file').addEventListener('change', function () {
        var f = this.files && this.files[0]; this.value = '';
        if (f) self.ocr(f);
      });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('quick-sheet').hidden) self.close(true); });
      this.render();
    },
    persist: function () {
      try { sessionStorage.setItem('vc.quick', this.active ? '1' : '0'); sessionStorage.setItem('vc.quick.n', String(this.count)); } catch (e) { /* egal */ }
    },
    toggle: function () { this.setActive(!this.active); },
    setActive: function (on) {
      if (!on && this.active && this.count) toast('Schnellerfassung beendet – ' + this.count + ' Produkt' + (this.count === 1 ? '' : 'e') + ' gespeichert');
      this.active = !!on;
      if (on) { this.count = 0; toast('Schnellerfassung an: Barcode scannen, dann die Zutatenliste fotografieren.', 3800); }
      this.persist();
      this.render();
    },
    render: function () {
      $('quick-bar').hidden = !this.active;
      $('quick-count').textContent = String(this.count);
      $('quick-start').setAttribute('aria-pressed', this.active ? 'true' : 'false');
      $('quick-start-label').textContent = this.active ? 'Schnellerfassung beenden' : 'Schnellerfassung starten';
    },
    status: function (text, known) {
      var el = $('quick-status');
      el.textContent = text;
      el.classList.toggle('is-known', !!known);
    },
    open: function (code) {
      var self = this, token = ++this.token;
      this.code = code; this.fromOcr = false;
      $('quick-code').textContent = 'Barcode ' + code;
      $('quick-text').value = '';
      $('quick-text-label').textContent = 'Oder abtippen:';
      $('quick-error').textContent = '';
      $('quick-progress').hidden = true;
      $('quick-sheet').hidden = false;
      var own = OwnStore.get(code);
      if (own) {
        $('quick-text').value = own.text;
        this.status('Du hast für dieses Produkt schon eine Zutatenliste gespeichert' + (own.name ? ' (' + own.name + ')' : '') + '. Du kannst sie ersetzen oder überspringen.', true);
      } else {
        this.status('Wird in den Datenbanken gesucht …');
      }
      setTimeout(function () { var b = $('quick-photo'); if (b && b.focus) b.focus(); }, 50);
      var cached = Store.cache[code];
      var lookup = cached && cached.product ? Promise.resolve({ status: cached.status, source: cached.source, product: cached.product })
        : (navigator.onLine ? loadProduct(code) : Promise.reject(new Error('offline')));
      lookup.then(function (r) {
        if (token !== self.token) return;
        if (!cached) Store.putEntry(code, { status: r.status, source: r.source, product: r.product, fetchedAt: Date.now() });
        if (own) return;
        var p = r.product, name = productName(p), brand = productBrand(p);
        var label = name ? '„' + name + (brand ? ' · ' + brand : '') + '“' : 'Das Produkt';
        if (r.status === 'found' && hasIngredients(p)) self.status(label + ' ist schon mit Zutatenliste in der Datenbank – Erfassung nicht nötig. Einfach überspringen.', true);
        else if (r.status === 'found') self.status(label + ' ist bekannt, aber ohne Zutatenliste – bitte fotografieren.');
        else self.status('Nicht in den Datenbanken – bitte Zutatenliste fotografieren.');
      }).catch(function () {
        if (token !== self.token || own) return;
        self.status('Offline – Datenbank-Suche nicht möglich. Du kannst trotzdem erfassen.');
      });
    },
    ocr: function (file) {
      var self = this, token = this.token;
      if (!window.VCSources || !window.VCSources.ocr) { $('quick-error').textContent = 'Texterkennung ist nicht verfügbar – bitte abtippen.'; return; }
      var bar = $('quick-progress'), fill = $('quick-progress-fill'), txt = $('quick-progress-text');
      function prog(pct, t) { bar.hidden = false; fill.style.width = Math.round(pct) + '%'; if (t) txt.textContent = t; }
      prog(2, 'Texterkennung wird geladen … (beim ersten Mal einige MB)');
      $('quick-photo').classList.add('is-busy');
      window.VCSources.ocr.recognize(file, function (pr) {
        if (pr.phase === 'laden') prog(2 + pr.progress * 38, 'Texterkennung wird geladen …');
        else prog(40 + pr.progress * 60, 'Text wird erkannt … ' + Math.round(pr.progress * 100) + ' %');
      }).then(function (r) {
        if (token !== self.token) return;
        bar.hidden = true;
        if (r.text) {
          $('quick-text').value = r.text; self.fromOcr = true;
          $('quick-text-label').textContent = 'Erkannter Text – kurz prüfen, dann speichern:';
          $('quick-save').focus();
        } else {
          $('quick-error').textContent = 'Kein Text erkannt. Gerade, scharf und hell fotografieren – oder abtippen.';
        }
      }).catch(function () {
        if (token !== self.token) return;
        bar.hidden = true;
        $('quick-error').textContent = navigator.onLine ? 'Texterkennung fehlgeschlagen. Bitte erneut versuchen oder abtippen.'
          : 'Die Texterkennung muss einmal online geladen werden. Bitte abtippen.';
      }).finally(function () { $('quick-photo').classList.remove('is-busy'); });
    },
    save: function () {
      var text = str($('quick-text').value);
      if (text.length < 3) { $('quick-error').textContent = 'Bitte Zutatenliste fotografieren oder abtippen – oder „Überspringen“.'; $('quick-text').focus(); return; }
      var code = this.code;
      var base = Store.cache[code] || { status: 'missing', source: null, product: null, fetchedAt: Date.now() };
      Store.putEntry(code, Object.assign({}, base, { manualText: text.slice(0, 5000), manualSource: this.fromOcr ? 'ocr' : 'manual' }));
      this.count++; this.persist(); this.render();
      var verdict = '', vkey = 'unbekannt';
      try { if (engineAvailable()) { var v = window.VeganEngine.analyzeIngredientsText(text); if (v && VERDICTS[v.verdict]) { vkey = v.verdict; verdict = ' – ' + VERDICTS[v.verdict].label; } } } catch (e) { /* egal */ }
      var hp = null;
      try { if (healthAvailable() && Profile.data.entries.length) hp = window.HealthEngine.checkIngredientsText(text, Profile.data).status; } catch (e) { /* egal */ }
      var bp = base.product;
      Store.addHistory({ code: code, name: productName(bp) || 'Eigene Erfassung', brand: productBrand(bp),
        img: bp ? safeImageUrl(bp.image_front_small_url || bp.image_front_url) : '', verdict: vkey, health: hp, ts: Date.now() });
      toast('Gespeichert' + verdict + ' (' + this.count + ')');
      this.close(false);
    },
    close: function (skipped) {
      this.token++;
      $('quick-sheet').hidden = true;
      if (skipped) UI.scanHint('Übersprungen – nächstes Produkt scannen');
      else UI.scanHint('Gespeichert – nächstes Produkt scannen');
      $('camera').classList.remove('is-hit');
      if (location.hash === '#scan' || location.hash === '' || location.hash === '#') Scanner.start();
    }
  };

  function openProduct(code) {
    var target = '#produkt-' + code;
    if (location.hash === target) Router.handle();
    else location.hash = target;
  }

  /** Lädt Produkt (Cache oder Netz) und zeigt es an. */
  function showProduct(code) {
    var token = ++loadToken;
    currentCode = code;
    $('result-title').textContent = 'Ergebnis';
    var entry = Store.getEntry(code);
    var fresh = entry && (Date.now() - (entry.fetchedAt || 0) < CACHE_TTL);
    var content = $('result-content');

    if (entry && (fresh || !navigator.onLine || entry.manualText)) {
      renderEntry(code, entry, { fromCache: true });
      return;
    }

    renderSkeleton(content);
    UI.loading(true, code);
    loadProduct(code).then(function (r) {
      if (token !== loadToken) return;
      UI.loading(false);
      var newEntry = {
        status: r.status, source: r.source, product: r.product, fetchedAt: Date.now()
      };
      // manuell eingegebene Zutaten behalten, wenn das Produkt weiterhin keine hat
      if (entry && entry.manualText && !(r.product && hasIngredients(r.product))) {
        newEntry.manualText = entry.manualText;
        newEntry.manualSource = entry.manualSource;
      }
      Store.putEntry(code, newEntry);
      renderEntry(code, newEntry, {});
    }).catch(function (err) {
      if (token !== loadToken) return;
      UI.loading(false);
      if (entry) {
        renderEntry(code, entry, { fromCache: true, stale: true });
        toast('Keine Verbindung – gespeicherte Daten werden angezeigt');
        return;
      }
      renderError(code, err);
    });
  }

  function renderSkeleton(content) {
    clear(content);
    content.appendChild(h('div', { class: 'product', 'aria-hidden': 'true' },
      h('div', { class: 'product-img skeleton' }),
      h('div', { class: 'product-info', style: 'flex:1' },
        h('div', { class: 'skeleton', style: 'height:20px;width:70%;margin-bottom:8px' }),
        h('div', { class: 'skeleton', style: 'height:16px;width:40%' }))));
    content.appendChild(h('div', { class: 'skeleton', style: 'height:180px;border-radius:24px;margin:14px 0', 'aria-hidden': 'true' }));
  }

  function renderError(code, err) {
    var content = $('result-content');
    clear(content);
    var offline = !navigator.onLine;
    var timeout = err && err.name === 'AbortError';
    var title = offline ? 'Du bist offline' : timeout ? 'Zeitüberschreitung' : (err && err.kind === 'ratelimit') ? 'Zu viele Anfragen' : 'Verbindung fehlgeschlagen';
    var text = offline
      ? 'Für neue Produkte braucht VeganCheck eine Internetverbindung. Bereits gescannte Produkte findest du im Verlauf.'
      : timeout
        ? 'Open Food Facts antwortet gerade nicht. Versuche es gleich noch einmal.'
        : (err && err.kind === 'ratelimit')
          ? 'Open Food Facts begrenzt gerade die Anfragen. Warte einen Moment und versuche es erneut.'
          : 'Die Produktdaten konnten nicht geladen werden. Prüfe deine Verbindung.';
    content.appendChild(h('div', { class: 'error-box' },
      h('span', { class: 'missing-icon', style: 'margin:0 auto 14px' }, icon('i-wifi-off')),
      h('h3', { text: title }),
      h('p', { text: text }),
      h('p', { class: 'chip', text: 'Barcode ' + code }),
      h('div', null,
        h('button', { type: 'button', class: 'btn btn-primary', onclick: function () { showProduct(code); } }, 'Erneut versuchen'),
        h('a', { class: 'btn btn-ghost', href: '#verlauf' }, 'Zum Verlauf'))));
    $('result-fav').hidden = true;
    focusResult();
  }

  function renderEntry(code, entry, opts) {
    var content = $('result-content');
    clear(content);
    var p = entry.product;
    var found = entry.status === 'found' && p;
    var src = productSource(entry);
    var offFamily = /^(off|obf|opff|opf)$/.test(src.id);
    var offSite = sourceSite(offFamily ? src.id : 'off');
    var name = found ? productName(p) : '';
    var brand = found ? productBrand(p) : '';
    var result = (found || entry.manualText) ? analyze(entry) : null;
    var ingredientsMissing = !entry.manualText && (!found || !hasIngredients(p));

    $('result-title').textContent = name || (found ? 'Produkt' : 'Nicht gefunden');

    // --- Produktkopf
    var imgUrl = found ? safeImageUrl(p.image_front_url || p.image_front_small_url) : '';
    var imgBox = h('div', { class: 'product-img' });
    if (imgUrl) {
      var img = h('img', { src: imgUrl, alt: name ? 'Produktfoto: ' + name : 'Produktfoto', loading: 'eager', decoding: 'async', referrerpolicy: 'no-referrer' });
      img.addEventListener('error', function () { clear(imgBox); imgBox.appendChild(icon('i-box')); });
      imgBox.appendChild(img);
    } else {
      imgBox.appendChild(icon('i-box'));
    }
    var chips = [h('span', { class: 'chip', text: code })];
    var typeLabel = found ? ({ beauty: 'Kosmetik', petfood: 'Tierfutter', product: 'Non-Food' })[str(p.product_type)] ||
      ({ obf: 'Kosmetik', opff: 'Tierfutter', opf: 'Non-Food' })[src.id] : '';
    if (typeLabel) chips.push(h('span', { class: 'chip accent', text: typeLabel }));
    if (opts.stale) chips.push(h('span', { class: 'chip', text: 'Offline-Daten' }));
    content.appendChild(h('div', { class: 'product' },
      imgBox,
      h('div', { class: 'product-info' },
        h('p', { class: 'product-name', text: name || (found ? 'Unbenanntes Produkt' : 'Unbekanntes Produkt') }),
        brand ? h('p', { class: 'product-brand', text: brand }) : null,
        h('p', { class: 'product-code' }, chips))));

    var health = runHealth(entry);
    var nutrition = runNutrition(entry);
    var showVegan = Profile.settings.showVegan;
    var healthCard = health ? renderHealth(health) : null;

    // --- "Für dich" ganz oben, wenn das Produkt gemieden werden sollte
    if (healthCard && health.status === 'meiden') content.appendChild(healthCard);

    // --- Vegan-Urteil
    if (result && showVegan) {
      content.appendChild(renderVerdict(result));
    }
    if (found && window.VCSources && window.VCSources.isAlcohol(p)) content.appendChild(renderAlcohol(p));
    if (entry.manualText) content.appendChild(renderManualNote(code, entry, found, offSite));

    if (healthCard && health.status !== 'meiden') content.appendChild(healthCard);

    // --- Tierversuche (asynchron; bei Kosmetik/Non-Food immer, bei Lebensmitteln nur mit Treffer)
    if (found && cfAvailable()) {
      var cfSlot = h('div', { class: 'cf-slot' });
      content.appendChild(cfSlot);
      var nonFood = /^(beauty|product)$/.test(str(p.product_type)) || /^(obf|opf)$/.test(src.id);
      attachCrueltyFree(code, p, cfSlot, nonFood);
    }

    // --- Fehlende Daten → Zutaten eintippen
    if (ingredientsMissing) {
      content.appendChild(renderMissing(code, entry, found, src));
    }

    if (result && showVegan) {
      // --- Vegan-Findings gruppiert
      var groups = [
        { title: 'Problematisch', levels: ['bad'] },
        { title: 'Prüfen', levels: ['warn'] },
        { title: 'Hinweise', levels: ['good', 'info'] }
      ];
      groups.forEach(function (g) {
        var items = result.findings.filter(function (f) { return g.levels.indexOf(f.level) !== -1; });
        if (!items.length) return;
        content.appendChild(h('section', { class: 'section', 'aria-label': 'Vegan: ' + g.title },
          h('h3', { class: 'section-title' }, 'Vegan · ' + g.title, h('span', { class: 'count', text: String(items.length) })),
          h('ul', { class: 'findings' }, items.map(renderFinding))));
      });

      // --- Spuren
      if (result.traces.length) {
        content.appendChild(h('section', { class: 'section', 'aria-label': 'Spuren' },
          h('h3', { class: 'section-title', text: 'Spuren' }),
          h('div', { class: 'traces' },
            h('ul', { class: 'traces-list' }, result.traces.map(function (t) { return h('li', { text: t }); })),
            h('p', { class: 'traces-note', text: 'Kann Spuren enthalten – betrifft das Vegan-Urteil nicht. Spuren entstehen durch gemeinsame Produktionsanlagen, nicht durch die Rezeptur.' }))));
      }
    }

    // --- Ernährung (+ BLS-Vergleich, asynchron)
    var nutriSlot = h('div', { class: 'nutri-slot' });
    if (nutrition) nutriSlot.appendChild(renderNutrition(nutrition));
    content.appendChild(nutriSlot);
    if (found && blsAvailable() && !opts.noBls) {
      var hasNutriments = p.nutriments && Object.keys(p.nutriments).some(function (k) { return /_100g$/.test(k) && p.nutriments[k] !== '' && p.nutriments[k] != null; });
      attachBlsComparison(code, p, nutriSlot, !!(nutrition && hasNutriments));
    }

    // --- Zutatenliste
    var ingText = entry.manualText || (found ? productIngredientsText(p) : '');
    if (ingText) {
      var vFind = result && showVegan ? result.findings : [];
      var hFind = health ? health.findings : [];
      var hl = highlightIngredients(ingText, vFind, hFind);
      var legend = h('div', { class: 'ingredients-legend', 'aria-hidden': 'true' });
      if (hl.vCount) {
        if (vFind.some(function (f) { return f.level === 'bad'; })) legend.appendChild(h('span', { class: 'pill pill-bad', text: 'nicht vegan' }));
        if (vFind.some(function (f) { return f.level === 'warn'; })) legend.appendChild(h('span', { class: 'pill pill-warn', text: 'prüfen' }));
        if (vFind.some(function (f) { return f.level === 'good'; })) legend.appendChild(h('span', { class: 'pill pill-good', text: 'unbedenklich' }));
      }
      if (hl.hCount) legend.appendChild(h('span', { class: 'pill pill-health', text: 'dein Profil' }));
      var details = h('details', { class: 'ingredients' },
        h('summary', null, 'Vollständige Zutatenliste', icon('i-chevron', 'chev')),
        h('p', { class: 'ingredients-text', lang: entry.manualText ? 'de' : (str(p && p.lang) || 'de') }, hl.fragment),
        hl.count ? legend : null);
      if (hl.hCount && health && health.status === 'meiden') details.open = true;
      content.appendChild(h('section', { class: 'section', 'aria-label': 'Zutaten' },
        h('h3', { class: 'section-title', text: 'Zutaten' }), details));
    }

    // --- Zutaten auf der Packung selbst prüfen (OCR)
    if (!ingredientsMissing) {
      var capWrap = h('div', { class: 'capture-toggle' });
      var capBtn = h('button', { type: 'button', class: 'btn btn-ghost btn-block btn-small', 'aria-expanded': 'false' },
        icon('i-photo'), entry.manualText ? 'Zutaten erneut fotografieren' : 'Zutaten auf der Packung prüfen');
      capBtn.addEventListener('click', function () {
        capBtn.hidden = true;
        var panel = renderCapture(code, entry, { compact: true });
        capWrap.appendChild(panel);
        var first = panel.querySelector('.capture-photo');
        if (first) first.focus();
      });
      capWrap.appendChild(capBtn);
      content.appendChild(capWrap);
    }

    // --- Links
    var links = h('div', { class: 'links' });
    var editUrl = offSite.site + '/cgi/product.pl?type=edit&code=' + encodeURIComponent(code);
    var addUrl = 'https://world.openfoodfacts.org/cgi/product.pl?type=add&code=' + encodeURIComponent(code);
    if (found && offFamily) {
      links.appendChild(h('a', { class: 'link-row', href: src.url || (offSite.site + '/product/' + encodeURIComponent(code)), target: '_blank', rel: 'noopener' },
        icon('i-external'), 'Auf ' + src.name + ' ansehen', icon('i-chevron', 'chev')));
      if (!hasIngredients(p) || entry.manualText) {
        links.appendChild(h('a', { class: 'link-row', href: editUrl, target: '_blank', rel: 'noopener' },
          icon('i-plus'), 'Zutaten bei ' + src.name + ' eintragen', icon('i-chevron', 'chev')));
      }
    } else {
      links.appendChild(h('a', { class: 'link-row', href: addUrl, target: '_blank', rel: 'noopener' },
        icon('i-plus'), 'Lebensmittel bei Open Food Facts anlegen', icon('i-chevron', 'chev')));
      links.appendChild(h('a', { class: 'link-row', href: 'https://world.openbeautyfacts.org/cgi/product.pl?type=add&code=' + encodeURIComponent(code), target: '_blank', rel: 'noopener' },
        icon('i-plus'), 'Kosmetik bei Open Beauty Facts anlegen', icon('i-chevron', 'chev')));
    }
    content.appendChild(links);

    // --- Datenquelle(n)
    var srcLine = h('p', { class: 'source-line' }, 'Datenquelle: ');
    if (found) srcLine.appendChild(sourceLink(src));
    else srcLine.appendChild(document.createTextNode('nicht gefunden'));
    var ingSrc = entry.manualText ? { id: entry.manualSource === 'ocr' ? 'ocr' : 'manual', name: entry.manualSource === 'ocr' ? 'Eigenes Foto (OCR)' : 'Eigene Eingabe', url: '' }
      : (found && p._ingredientsSource && p._ingredientsSource.name ? p._ingredientsSource : null);
    if (ingSrc) {
      srcLine.appendChild(document.createTextNode(' · Zutaten: '));
      srcLine.appendChild(sourceLink(ingSrc));
    }
    content.appendChild(srcLine);
    content.appendChild(h('p', { class: 'disclaimer', text: 'Einschätzung ohne Gewähr – prüfe im Zweifel die Zutatenliste auf der Packung.' + (offFamily && found ? ' Daten: ' + src.name + ' (ODbL).' : '') }));

    // --- Verlauf aktualisieren
    Store.addHistory({
      code: code,
      name: name || (entry.manualText ? 'Eigene Erfassung' : found ? 'Unbenanntes Produkt' : 'Unbekanntes Produkt'),
      brand: brand,
      img: found ? safeImageUrl(p.image_front_small_url || p.image_front_url) : '',
      verdict: result ? result.verdict : 'unbekannt',
      health: health && Profile.data.entries.length ? health.status : null,
      ts: Date.now()
    });
    updateFavButton();
    focusResult();
  }

  function focusResult() {
    var content = $('result-content');
    window.scrollTo(0, 0);
    try { content.focus({ preventScroll: true }); } catch (e) { content.focus(); }
  }

  function renderVerdict(result) {
    var v = VERDICTS[result.verdict];
    var wrap = h('div', { class: 'verdict v-' + result.verdict, role: 'status' },
      h('div', { class: 'verdict-head' },
        h('span', { class: 'verdict-icon' }, icon(v.icon)),
        h('div', null,
          h('p', { class: 'verdict-kicker', text: v.kicker }),
          h('p', { class: 'verdict-label', text: v.label }))),
      result.summary ? h('p', { class: 'verdict-summary', text: result.summary }) : null);
    if (result.verdict !== 'unbekannt' || result.confidence > 0) {
      var fill = h('div', { class: 'confidence-fill' });
      fill.style.width = result.confidence + '%';
      wrap.appendChild(h('div', { class: 'confidence' },
        h('div', { class: 'confidence-row' }, h('span', { text: 'Sicherheit der Einschätzung' }), h('span', { text: result.confidence + ' %' })),
        h('div', { class: 'confidence-bar', role: 'progressbar', 'aria-label': 'Sicherheit', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(result.confidence) }, fill)));
    }
    return wrap;
  }

  function renderFinding(f) {
    var iconId = f.level === 'bad' ? 'i-x' : f.level === 'warn' ? 'i-alert' : f.level === 'good' ? 'i-check' : 'i-info';
    var title = f.ingredient ? cleanTerm(f.ingredient) : '';
    if (title) title = title.charAt(0).toUpperCase() + title.slice(1);
    return h('li', { class: 'finding l-' + f.level },
      h('span', { class: 'f-icon' }, icon(iconId)),
      h('div', { class: 'f-body' },
        title ? h('p', { class: 'f-name', text: title }) : null,
        f.reason ? h('p', { class: title ? 'f-reason' : 'f-name', text: f.reason }) : null,
        f.origin ? renderOrigin(f.origin) : null,
        f.source ? h('p', { class: 'f-source', text: 'Quelle: ' + sourceLabel(f.source) }) : null));
  }

  /** Zeile „Vegan herstellbar?" – antippen zeigt die Erklärung. */
  var originSeq = 0;
  function renderOrigin(o) {
    var cls, iconId, text;
    if (o.declared) {
      cls = 'o-declared'; iconId = 'i-check';
      text = 'Laut Packung: ' + (o.methods.length ? o.methods.join(', ') : 'vegane Herkunft angegeben');
    } else if (o.veganPossible === true) {
      cls = 'o-yes'; iconId = 'i-leaf';
      // "meist pflanzlich (pflanzlich)" vermeiden: Methode, die schon im Typisch-Text steht, nicht wiederholen
      var ms = o.methods.filter(function (m) { return m !== o.typical; });
      text = 'Vegan herstellbar: ja' + (o.typical ? ' – ' + ORIGIN_TYPICAL[o.typical] : '') +
        (ms.length ? ' (' + (o.typical === 'tierisch' ? 'vegan möglich: ' : '') + ms.join(', ') + ')' : '');
    } else if (o.veganPossible === false) {
      cls = 'o-no'; iconId = 'i-x';
      text = 'Vegan herstellbar: nein';
    } else {
      cls = 'o-unknown'; iconId = 'i-question';
      text = 'Vegane Herstellung: unbekannt';
    }
    var wrap = h('div', { class: 'origin ' + cls });
    if (!o.note) {
      wrap.appendChild(h('span', { class: 'origin-badge' }, icon(iconId), text));
      return wrap;
    }
    var id = 'origin-note-' + (++originSeq);
    var note = h('p', { class: 'origin-note', id: id, hidden: true, text: o.note });
    var btn = h('button', { type: 'button', class: 'origin-badge is-button', 'aria-expanded': 'false', 'aria-controls': id },
      icon(iconId), h('span', { text: text }), icon('i-chevron', 'origin-chev'));
    btn.addEventListener('click', function () {
      var open = note.hidden;
      note.hidden = !open;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    wrap.appendChild(btn);
    wrap.appendChild(note);
    return wrap;
  }

  function sourceLabel(s) {
    var map = {
      labels_tags: 'Siegel auf der Packung',
      ingredients: 'Zutatenanalyse',
      ingredients_text: 'Zutatenliste',
      ingredients_analysis_tags: 'Open-Food-Facts-Analyse',
      additives_tags: 'Zusatzstoffe',
      allergens_tags: 'Allergene',
      categories_tags: 'Kategorie',
      text: 'Zutatenliste',
      manual: 'Deine Eingabe',
      // Quellen-Kennungen der VeganEngine
      zutaten: 'Zutatenliste',
      zusatzstoff: 'Zusatzstoffe',
      allergen: 'Allergenangabe',
      spuren: 'Spurenhinweis',
      label: 'Siegel auf der Packung',
      'off-analyse': 'Open-Food-Facts-Analyse',
      kategorie: 'Produktkategorie'
    };
    return map[s] || s;
  }

  // --- "Für dich"-Karte (Allergien & Unverträglichkeiten)
  var HEALTH_SOURCE = { zutaten: 'Zutatenliste', allergen: 'Allergenangabe', spuren: 'Spurenhinweis', label: 'Siegel/Kennzeichnung' };

  function renderHealth(health) {
    var hasProfile = Profile.data.entries.length > 0;
    var meta = HEALTH[health.status];
    var card = h('section', { class: 'health s-' + health.status, 'aria-labelledby': 'health-title' });
    card.style.setProperty('--hc', meta.color);

    card.appendChild(h('div', { class: 'health-head' },
      h('span', { class: 'health-shield' }, icon('i-shield')),
      h('div', { class: 'health-titles' },
        h('p', { class: 'health-kicker', text: 'Allergie-Check' }),
        h('h3', { class: 'health-title', id: 'health-title', text: 'Für dich' })),
      h('span', { class: 'health-badge' }, icon(meta.icon), hasProfile ? meta.label : 'Kein Profil')));

    if (!hasProfile) {
      card.appendChild(h('p', { class: 'health-summary', text: 'Lege ein Profil an, dann prüfen wir jedes Produkt auch auf deine Allergien und Unverträglichkeiten – roh oder gekocht.' }));
      card.appendChild(h('a', { class: 'btn btn-outline btn-small', href: '#profil' }, icon('i-user'), 'Profil anlegen'));
      return card;
    }

    if (health.summary) card.appendChild(h('p', { class: 'health-summary', text: health.summary }));

    var pr = health.processing;
    card.appendChild(h('p', { class: 'processing p-' + pr.state }, icon('i-flame'),
      h('span', null, h('strong', { text: PROCESSING_LABEL[pr.state] + (pr.reason ? ': ' : '') }),
        // Engine-Text beginnt oft schon mit "Vermutlich erhitzt/verarbeitet:" – Dopplung vermeiden
        (pr.reason || '').replace(/^(Vermutlich (erhitzt\/verarbeitet|roh\/unerhitzt|nicht erhitzt)|Teils erhitzte, teils rohe Bestandteile):\s*/, ''))));

    ['allergie', 'unvertraeglichkeit'].forEach(function (type) {
      var all = health.findings.filter(function (f) { return f.type === type; });
      if (!all.length) return;
      var relevant = all.filter(function (f) { return f.level !== 'good'; });
      var fine = all.filter(function (f) { return f.level === 'good'; });
      var title = type === 'allergie' ? 'Allergien' : 'Unverträglichkeiten';
      var sec = h('div', { class: 'health-group' }, h('h4', { class: 'health-group-title', text: title }));
      if (relevant.length) {
        relevant.sort(function (a, b) { return LEVEL_RANK[b.level] - LEVEL_RANK[a.level]; });
        sec.appendChild(h('ul', { class: 'findings findings-flat' }, relevant.map(renderHealthFinding)));
      }
      if (fine.length) {
        sec.appendChild(h('p', { class: 'health-fine' }, icon('i-check'),
          h('span', null, h('strong', { text: 'Nicht gefunden: ' }), fine.map(function (f) { return f.name || f.entryId; }).join(', '))));
      }
      card.appendChild(sec);
    });
    if (!health.findings.length && health.status === 'unbekannt') {
      card.appendChild(h('p', { class: 'health-fine', text: 'Ohne Zutatenliste können wir dein Profil nicht prüfen.' }));
    }
    card.appendChild(h('p', { class: 'health-note', text: 'Ersetzt keine ärztliche Beratung. Spuren-Angaben sind freiwillig – bei schweren Allergien gilt immer die Packung.' }));
    return card;
  }

  function renderHealthFinding(f) {
    var iconId = f.level === 'bad' ? 'i-x' : f.level === 'warn' ? 'i-alert' : f.level === 'good' ? 'i-check' : 'i-info';
    var pe = Profile.get(f.entryId);
    var chips = [];
    if (f.source && HEALTH_SOURCE[f.source]) chips.push(h('span', { class: 'chip', text: HEALTH_SOURCE[f.source] }));
    if (pe) chips.push(h('span', { class: 'chip chip-heat' }, icon('i-flame'), REACTS_CHIP[pe.reactsTo]));
    if (pe && pe.severity === 'schwer') chips.push(h('span', { class: 'chip chip-severe', text: 'schwer' }));
    var title = f.name || (catalogItem(f.entryId) || {}).name || f.entryId;
    return h('li', { class: 'finding l-' + f.level },
      h('span', { class: 'f-icon' }, icon(iconId)),
      h('div', { class: 'f-body' },
        h('p', { class: 'f-name', text: title + (f.matched && f.matched.toLowerCase() !== title.toLowerCase() ? ' – „' + f.matched + '“' : '') }),
        f.reason ? h('p', { class: 'f-reason', text: f.reason }) : null,
        chips.length ? h('p', { class: 'f-chips' }, chips) : null));
  }

  // --- Ernährungskarte
  var NOVA_TEXT = {
    1: 'Unverarbeitet oder minimal verarbeitet',
    2: 'Verarbeitete Küchenzutaten (z. B. Öl, Zucker, Salz)',
    3: 'Verarbeitete Lebensmittel',
    4: 'Hochverarbeitete Lebensmittel'
  };
  function fmtNum(v) {
    var n = Number(v);
    if (!isFinite(n)) return '–';
    return n.toLocaleString('de-DE', { maximumFractionDigits: n > 0 && n < 1 ? 2 : n < 10 ? 1 : 0 });
  }

  function renderNutrition(n) {
    var card = h('section', { class: 'nutrition', 'aria-labelledby': 'nutrition-title' },
      h('h3', { class: 'section-title', id: 'nutrition-title', text: 'Ernährung' }));
    var box = h('div', { class: 'nutri-card' });

    var scores = h('div', { class: 'scores' });
    // Nutri-Score A–E
    var ns = h('div', { class: 'score-block' }, h('p', { class: 'score-label', text: 'Nutri-Score' }));
    var bar = h('div', { class: 'nutriscore' + (n.nutriscore ? '' : ' is-empty'), role: 'img', 'aria-label': n.nutriscore ? 'Nutri-Score ' + n.nutriscore.toUpperCase() : 'Nutri-Score nicht verfügbar' });
    ['a', 'b', 'c', 'd', 'e'].forEach(function (l) {
      bar.appendChild(h('span', { class: 'ns ns-' + l + (n.nutriscore === l ? ' is-current' : ''), 'aria-hidden': 'true', text: l.toUpperCase() }));
    });
    ns.appendChild(bar);
    if (!n.nutriscore) ns.appendChild(h('p', { class: 'score-text', text: 'Nicht verfügbar' }));
    scores.appendChild(ns);
    // NOVA 1–4
    var nb = h('div', { class: 'score-block' }, h('p', { class: 'score-label', text: 'NOVA-Gruppe' }));
    var nbar = h('div', { class: 'nova' + (n.nova ? '' : ' is-empty'), role: 'img', 'aria-label': n.nova ? 'NOVA-Gruppe ' + n.nova + ': ' + NOVA_TEXT[n.nova] : 'NOVA-Gruppe nicht verfügbar' });
    [1, 2, 3, 4].forEach(function (g) {
      nbar.appendChild(h('span', { class: 'nv nv-' + g + (n.nova === g ? ' is-current' : ''), 'aria-hidden': 'true', text: String(g) }));
    });
    nb.appendChild(nbar);
    nb.appendChild(h('p', { class: 'score-text', text: n.nova ? NOVA_TEXT[n.nova] + (n.novaEstimated ? ' (geschätzt aus den Zutaten)' : '') : 'Nicht verfügbar' }));
    scores.appendChild(nb);
    box.appendChild(scores);

    // Ampel
    if (n.levels.length) {
      box.appendChild(h('p', { class: 'score-text per-note', text: 'Angaben je ' + (n.per || '100 g') + (n.drink ? ' · Ampel nach Grenzwerten für Getränke' : '') }));
      var ul = h('ul', { class: 'traffic', 'aria-label': 'Nährwerte je ' + (n.per || '100 g') });
      n.levels.forEach(function (l) {
        var lvl = ['niedrig', 'mittel', 'hoch'].indexOf(l.level) !== -1 ? l.level : null;
        ul.appendChild(h('li', { class: 'tl tl-' + (lvl || 'none') },
          h('span', { class: 'tl-dot', 'aria-hidden': 'true' }),
          h('span', { class: 'tl-label', text: str(l.label) || str(l.key) }),
          h('span', { class: 'tl-value', text: l.per100 != null ? fmtNum(l.per100) + ' ' + str(l.unit || 'g') : '–' }),
          h('span', { class: 'tl-level', text: lvl ? lvl : 'k. A.' })));
      });
      box.appendChild(ul);
    }

    // Highlights
    if (n.highlights.length) {
      box.appendChild(h('div', { class: 'stats' }, n.highlights.slice(0, 4).map(function (x) {
        return h('div', { class: 'stat' },
          h('span', { class: 'stat-value', text: fmtNum(x.per100) }),
          h('span', { class: 'stat-unit', text: str(x.unit) }),
          h('span', { class: 'stat-label', text: str(x.label) || str(x.key) }));
      })));
    }

    // Tipps
    if (n.tips.length) {
      box.appendChild(h('ul', { class: 'tips' }, n.tips.map(function (t) {
        var lv = t.level === 'good' || t.level === 'warn' ? t.level : 'info';
        return h('li', { class: 'tip t-' + lv }, icon(lv === 'good' ? 'i-check' : lv === 'warn' ? 'i-alert' : 'i-info'), h('span', { text: str(t.text) }));
      })));
    }
    if (n.disclaimer) box.appendChild(h('p', { class: 'nutri-disclaimer', text: n.disclaimer }));
    card.appendChild(box);
    return card;
  }

  // ---------------------------------------------------------------------------
  // Profil-Ansicht
  // ---------------------------------------------------------------------------
  var catalogQuery = '';

  function normSearch(s) {
    return str(s).toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');
  }

  function radioGroup(legend, name, options, value, onChange) {
    var fs = h('fieldset', { class: 'choice' }, h('legend', { class: 'choice-legend', text: legend }));
    var row = h('div', { class: 'choice-row' });
    Object.keys(options).forEach(function (val, i) {
      var id = name + '-' + i;
      var input = h('input', { type: 'radio', name: name, id: id, value: val, class: 'visually-hidden' });
      input.checked = val === value;
      input.addEventListener('change', function () { if (input.checked) onChange(val); });
      row.appendChild(input);
      row.appendChild(h('label', { for: id, class: 'choice-opt', text: options[val] }));
    });
    fs.appendChild(row);
    return fs;
  }

  function renderOwn() {
    var list = $('own-list');
    if (!list) return;
    clear(list);
    var items = OwnStore.all();
    $('own-count').textContent = String(items.length);
    $('own-empty').hidden = items.length > 0;
    items.forEach(function (r) {
      var title = r.name ? (r.brand ? r.name + ' · ' + r.brand : r.name) : 'Barcode ' + r.code;
      var when = r.savedAt ? new Date(r.savedAt).toLocaleDateString('de-DE') : '';
      list.appendChild(h('li', { class: 'own-item' },
        h('a', { class: 'own-link', href: '#produkt-' + r.code },
          h('span', { class: 'own-name', text: title }),
          h('span', { class: 'own-sub', text: (r.source === 'ocr' ? 'Foto (OCR)' : 'Abgetippt') + (when ? ' · ' + when : '') + ' · ' + r.code })),
        h('button', {
          type: 'button', class: 'icon-btn', 'aria-label': 'Eigene Zutaten für ' + title + ' löschen',
          onclick: function () {
            confirmDialog({ title: 'Eigene Zutaten löschen?', text: title + ' – die selbst erfasste Zutatenliste wird von diesem Gerät gelöscht.' }).then(function (yes) {
              if (!yes) return;
              OwnStore.remove(r.code);
              var c = Store.cache[r.code];
              if (c) { delete c.manualText; delete c.manualSource; Store.saveCache(); }
              renderOwn();
              toast('Eigene Zutaten gelöscht');
            });
          }
        }, icon('i-trash'))));
    });
  }

  function renderProfile() {
    renderOwn();
    var list = $('profile-list');
    clear(list);
    var entries = Profile.data.entries;
    $('profile-count').textContent = String(entries.length);
    $('profile-empty').hidden = entries.length > 0;
    $('show-vegan').checked = Profile.settings.showVegan;

    entries.forEach(function (e, idx) {
      var cat = catalogItem(e.id);
      var name = cat ? str(cat.name) : e.id;
      var base = 'pf' + idx;
      var li = h('li', { class: 'pf-item t-' + e.type });
      li.appendChild(h('div', { class: 'pf-head' },
        h('div', null,
          h('p', { class: 'pf-name', text: name }),
          h('p', { class: 'pf-sub', text: TYPE_LABEL[e.type] + ' · ' + SEVERITY_LABEL[e.severity] + ' · ' + REACTS_LABEL[e.reactsTo] })),
        h('button', {
          type: 'button', class: 'icon-btn', 'aria-label': name + ' entfernen',
          onclick: function () { Profile.remove(e.id); renderProfile(); toast(name + ' entfernt'); }
        }, icon('i-trash'))));
      li.appendChild(radioGroup('Art', base + '-type', TYPE_LABEL, e.type, function (v) {
        var patch = { type: v };
        if (v === 'unvertraeglichkeit' && e.reactsTo === 'unbekannt') patch.reactsTo = 'roh-und-gekocht';
        Profile.update(e.id, patch);
        renderProfile();
        var el = $(base + '-type-' + Object.keys(TYPE_LABEL).indexOf(v));
        if (el) el.focus();
      }));
      li.appendChild(h('p', { class: 'pf-explain', text: e.type === 'allergie'
        ? 'Immunreaktion – schon kleinste Mengen und Spuren können relevant sein.'
        : 'Meist dosisabhängig (z. B. Enzymmangel) – kleine Mengen werden oft vertragen.' }));
      li.appendChild(radioGroup('Reagiere auf', base + '-heat', REACTS_LABEL, e.reactsTo, function (v) {
        Profile.update(e.id, { reactsTo: v });
        li.querySelector('.pf-sub').textContent = TYPE_LABEL[e.type] + ' · ' + SEVERITY_LABEL[e.severity] + ' · ' + REACTS_LABEL[v];
      }));
      li.appendChild(radioGroup('Schweregrad', base + '-sev', SEVERITY_LABEL, e.severity, function (v) {
        Profile.update(e.id, { severity: v });
        li.querySelector('.pf-sub').textContent = TYPE_LABEL[e.type] + ' · ' + SEVERITY_LABEL[v] + ' · ' + REACTS_LABEL[e.reactsTo];
      }));
      if (cat && str(cat.heatInfo)) {
        li.appendChild(h('p', { class: 'pf-heat' }, icon('i-flame'), h('span', { text: str(cat.heatInfo) })));
      }
      list.appendChild(li);
    });
    renderCatalog();
    renderUsdaState();
  }

  function renderUsdaState() {
    var k = getUsdaKey();
    $('usda-state').textContent = k ? 'Schlüssel gespeichert (endet auf …' + k.slice(-4) + ').' : 'Kein Schlüssel hinterlegt.';
    $('usda-clear').hidden = !k;
  }

  function renderCatalog() {
    var box = $('catalog');
    clear(box);
    var cat = catalog();
    $('catalog-missing').hidden = cat.length > 0;
    if (!cat.length) { $('catalog-empty').hidden = true; return; }
    var q = normSearch(catalogQuery);
    var shown = 0;
    var groups = GROUPS.slice();
    // unbekannte Gruppen trotzdem anzeigen
    cat.forEach(function (c) {
      if (c && !groups.some(function (g) { return g.id === c.group; })) groups.push({ id: c.group, title: 'Weitere' });
    });
    groups.forEach(function (g) {
      var items = cat.filter(function (c) { return c && c.group === g.id && (!q || normSearch(c.name).indexOf(q) !== -1); });
      if (!items.length) return;
      shown += items.length;
      var wrap = h('div', { class: 'cat-group' }, h('h4', { class: 'cat-title', text: g.title }));
      var chips = h('div', { class: 'cat-chips' });
      items.forEach(function (c) {
        var on = !!Profile.get(c.id);
        chips.appendChild(h('button', {
          type: 'button', class: 'cat-chip', 'aria-pressed': on ? 'true' : 'false',
          onclick: function () {
            if (Profile.get(c.id)) { Profile.remove(c.id); toast(str(c.name) + ' entfernt'); }
            else { Profile.add(c); toast(str(c.name) + ' hinzugefügt'); }
            var y = window.scrollY;
            renderProfile();
            window.scrollTo(0, y);
          }
        }, icon(on ? 'i-check' : 'i-plus'), str(c.name)));
      });
      wrap.appendChild(chips);
      box.appendChild(wrap);
    });
    $('catalog-empty').hidden = shown > 0;
  }

  // --- Quellen-Helfer
  function productSource(entry) {
    var p = entry.product;
    if (p && p._source && p._source.name) return { id: str(p._source.id) || 'off', name: str(p._source.name), url: safeLinkUrl(p._source.url) };
    var legacy = SOURCES.filter(function (x) { return x.id === entry.source; })[0] || SOURCES[0];
    return { id: legacy.id, name: legacy.name, url: legacy.web + '/product/' + encodeURIComponent(p && p.code || '') };
  }
  function sourceSite(id) {
    var info = window.VCSources && window.VCSources.INFO && window.VCSources.INFO[id];
    if (info && info.site) return { name: info.name, site: info.site };
    var legacy = SOURCES.filter(function (x) { return x.id === id; })[0] || SOURCES[0];
    return { name: legacy.name, site: legacy.web };
  }
  function safeLinkUrl(u) {
    u = str(u);
    if (!/^https:\/\//i.test(u)) return '';
    try { return new URL(u).href; } catch (e) { return ''; }
  }
  function sourceLink(src) {
    var url = safeLinkUrl(src.url);
    if (!url) return h('strong', { text: src.name });
    return h('a', { href: url, target: '_blank', rel: 'noopener', text: src.name });
  }

  // --- Alkohol-Hinweis
  function renderAlcohol(p) {
    return h('div', { class: 'hint-card' },
      h('span', { class: 'hint-icon' }, icon('i-alert')),
      h('div', null,
        h('p', { class: 'hint-title', text: 'Wein, Bier & Co.: Zutaten oft unvollständig' }),
        h('p', { class: 'hint-text', text: 'Alkoholische Getränke müssen keine Zutatenliste tragen. Bei der Klärung (Schönung) können Gelatine, Hausenblase (Fischblase), Eiweiß oder Kasein verwendet werden – ohne dass es draufsteht.' }),
        h('a', { class: 'btn btn-outline btn-small', href: window.VCSources.barnivoreUrl(p), target: '_blank', rel: 'noopener' },
          icon('i-external'), 'Bei Barnivore nachsehen'),
        h('p', { class: 'hint-fine', text: 'Barnivore ist eine unabhängige Datenbank zu veganen Getränken. VeganCheck ist nicht mit Barnivore verbunden.' })));
  }

  // --- Hinweis: Bewertung basiert auf eigener Eingabe / eigenem Foto
  function renderManualNote(code, entry, found, offSite) {
    var ocr = entry.manualSource === 'ocr';
    var note = h('div', { class: 'manual-note' }, icon(ocr ? 'i-photo' : 'i-alert'),
      h('div', null,
        h('p', { text: ocr ? 'Diese Bewertung basiert auf deinem Foto der Zutatenliste (Texterkennung). Erkennungsfehler sind möglich.' : 'Diese Bewertung basiert auf der von dir eingegebenen Zutatenliste.' }),
        h('p', { class: 'manual-actions' },
          h('a', { href: (found ? offSite.site + '/cgi/product.pl?type=edit&code=' : 'https://world.openfoodfacts.org/cgi/product.pl?type=add&code=') + encodeURIComponent(code), target: '_blank', rel: 'noopener', text: 'Bei Open Food Facts eintragen – damit alle profitieren' }),
          h('button', {
            type: 'button', class: 'text-btn', onclick: function () {
              var e2 = Object.assign({}, entry);
              delete e2.manualText; delete e2.manualSource;
              OwnStore.remove(code);
              Store.putEntry(code, e2);
              renderEntry(code, e2, {});
              toast('Eigene Zutaten verworfen');
            }
          }, 'Eigene Eingabe verwerfen'))));
    return note;
  }

  // --- Zutaten erfassen: Foto (OCR) oder abtippen
  function renderCapture(code, entry, opts) {
    opts = opts || {};
    var uid = 'cap-' + code + '-' + Math.random().toString(36).slice(2, 7);
    var fromOcr = false;
    var box = h('div', { class: 'capture' + (opts.compact ? ' compact' : '') });
    var fileInput = h('input', { type: 'file', id: uid + '-file', class: 'visually-hidden', accept: 'image/*', capture: 'environment' });
    var photoBtn = h('label', { for: uid + '-file', class: 'btn btn-primary btn-block capture-photo', tabindex: '0', role: 'button' },
      icon('i-photo'), 'Zutatenliste fotografieren');
    photoBtn.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } });
    var progWrap = h('div', { class: 'ocr-progress', hidden: true, role: 'status', 'aria-live': 'polite' });
    var progText = h('p', { class: 'ocr-progress-text', text: 'Texterkennung wird geladen …' });
    var progFill = h('div', { class: 'ocr-progress-fill' });
    var progBar = h('div', { class: 'ocr-progress-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0', 'aria-label': 'Fortschritt Texterkennung' }, progFill);
    progWrap.appendChild(progText);
    progWrap.appendChild(progBar);

    var ta = h('textarea', { id: uid + '-text', class: 'textarea', rows: '5', placeholder: 'z. B. Zucker, Kakaobutter, Vollmilchpulver, Emulgator (Sojalecithine) …', autocapitalize: 'sentences', spellcheck: 'false' });
    var taLabel = h('label', { for: uid + '-text', class: 'capture-label', text: 'Oder Zutatenliste abtippen bzw. einfügen:' });
    var err = h('p', { class: 'field-error', role: 'alert' });
    ta.addEventListener('input', function () { err.textContent = ''; });

    function setProgress(pct, text) {
      progWrap.hidden = false;
      progBar.hidden = false;
      progFill.style.width = Math.round(pct) + '%';
      progBar.setAttribute('aria-valuenow', String(Math.round(pct)));
      if (text) progText.textContent = text;
    }

    fileInput.addEventListener('change', function () {
      var file = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (!file) return;
      if (!window.VCSources || !window.VCSources.ocr) { err.textContent = 'Texterkennung ist nicht verfügbar.'; return; }
      photoBtn.classList.add('is-busy');
      photoBtn.setAttribute('aria-disabled', 'true');
      setProgress(2, 'Texterkennung wird geladen … (beim ersten Mal einige MB)');
      window.VCSources.ocr.recognize(file, function (pr) {
        if (pr.phase === 'laden') setProgress(2 + pr.progress * 38, 'Texterkennung wird geladen …');
        else setProgress(40 + pr.progress * 60, 'Text wird erkannt … ' + Math.round(pr.progress * 100) + ' %');
      }).then(function (r) {
        setProgress(100, r.text ? 'Fertig – bitte Text prüfen und korrigieren.' : 'Kein Text erkannt.');
        progBar.hidden = true;
        if (r.text) {
          ta.value = r.text;
          fromOcr = true;
          taLabel.textContent = 'Erkannter Text – bitte prüfen und korrigieren:';
          ta.focus();
        } else {
          err.textContent = 'Kein Text erkannt. Fotografiere die Zutatenliste gerade, scharf und gut beleuchtet – oder tippe sie ab.';
        }
      }).catch(function (e) {
        progWrap.hidden = true;
        err.textContent = navigator.onLine
          ? 'Texterkennung fehlgeschlagen. Bitte erneut versuchen oder abtippen.'
          : 'Die Texterkennung muss einmalig online geladen werden. Bitte abtippen oder später erneut versuchen.';
        console.warn(e);
      }).finally(function () {
        photoBtn.classList.remove('is-busy');
        photoBtn.removeAttribute('aria-disabled');
      });
    });

    var form = h('form', { novalidate: true, class: 'capture-form' },
      taLabel, ta, err,
      h('button', { type: 'submit', class: 'btn btn-secondary btn-block' }, 'Zutaten prüfen'));
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = str(ta.value);
      if (text.length < 3) { err.textContent = 'Bitte gib die Zutatenliste ein oder fotografiere sie.'; ta.focus(); return; }
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      var e2 = Object.assign({}, entry, { manualText: text.slice(0, 5000), manualSource: fromOcr ? 'ocr' : 'manual' });
      Store.putEntry(code, e2);
      renderEntry(code, e2, {});
    });

    box.appendChild(fileInput);
    box.appendChild(photoBtn);
    box.appendChild(progWrap);
    box.appendChild(form);
    box.appendChild(h('p', { class: 'capture-fine', text: 'Die Texterkennung läuft komplett auf deinem Gerät. Die Zutatenliste wird dauerhaft unter diesem Barcode gespeichert (Profil › Eigene Zutatenlisten).' }));
    return box;
  }

  function renderMissing(code, entry, found, src) {
    var box = h('div', { class: 'missing' });
    box.appendChild(h('span', { class: 'missing-icon' }, icon(found ? 'i-alert' : 'i-box')));
    if (found) {
      box.appendChild(h('h3', { text: 'Keine Zutatenliste hinterlegt' }));
      box.appendChild(h('p', { text: 'Das Produkt ist bei ' + src.name + ' bekannt, aber ohne Zutaten. Fotografiere die Zutatenliste auf der Packung oder tippe sie ab – dann prüfen wir sie für dich.' }));
    } else {
      box.appendChild(h('h3', { text: 'Produkt nicht gefunden' }));
      box.appendChild(h('p', { text: 'Diesen Barcode kennt (noch) keine unserer Datenquellen. Fotografiere die Zutatenliste oder tippe sie ab – wir prüfen sie trotzdem.' }));
    }
    box.appendChild(renderCapture(code, entry, {}));
    return box;
  }

  function updateFavButton() {
    var btn = $('result-fav');
    if (!currentCode) { btn.hidden = true; return; }
    var fav = Store.isFav(currentCode);
    btn.hidden = false;
    btn.setAttribute('aria-pressed', fav ? 'true' : 'false');
    btn.setAttribute('aria-label', fav ? 'Aus Favoriten entfernen' : 'Als Favorit merken');
    btn.querySelector('use').setAttribute('href', fav ? '#i-star-fill' : '#i-star');
  }

  // ---------------------------------------------------------------------------
  // Bundeslebensmittelschlüssel (BLS) – Suche, Detail, Vergleich
  // ---------------------------------------------------------------------------
  var BLS_CITE = 'Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0. Karlsruhe. Lizenz CC BY 4.0. DOI 10.25826/Data20251217-134202-0';
  var VEGAN_MICROS = [
    { re: /b\s*-?12|cobalamin/i, label: 'Vitamin B12' },
    { re: /calcium|kalzium/i, label: 'Calcium' },
    { re: /^iron$|eisen/i, label: 'Eisen' },
    { re: /iod|jod/i, label: 'Jod' },
    { re: /^zinc$|zink/i, label: 'Zink' },
    { re: /omega|n-?3|linolens|epa|dha/i, label: 'Omega-3' },
    { re: /vitamin[\s-]*d\b|calciferol|^vitamin-d$/i, label: 'Vitamin D' },
    { re: /fol/i, label: 'Folat' }
  ];
  var MACRO_KEYS = /^(energy|energy-kcal|energy-kj|fat|saturated-fat|carbohydrates|sugars|fiber|proteins|salt|sodium)$/;
  var blsPrep = '';
  var blsLoadPromise = null;

  function blsAvailable() {
    return !!(window.BLSEngine && typeof window.BLSEngine.load === 'function');
  }
  function blsLoad() {
    if (!blsAvailable()) return Promise.reject(new Error('BLS fehlt'));
    if (window.BLSEngine.isLoaded && window.BLSEngine.isLoaded()) return Promise.resolve();
    if (!blsLoadPromise) {
      blsLoadPromise = Promise.resolve(window.BLSEngine.load()).catch(function (e) { blsLoadPromise = null; throw e; });
    }
    return blsLoadPromise;
  }
  function blsIsSample() {
    try { return !!(window.BLSEngine.isSample && window.BLSEngine.isSample()); } catch (e) { return false; }
  }
  function blsLabels() {
    try { return (window.BLSEngine.nutrientLabels && window.BLSEngine.nutrientLabels()) || {}; } catch (e) { return {}; }
  }
  var BLS_V = {
    vegan: { label: 'vegan', verdict: 'vegan' },
    vegetarisch: { label: 'vegetarisch', verdict: 'nicht-vegan' },
    tierisch: { label: 'tierisch', verdict: 'nicht-vegan' }
  };
  function sampleBanner() {
    return h('p', { class: 'sample-banner' }, icon('i-alert'),
      h('span', { text: 'Testdaten – echte BLS-Daten noch nicht eingespielt.' }));
  }

  // --- Suchansicht
  var blsSearchTimer = null;
  function renderSearchView() {
    var status = $('bls-status');
    if (!blsAvailable()) {
      status.textContent = 'Die Lebensmittel-Datenbank (bls-engine.js) konnte nicht geladen werden.';
      return;
    }
    if (!(window.BLSEngine.isLoaded && window.BLSEngine.isLoaded())) status.textContent = 'Datenbank wird geladen …';
    blsLoad().then(function () {
      $('bls-sample').hidden = !blsIsSample();
      if (blsIsSample()) { clear($('bls-sample')); $('bls-sample').appendChild(icon('i-alert')); $('bls-sample').appendChild(h('span', { text: 'Testdaten – echte BLS-Daten noch nicht eingespielt.' })); }
      runBlsSearch();
    }, function () {
      status.textContent = navigator.onLine ? 'Die Datenbank konnte nicht geladen werden.' : 'Offline: Die Datenbank wurde noch nicht gespeichert. Öffne die Suche einmal mit Internet.';
    });
  }

  function runBlsSearch() {
    var q = str($('bls-query').value);
    var list = $('bls-results');
    var status = $('bls-status');
    clear(list);
    $('bls-examples').hidden = !!q;
    if (!q) { status.textContent = ''; renderPrepChips([]); return; }
    var all = [];
    try { all = window.BLSEngine.search(q, { limit: 80 }) || []; } catch (e) { all = []; }
    renderPrepChips(all);
    var res = blsPrep ? all.filter(function (e) { return e && e.p === blsPrep; }) : all;
    res = res.slice(0, 50);
    status.textContent = res.length ? res.length + ' Treffer'
      : (blsPrep && all.length ? 'Keine Treffer mit dem Filter „' + blsPrep + '“ – ' + all.length + ' Treffer unter „Alle“.'
        : 'Nichts gefunden. Versuche einen allgemeineren Begriff.');
    res.forEach(function (e) {
      if (!e) return;
      var v = BLS_V[e.v];
      var li = h('li', null, h('a', { class: 'bls-item', href: '#bls-' + encodeURIComponent(str(e.c)) },
        h('span', { class: 'bls-dot v-' + (v ? v.verdict : 'unbekannt'), 'aria-hidden': 'true' }),
        h('span', { class: 'bls-text' },
          h('span', { class: 'bls-name', text: str(e.n) }),
          h('span', { class: 'bls-meta', text: [str(e.g), v ? v.label : ''].filter(Boolean).join(' · ') })),
        e.p ? h('span', { class: 'chip', text: str(e.p) }) : null,
        icon('i-chevron', 'chev')));
      list.appendChild(li);
    });
  }

  function renderPrepChips(results) {
    var box = $('bls-prep');
    clear(box);
    var preps = ['roh', 'gekocht'];
    results.forEach(function (e) { if (e && e.p && preps.indexOf(e.p) === -1) preps.push(str(e.p)); });
    if (blsPrep && preps.indexOf(blsPrep) === -1) preps.push(blsPrep);
    [''].concat(preps).forEach(function (pv) {
      box.appendChild(h('button', {
        type: 'button', class: 'filter-chip', 'aria-pressed': blsPrep === pv ? 'true' : 'false',
        onclick: function () { blsPrep = pv; runBlsSearch(); }
      }, pv ? pv.charAt(0).toUpperCase() + pv.slice(1) : 'Alle'));
    });
  }

  // --- Detailansicht #bls-<code>
  function showBls(code) {
    var token = ++loadToken;
    currentCode = null;
    $('result-fav').hidden = true;
    $('result-title').textContent = 'Lebensmittel';
    var content = $('result-content');
    renderSkeleton(content);
    if (!blsAvailable()) { renderBlsError(content, 'Die Lebensmittel-Datenbank konnte nicht geladen werden.'); return; }
    blsLoad().then(function () {
      if (token !== loadToken) return;
      var e = null;
      try { e = window.BLSEngine.get(code); } catch (err) { e = null; }
      if (!e) { renderBlsError(content, 'Dieses Lebensmittel wurde nicht gefunden.'); return; }
      renderBls(e);
    }, function () {
      if (token !== loadToken) return;
      renderBlsError(content, 'Die Datenbank konnte nicht geladen werden. Bitte mit Internet erneut öffnen.');
    });
  }

  function renderBlsError(content, msg) {
    clear(content);
    content.appendChild(h('div', { class: 'error-box' },
      h('h3', { text: 'Nicht verfügbar' }), h('p', { text: msg }),
      h('a', { class: 'btn btn-primary', href: '#suche' }, 'Zur Suche')));
  }

  function renderBls(e) {
    var content = $('result-content');
    clear(content);
    var name = str(e.n);
    $('result-title').textContent = name;
    var v = BLS_V[e.v];
    var off = null;
    try { off = window.BLSEngine.toOffLikeProduct(e); } catch (err) { off = null; }

    content.appendChild(h('div', { class: 'product' },
      h('div', { class: 'product-img bls-img' }, icon('i-leaf')),
      h('div', { class: 'product-info' },
        h('p', { class: 'product-name', text: name }),
        e.g ? h('p', { class: 'product-brand', text: str(e.g) }) : null,
        h('p', { class: 'product-code' },
          e.p ? h('span', { class: 'chip accent', text: str(e.p) }) : null,
          h('span', { class: 'chip', text: 'BLS ' + str(e.c) })))));
    if (blsIsSample()) content.appendChild(sampleBanner());

    // roh / gegart nebeneinander
    var siblings = [];
    try {
      var base = name.split(',')[0].trim();
      siblings = (window.BLSEngine.search(base, { limit: 30 }) || []).filter(function (x) {
        return x && x.c !== e.c && str(x.n).split(',')[0].trim().toLowerCase() === base.toLowerCase();
      }).slice(0, 4);
    } catch (err) { siblings = []; }
    if (siblings.length) {
      var row = h('div', { class: 'prep-switch', role: 'group', 'aria-label': 'Andere Zubereitungen' },
        h('span', { class: 'prep-current', 'aria-current': 'page', text: e.p || name }));
      siblings.forEach(function (x) {
        row.appendChild(h('a', { class: 'prep-link', href: '#bls-' + encodeURIComponent(str(x.c)), text: str(x.p) || str(x.n) }));
      });
      content.appendChild(row);
    }

    // Für dich
    var health = null;
    if (off && healthAvailable()) {
      try { health = normalizeHealth(window.HealthEngine.checkProduct(off, { entries: Profile.data.entries.slice() })); }
      catch (err) { health = null; }
    }
    var healthCard = health ? renderHealth(health) : null;
    if (healthCard && health.status === 'meiden') content.appendChild(healthCard);

    // Vegan
    if (Profile.settings.showVegan) {
      var vr = null;
      if (v) {
        vr = normalizeResult({
          verdict: v.verdict, confidence: 90,
          summary: e.v === 'vegan' ? 'Laut BLS-Einordnung ein pflanzliches Lebensmittel.' : e.v === 'vegetarisch' ? 'Enthält tierische Bestandteile wie Milch oder Ei (vegetarisch, nicht vegan).' : 'Tierisches Lebensmittel.',
          findings: [], traces: []
        });
      } else if (off) {
        vr = analyze({ status: 'found', product: off });
      }
      if (vr) content.appendChild(renderVerdict(vr));
    }
    if (healthCard && health.status !== 'meiden') content.appendChild(healthCard);

    // Ernährung
    var nutrition = off ? runNutrition({ status: 'found', product: off }) : null;
    if (nutrition) content.appendChild(renderNutrition(nutrition));

    // Mikronährstoffe
    content.appendChild(renderMicros(e));

    content.appendChild(h('p', { class: 'source-line' }, 'Datenquelle: ', h('a', { href: 'https://blsdb.de', target: '_blank', rel: 'noopener', text: 'Bundeslebensmittelschlüssel (BLS 4.0)' })));
    content.appendChild(h('p', { class: 'disclaimer', text: BLS_CITE + '. Durchschnittswerte, keine Angaben zu einem konkreten Produkt.' }));
    focusResult();
  }

  function isVeganMicro(key, label) {
    for (var i = 0; i < VEGAN_MICROS.length; i++) {
      if (VEGAN_MICROS[i].re.test(key) || VEGAN_MICROS[i].re.test(label)) return true;
    }
    return false;
  }

  function renderMicros(e) {
    var labels = blsLabels();
    var k = e.k || {};
    var rows = Object.keys(k).filter(function (key) { return !MACRO_KEYS.test(key) && k[key] != null && isFinite(Number(k[key])); }).map(function (key) {
      var meta = labels[key] || {};
      var label = str(meta.label) || key;
      return { key: key, label: label, unit: str(meta.unit), value: Number(k[key]), star: isVeganMicro(key, label) };
    });
    rows.sort(function (a, b) { return (b.star - a.star) || a.label.localeCompare(b.label, 'de'); });
    var sec = h('section', { class: 'section', 'aria-labelledby': 'micro-title' },
      h('h3', { class: 'section-title', id: 'micro-title', text: 'Mikronährstoffe je 100 g' }));
    if (!rows.length) {
      sec.appendChild(h('p', { class: 'profile-empty', text: 'Keine Mikronährstoffdaten vorhanden.' }));
      return sec;
    }
    var table = h('table', { class: 'micro-table' },
      h('thead', null, h('tr', null, h('th', { scope: 'col', text: 'Nährstoff' }), h('th', { scope: 'col', class: 'num', text: 'Menge' }))));
    var tb = h('tbody');
    rows.forEach(function (r) {
      tb.appendChild(h('tr', { class: r.star ? 'is-key' : '' },
        h('th', { scope: 'row' }, r.star ? h('span', { class: 'micro-star', title: 'Für vegane Ernährung besonders wichtig' }, icon('i-star-fill')) : null, r.label,
          r.star ? h('span', { class: 'visually-hidden', text: ' (für vegane Ernährung wichtig)' }) : null),
        h('td', { class: 'num', text: fmtNum(r.value) + (r.unit ? ' ' + r.unit : '') })));
    });
    table.appendChild(tb);
    sec.appendChild(h('div', { class: 'micro-card' }, table,
      h('p', { class: 'micro-note' }, icon('i-star-fill'), h('span', { text: 'Für vegane Ernährung besonders wichtig: B12, Calcium, Eisen, Jod, Zink, Omega-3, Vitamin D, Folat.' }))));
    return sec;
  }

  // --- Vergleich Barcode-Produkt ↔ BLS-Durchschnitt
  function attachBlsComparison(code, product, slot, hasNutrition) {
    var myToken = loadToken;
    blsLoad().then(function () {
      if (myToken !== loadToken || currentCode !== code || !slot.isConnected) return;
      var cmp = null;
      try { cmp = window.BLSEngine.compareToProduct(product); } catch (e) { cmp = null; }
      if (!cmp || !cmp.entry) return;
      var e = cmp.entry;
      var link = h('a', { href: '#bls-' + encodeURIComponent(str(e.c)), text: str(e.n) });
      if (!hasNutrition) {
        var off = null;
        try { off = window.BLSEngine.toOffLikeProduct(e); } catch (err) { off = null; }
        var n = off ? runNutrition({ status: 'found', product: off }) : null;
        if (!n) return;
        var card = renderNutrition(n);
        card.classList.add('is-bls');
        var title = card.querySelector('.section-title');
        if (title) title.textContent = 'Ernährung (Durchschnittswert)';
        card.insertBefore(h('p', { class: 'bls-avg-note' }, icon('i-info'),
          h('span', null, 'Durchschnittswert laut BLS für ‚', link, '‘ – nicht dieses Produkt.' + (blsIsSample() ? ' (Testdaten)' : ''))), card.children[1]);
        slot.appendChild(card);
        return;
      }
      var parts = (cmp.diffs || []).filter(function (d) {
        return d && isFinite(Number(d.product)) && isFinite(Number(d.bls)) && Number(d.bls) > 0;
      }).map(function (d) {
        var pct = Math.round((Number(d.product) - Number(d.bls)) / Number(d.bls) * 100);
        // winzige absolute Unterschiede (0,01 vs. 0,002 g Salz) nicht als "+400 %" zeigen
        var minAbs = { 'energy-kcal': 10, salt: 0.1 }[d.key] || (/^(fat|saturated-fat|carbohydrates|sugars|fiber|proteins)$/.test(d.key) ? 0.5 : 0);
        return { label: str(d.label) || str(d.key), pct: pct, key: d.key, big: Math.abs(Number(d.product) - Number(d.bls)) >= minAbs };
      }).filter(function (d) { return d.big && Math.abs(d.pct) >= 5; });
      parts.sort(function (a, b) { return Math.abs(b.pct) - Math.abs(a.pct); });
      if (!parts.length) {
        slot.appendChild(h('p', { class: 'bls-compare' }, 'Im Vergleich zum Durchschnitt (BLS: ', link, '): keine nennenswerten Unterschiede.'));
        return;
      }
      var p = h('p', { class: 'bls-compare' }, 'Im Vergleich zum Durchschnitt (BLS: ', link, '): ');
      parts.slice(0, 4).forEach(function (d, i) {
        if (i) p.appendChild(document.createTextNode(', '));
        var sign = d.pct > 0 ? '+' : '−';
        var worse = /sugar|zucker|salt|salz|fat|fett/i.test(d.key + d.label) ? d.pct > 0 : d.pct < 0;
        p.appendChild(h('span', { class: worse ? 'cmp-worse' : 'cmp-better', text: d.label + ' ' + sign + Math.abs(d.pct) + ' %' }));
      });
      if (blsIsSample()) p.appendChild(document.createTextNode(' (Testdaten)'));
      slot.appendChild(p);
    }).catch(function () { /* still ignorieren */ });
  }

  // ---------------------------------------------------------------------------
  // Tierversuche / cruelty-free (cf-engine.js)
  // ---------------------------------------------------------------------------
  var CF_STATUS = {
    'cruelty-free':       { label: 'Cruelty-free',          icon: 'i-check',    cls: 'cf-ok' },
    'nicht-cruelty-free': { label: 'Nicht cruelty-free',    icon: 'i-x',        cls: 'cf-bad' },
    'unklar':             { label: 'Unklar',                icon: 'i-question', cls: 'cf-unknown' }
  };
  var CF_VEGAN = { 'alle Produkte': 'alle Produkte vegan', 'teilweise': 'teilweise vegan', 'nein': 'nicht vegan', 'unklar': 'vegan: unklar' };
  var CF_FALLBACK_LINKS = [
    { name: 'Leaping Bunny', url: 'https://www.leapingbunny.org' },
    { name: 'PETA Beauty Without Bunnies', url: 'https://crueltyfree.peta.org' }
  ];
  var cfLoadPromise = null;
  var cfMeta = null;
  var cfMetaPromise = null;

  function cfAvailable() { return !!(window.CFEngine && typeof window.CFEngine.load === 'function'); }
  function cfLoad() {
    if (!cfAvailable()) return Promise.reject(new Error('CF fehlt'));
    if (!cfLoadPromise) cfLoadPromise = Promise.resolve(window.CFEngine.load()).catch(function (e) { cfLoadPromise = null; throw e; });
    return cfLoadPromise;
  }
  /** Meta-Daten (Methodik, Zertifikate, Haftung): aus der Engine oder data/cruelty-free-meta.json */
  function cfLoadMeta() {
    if (cfMeta) return Promise.resolve(cfMeta);
    if (cfMetaPromise) return cfMetaPromise;
    var fromEngine = window.CFEngine && (typeof window.CFEngine.getMeta === 'function' ? window.CFEngine.getMeta() : window.CFEngine.meta);
    cfMetaPromise = Promise.resolve(fromEngine).then(function (m) {
      if (m && typeof m === 'object') return m;
      return fetch('data/cruelty-free-meta.json', { credentials: 'omit' }).then(function (r) { return r.ok ? r.json() : {}; });
    }).catch(function () { return {}; }).then(function (m) { cfMeta = m || {}; return cfMeta; });
    return cfMetaPromise;
  }
  function metaText(m, keys) {
    for (var i = 0; i < keys.length; i++) {
      var v = m && m[keys[i]];
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (Array.isArray(v)) return v.map(function (x) { return typeof x === 'string' ? x : (x && (x.text || x.name)) || ''; }).filter(Boolean).join(' ');
      if (v && typeof v === 'object' && (v.text || v.de)) return str(v.text || v.de);
    }
    return '';
  }
  /** "Selbst prüfen"-Links: aus meta (selfCheck/links/certs[].searchUrl), sonst Fallback. */
  function cfSelfCheckLinks(m) {
    var out = [];
    var lists = [m && m.selfCheck, m && m.self_check, m && m.links, m && m.searches];
    lists.forEach(function (l) {
      if (!Array.isArray(l)) return;
      l.forEach(function (x) { if (x && safeLinkUrl(x.url)) out.push({ name: str(x.name || x.label) || x.url, url: safeLinkUrl(x.url) }); });
    });
    var certs = (m && Array.isArray(m.certs) ? m.certs : m && Array.isArray(m.certificates) ? m.certificates : []);
    certs.forEach(function (c) {
      var u = safeLinkUrl(c && (c.searchUrl || c.search || c.url));
      if (u && !out.some(function (o) { return o.url === u; })) out.push({ name: str(c.name), url: u });
    });
    return out.length ? out.slice(0, 6) : CF_FALLBACK_LINKS;
  }
  function cfCerts(m) {
    var c = (m && (m.certs || m.certificates)) || (window.CFEngine && window.CFEngine.CERTS) || [];
    return Array.isArray(c) ? c : (typeof c === 'object' ? Object.keys(c).map(function (k) { return Object.assign({ id: k }, c[k]); }) : []);
  }

  function attachCrueltyFree(code, p, slot, isNonFood) {
    var myToken = loadToken;
    Promise.all([cfLoad(), cfLoadMeta()]).then(function (res) {
      if (myToken !== loadToken || currentCode !== code || !slot.isConnected) return;
      var hit = null;
      try { hit = str(p.brands) ? window.CFEngine.lookupBrand(p.brands) : null; } catch (e) { hit = null; }
      if (!hit && !isNonFood) return;
      clear(slot);
      slot.appendChild(renderCfCard(code, p, hit, res[1], isNonFood, slot));
    }).catch(function () { /* still */ });
  }

  function renderCfCard(code, p, hit, meta, isNonFood, slot) {
    var e = hit && hit.entry;
    var st = e && CF_STATUS[e.status] ? e.status : 'unklar';
    var stMeta = CF_STATUS[st];
    var card = h('section', { class: 'cf-card ' + (e ? stMeta.cls : 'cf-unknown'), 'aria-labelledby': 'cf-title' });
    card.appendChild(h('div', { class: 'cf-head' },
      h('span', { class: 'cf-icon' }, icon('i-rabbit')),
      h('div', { class: 'health-titles' },
        h('p', { class: 'health-kicker', text: 'Cruelty-free' }),
        h('h3', { class: 'health-title', id: 'cf-title', text: 'Tierversuche' })),
      h('span', { class: 'cf-badge' }, icon(e ? stMeta.icon : 'i-question'), e ? stMeta.label : 'Unbekannt')));

    if (e) {
      var brandLine = h('p', { class: 'cf-brand' }, h('strong', { text: str(e.brand) }));
      if (e.custom) brandLine.appendChild(h('span', { class: 'chip chip-custom', text: 'eigener Eintrag' }));
      if (hit.confidence != null && Number(hit.confidence) < 0.8) brandLine.appendChild(h('span', { class: 'chip', text: 'Zuordnung unsicher' }));
      if (e.vegan && CF_VEGAN[e.vegan]) brandLine.appendChild(h('span', { class: 'chip', text: CF_VEGAN[e.vegan] }));
      card.appendChild(brandLine);

      var owner = str(e.owner) || str(e.parent);
      if (e.parentTests === true) {
        card.appendChild(h('p', { class: 'cf-warn' }, icon('i-alert'),
          h('span', { text: st === 'cruelty-free'
            ? 'Marke zertifiziert, Konzern ' + (owner || '(Mutterkonzern)') + ' nicht – der Konzern führt oder beauftragt Tierversuche für andere Marken.'
            : 'Der Konzern ' + (owner || '') + ' führt oder beauftragt Tierversuche.' })));
      } else if (owner && owner.toLowerCase() !== str(e.brand).toLowerCase()) {
        card.appendChild(h('p', { class: 'cf-line', text: 'Gehört zu: ' + owner }));
      }
      if (e.chinaMainland === true) {
        card.appendChild(h('p', { class: 'cf-line', text: 'Verkauf in Festland-China – dort können für bestimmte Produkte Tierversuche vorgeschrieben sein.' }));
      }
      var certs = Array.isArray(e.certs) ? e.certs.filter(Boolean) : [];
      if (certs.length) {
        var chips = h('p', { class: 'cf-certs' });
        certs.forEach(function (c) {
          var u = safeLinkUrl(c.url);
          var label = str(c.name) + (c.checked ? ' · geprüft ' + fmtDateIso(c.checked) : '');
          chips.appendChild(u ? h('a', { class: 'chip chip-cert', href: u, target: '_blank', rel: 'noopener' }, icon('i-shield'), label)
            : h('span', { class: 'chip chip-cert' }, icon('i-shield'), label));
        });
        card.appendChild(chips);
      } else if (st === 'cruelty-free') {
        card.appendChild(h('p', { class: 'cf-line', text: 'Kein Zertifikat hinterlegt.' }));
      }
      if (str(e.note)) card.appendChild(h('p', { class: 'cf-note', text: str(e.note) }));
      var srcs = Array.isArray(e.sources) ? e.sources.map(safeLinkUrl).filter(Boolean) : [];
      if (srcs.length) {
        var sp = h('p', { class: 'cf-sources' }, 'Quellen: ');
        srcs.slice(0, 4).forEach(function (u, i) {
          if (i) sp.appendChild(document.createTextNode(', '));
          var host = u; try { host = new URL(u).hostname.replace(/^www\./, ''); } catch (er) { /* egal */ }
          sp.appendChild(h('a', { href: u, target: '_blank', rel: 'noopener', text: host }));
        });
        card.appendChild(sp);
      }
      if (e.custom) {
        card.appendChild(h('button', {
          type: 'button', class: 'text-btn danger', onclick: function () {
            try { window.CFEngine.removeCustom(e.brand); } catch (er) { /* egal */ }
            toast('Eigener Eintrag entfernt');
            clear(slot);
            slot.appendChild(renderCfCard(code, p, safeLookup(p.brands), meta, isNonFood, slot));
          }
        }, 'Eigenen Eintrag entfernen'));
      }
    } else {
      card.appendChild(h('p', { class: 'health-summary', text: str(p.brands) ? 'Marke „' + productBrand(p) + '“ ist nicht in der Datenbank.' : 'Keine Marke angegeben – Tierversuche können nicht geprüft werden.' }));
      var addBtn = h('button', { type: 'button', class: 'btn btn-outline btn-small' }, icon('i-plus'), 'Marke eintragen');
      addBtn.addEventListener('click', function () {
        addBtn.hidden = true;
        var form = renderCfForm(p, function () {
          clear(slot);
          slot.appendChild(renderCfCard(code, p, safeLookup(p.brands), meta, isNonFood, slot));
        });
        addBtn.parentNode.insertBefore(form, addBtn.nextSibling);
        var first = form.querySelector('input');
        if (first) first.focus();
      });
      card.appendChild(addBtn);
    }

    var links = cfSelfCheckLinks(meta);
    card.appendChild(h('div', { class: 'cf-self' },
      h('p', { class: 'cf-self-title', text: 'Selbst prüfen' }),
      h('p', { class: 'cf-self-links' }, links.map(function (l) {
        return h('a', { class: 'chip chip-link', href: l.url, target: '_blank', rel: 'noopener' }, icon('i-external'), l.name);
      }))));
    var disc = metaText(meta, ['disclaimer', 'haftungsausschluss', 'haftung']);
    card.appendChild(h('p', { class: 'health-note', text: (disc || 'Angaben ohne Gewähr.') + ' Cruelty-free heißt nicht automatisch vegan.' }));
    return card;
  }

  function safeLookup(brands) {
    try { return str(brands) ? window.CFEngine.lookupBrand(brands) : null; } catch (e) { return null; }
  }
  function fmtDateIso(d) {
    var t = Date.parse(d);
    return isFinite(t) ? new Date(t).toLocaleDateString('de-DE', { month: '2-digit', year: 'numeric' }) : str(d);
  }

  var cfFormSeq = 0;
  function renderCfForm(p, onDone) {
    var id = 'cff' + (++cfFormSeq);
    var brand = h('input', { id: id + '-brand', class: 'input', type: 'text', autocomplete: 'off', value: productBrand(p).split(',')[0] || '' });
    var url = h('input', { id: id + '-url', class: 'input', type: 'url', inputmode: 'url', autocomplete: 'off', placeholder: 'https://…' });
    var note = h('textarea', { id: id + '-note', class: 'textarea', rows: '2', placeholder: 'z. B. „Leaping-Bunny-Liste, geprüft 12/2026“' });
    note.style.minHeight = '72px';
    var err = h('p', { class: 'field-error', role: 'alert' });
    var statusGroup = radioGroup('Status', id + '-st', { 'cruelty-free': 'Cruelty-free', 'nicht-cruelty-free': 'Mit Tierversuchen', 'unklar': 'Unklar' }, 'unklar', function () {});
    var form = h('form', { class: 'cf-form', novalidate: true },
      h('label', { for: id + '-brand', class: 'capture-label', text: 'Marke' }), brand,
      statusGroup,
      h('label', { for: id + '-url', class: 'capture-label', text: 'Quelle (Link, Pflicht)' }), url,
      h('label', { for: id + '-note', class: 'capture-label', text: 'Notiz (optional)' }), note,
      err,
      h('button', { type: 'submit', class: 'btn btn-primary btn-block' }, 'Eintrag speichern'),
      h('p', { class: 'capture-fine', text: 'Wird nur auf diesem Gerät gespeichert und als „eigener Eintrag“ gekennzeichnet.' }));
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var b = str(brand.value), u = safeLinkUrl(url.value);
      var checked = form.querySelector('input[name="' + id + '-st"]:checked');
      if (!b) { err.textContent = 'Bitte die Marke angeben.'; brand.focus(); return; }
      if (!u) { err.textContent = 'Bitte eine Quelle als https-Link angeben.'; url.focus(); return; }
      try {
        window.CFEngine.addCustom({
          brand: b, aliases: [], owner: '', parent: '', status: checked ? checked.value : 'unklar',
          certs: [], vegan: 'unklar', parentTests: null, chinaMainland: null, categories: [],
          note: str(note.value).slice(0, 500), sources: [u], custom: true
        });
      } catch (e) { err.textContent = 'Speichern fehlgeschlagen.'; return; }
      toast('Marke eingetragen');
      onDone();
    });
    return form;
  }

  // --- Info: durchsuchbare Markenliste
  var cfInfoReady = false;
  var cfSearchTimer = null;
  function renderCfInfo() {
    var box = $('cf-info');
    if (!box) return;
    if (!cfAvailable()) { $('cf-brand-status').textContent = 'Die Marken-Datenbank (cf-engine.js) konnte nicht geladen werden.'; return; }
    $('cf-brand-status').textContent = 'Wird geladen …';
    Promise.all([cfLoad(), cfLoadMeta()]).then(function (res) {
      var m = res[1];
      var method = metaText(m, ['methodology', 'methodik', 'method']);
      $('cf-method').textContent = method;
      $('cf-method').hidden = !method;
      var certBox = $('cf-certs');
      clear(certBox);
      cfCerts(m).forEach(function (c) {
        if (!c || !str(c.name)) return;
        var u = safeLinkUrl(c.url || c.searchUrl);
        certBox.appendChild(h('li', null,
          u ? h('a', { href: u, target: '_blank', rel: 'noopener', text: str(c.name) }) : h('strong', { text: str(c.name) }),
          str(c.description || c.erklaerung || c.text) ? ' – ' + str(c.description || c.erklaerung || c.text) : ''));
      });
      $('cf-certs-wrap').hidden = !certBox.children.length;
      cfInfoReady = true;
      runCfBrandSearch();
    }, function () {
      $('cf-brand-status').textContent = 'Die Marken-Datenbank konnte nicht geladen werden.';
    });
  }
  function runCfBrandSearch() {
    if (!cfInfoReady) return;
    var list = $('cf-brand-list');
    clear(list);
    var q = str($('cf-brand-q').value);
    var res = [];
    try { res = window.CFEngine.searchBrands(q) || []; } catch (e) { res = []; }
    res = res.slice(0, 60);
    $('cf-brand-status').textContent = res.length ? (q ? res.length + ' Treffer' : 'Auswahl – tippe zum Suchen') : 'Keine Marke gefunden.';
    res.forEach(function (e) {
      if (!e) return;
      var st = CF_STATUS[e.status] ? e.status : 'unklar';
      var certs = Array.isArray(e.certs) ? e.certs.map(function (c) { return c && str(c.name); }).filter(Boolean).join(', ') : '';
      list.appendChild(h('li', { class: 'cf-row' },
        h('span', { class: 'cf-dot ' + CF_STATUS[st].cls, 'aria-hidden': 'true' }),
        h('span', { class: 'bls-text' },
          h('span', { class: 'bls-name' }, str(e.brand), e.custom ? h('span', { class: 'chip chip-custom', text: 'eigener Eintrag' }) : null),
          h('span', { class: 'bls-meta', text: [CF_STATUS[st].label, certs, e.owner && str(e.owner) !== str(e.brand) ? 'Konzern: ' + str(e.owner) : ''].filter(Boolean).join(' · ') }))));
    });
  }

  // ---------------------------------------------------------------------------
  // Verlauf
  // ---------------------------------------------------------------------------
  var historyFilter = 'all';

  function renderHistory() {
    var list = $('history-list');
    clear(list);
    var all = Store.history;
    var items = historyFilter === 'fav' ? all.filter(function (x) { return x.fav; }) : all;
    $('history-clear').hidden = all.length === 0;
    $('history-filter').hidden = all.length === 0;
    Array.prototype.forEach.call(document.querySelectorAll('#history-filter .seg'), function (b) {
      b.setAttribute('aria-selected', b.getAttribute('data-filter') === historyFilter ? 'true' : 'false');
    });

    var empty = $('history-empty');
    if (!items.length) {
      empty.hidden = false;
      var favMode = all.length > 0 && historyFilter === 'fav';
      $('history-empty-title').textContent = favMode ? 'Noch keine Favoriten' : 'Noch nichts gescannt';
      $('history-empty-text').textContent = favMode
        ? 'Tippe auf den Stern bei einem Produkt, um es hier zu sammeln.'
        : 'Deine gescannten Produkte erscheinen hier – auch offline.';
      return;
    }
    empty.hidden = true;

    items.forEach(function (it) {
      var verdict = VERDICTS[it.verdict] ? it.verdict : 'unbekannt';
      // Allergie-Status mit aktuellem Profil neu bewerten (Profil kann sich geändert haben)
      var hs = null;
      if (Profile.data.entries.length) {
        var ce = Store.getEntry(it.code);
        var hr = ce ? runHealth(ce) : null;
        hs = hr ? hr.status : (HEALTH[it.health] ? it.health : null);
      }
      var thumb = h('span', { class: 'h-thumb' });
      var src = safeImageUrl(it.img);
      if (src) {
        var img = h('img', { src: src, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
        img.addEventListener('error', function () { clear(thumb); thumb.appendChild(icon('i-box')); });
        thumb.appendChild(img);
      } else thumb.appendChild(icon('i-box'));

      var li = h('li', { class: 'h-item' });
      li.style.setProperty('--vc', VERDICT_COLORS[verdict]);
      var meta = [it.brand, formatDate(it.ts)].filter(Boolean).join(' · ');
      li.appendChild(h('button', {
        type: 'button', class: 'h-open',
        'aria-label': (it.name || 'Produkt') + ', ' + VERDICTS[verdict].short + (hs ? ', für dich: ' + HEALTH[hs].label : '') + ', ' + formatDate(it.ts),
        onclick: function () { openProduct(it.code); }
      },
        thumb,
        h('span', { class: 'h-text' },
          h('span', { class: 'h-name', text: it.name || 'Produkt' }),
          h('span', { class: 'h-verdict' },
            h('span', { class: 'dot v-' + verdict }), VERDICTS[verdict].short,
            hs ? h('span', { class: 'h-health' }, h('span', { class: 'dot hd-' + hs }), HEALTH[hs].label) : null),
          h('span', { class: 'h-meta', text: meta }))));
      li.appendChild(h('span', { class: 'h-actions' },
        h('button', {
          type: 'button', class: 'icon-btn', 'aria-pressed': it.fav ? 'true' : 'false',
          'aria-label': it.fav ? 'Aus Favoriten entfernen' : 'Als Favorit merken',
          onclick: function () {
            Store.updateHistory(it.code, { fav: !it.fav });
            renderHistory();
          }
        }, icon(it.fav ? 'i-star-fill' : 'i-star')),
        h('button', {
          type: 'button', class: 'icon-btn', 'aria-label': 'Aus Verlauf löschen',
          onclick: function () {
            Store.removeHistory(it.code);
            renderHistory();
            toast('Eintrag gelöscht');
          }
        }, icon('i-trash'))));
      list.appendChild(li);
    });
  }

  // ---------------------------------------------------------------------------
  // Router (Hash)
  // ---------------------------------------------------------------------------
  var Router = {
    current: null,
    previous: null,
    handle: function () {
      var hash = decodeURIComponent(location.hash.replace(/^#/, ''));
      var view = 'scan', code = null, blsCode = null;
      if (hash === 'verlauf') view = 'history';
      else if (hash === 'info') view = 'info';
      else if (hash === 'profil') view = 'profile';
      else if (hash === 'suche') view = 'search';
      else if (/^bls-[A-Za-z0-9._-]{1,40}$/.test(hash)) { view = 'result'; blsCode = hash.slice(4); }
      else if (/^produkt-\d{6,14}$/.test(hash)) { view = 'result'; code = hash.slice(8); }
      else if (hash && hash !== 'scan') { history.replaceState(null, '', '#scan'); }

      this.previous = this.current;
      this.current = view;

      Array.prototype.forEach.call(document.querySelectorAll('.view'), function (v) {
        v.hidden = v.getAttribute('data-view') !== view;
      });
      document.body.classList.toggle('on-scan', view === 'scan');
      var tabFor = view === 'result' ? null : view === 'search' ? 'scan' : view;
      Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
        if (t.getAttribute('data-tab') === tabFor) t.setAttribute('aria-current', 'page');
        else t.removeAttribute('aria-current');
      });
      ManualSheet.close();

      if (view === 'scan') {
        $('camera').classList.remove('is-hit');
        maybeStartCamera();
      } else {
        Scanner.stop();
      }
      if (view === 'history') renderHistory();
      if (view === 'profile') renderProfile();
      if (view === 'info') renderCfInfo();
      if (view === 'search') renderSearchView();
      if (view === 'result' && blsCode) showBls(blsCode);
      else if (view === 'result') showProduct(code);
      else { loadToken++; UI.loading(false); currentCode = null; }
      if (view !== 'result') window.scrollTo(0, 0);
    }
  };

  /** Kamera automatisch starten, wenn bereits erlaubt – sonst Start-Button zeigen. */
  function maybeStartCamera() {
    if (document.hidden) return;
    if (!window.isSecureContext) { UI.cameraState('insecure'); return; }
    if (!Scanner.supportsCamera()) { UI.cameraState('unsupported'); return; }
    var remembered = false;
    try { remembered = localStorage.getItem(LS.camOk) === '1'; } catch (e) { /* egal */ }
    if (remembered) { Scanner.start(); return; }
    if (navigator.permissions && navigator.permissions.query) {
      navigator.permissions.query({ name: 'camera' }).then(function (st) {
        if (Router.current !== 'scan') return;
        if (st.state === 'granted') Scanner.start();
        else if (st.state === 'denied') UI.cameraState('denied');
        else UI.cameraState('idle');
      }, function () { UI.cameraState('idle'); });
    } else {
      UI.cameraState('idle');
    }
  }

  // ---------------------------------------------------------------------------
  // Initialisierung
  // ---------------------------------------------------------------------------
  function init() {
    Store.load();
    Profile.load();
    $('app-version').textContent = APP_VERSION + (engineAvailable() ? '' : ' (Vegan-Modul fehlt)') + (healthAvailable() ? '' : ' (Allergie-Modul fehlt)');

    Scanner.onDetect = function (code) {
      UI.scanHint('Erkannt: ' + code);
      onScanned(code);
    };
    Quick.init();

    $('camera-start').addEventListener('click', function () { Scanner.start(); });
    $('torch-btn').addEventListener('click', function () { Scanner.toggleTorch(); });
    $('manual-open').addEventListener('click', function () { ManualSheet.open(); });
    $('manual-cancel').addEventListener('click', function () { ManualSheet.close(); });
    $('manual-form').addEventListener('submit', ManualSheet.submit);
    $('manual-sheet').addEventListener('click', function (e) { if (e.target === this) ManualSheet.close(); });
    $('manual-code').addEventListener('input', function () {
      var cleaned = this.value.replace(/\D/g, '');
      if (cleaned !== this.value) this.value = cleaned;
      $('manual-error').textContent = '';
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !$('manual-sheet').hidden) ManualSheet.close();
    });

    $('photo-input').addEventListener('change', function () {
      var file = this.files && this.files[0];
      this.value = '';
      if (!file) return;
      UI.loading(true, '');
      $('loading-text').textContent = 'Barcode wird im Foto gesucht …';
      Scanner.decodeFile(file).then(function (hit) {
        UI.loading(false);
        $('loading-text').textContent = 'Produkt wird gesucht …';
        var norm = hit ? normalizeBarcode(hit.raw, hit.format) : null;
        if (norm && norm.code) {
          if (navigator.vibrate) { try { navigator.vibrate(60); } catch (e) { /* egal */ } }
          onScanned(norm.code);
        } else {
          toast('Kein Barcode erkannt. Foto näher und scharf aufnehmen – oder Nummer eingeben.', 4200);
        }
      }).catch(function () {
        UI.loading(false);
        $('loading-text').textContent = 'Produkt wird gesucht …';
        toast('Foto konnte nicht ausgewertet werden (offline?). Bitte Nummer eingeben.', 4200);
      });
    });

    $('result-back').addEventListener('click', function () {
      if (Router.previous && Router.previous !== 'result' && history.length > 1) history.back();
      else location.hash = '#scan';
    });
    $('scan-next').addEventListener('click', function () { location.hash = '#scan'; });
    $('result-fav').addEventListener('click', function () {
      if (!currentCode) return;
      var fav = !Store.isFav(currentCode);
      Store.updateHistory(currentCode, { fav: fav });
      updateFavButton();
      toast(fav ? 'Zu Favoriten hinzugefügt' : 'Aus Favoriten entfernt');
    });

    Array.prototype.forEach.call(document.querySelectorAll('#history-filter .seg'), function (b) {
      b.addEventListener('click', function () { historyFilter = b.getAttribute('data-filter'); renderHistory(); });
    });
    // Lebensmittelsuche
    $('bls-query').addEventListener('input', function () {
      clearTimeout(blsSearchTimer);
      blsSearchTimer = setTimeout(function () { if (blsAvailable() && window.BLSEngine.isLoaded && window.BLSEngine.isLoaded()) runBlsSearch(); }, 150);
    });
    $('bls-query').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); this.blur(); } });
    Array.prototype.forEach.call(document.querySelectorAll('#bls-examples [data-q]'), function (b) {
      b.addEventListener('click', function () { $('bls-query').value = b.getAttribute('data-q'); renderSearchView(); });
    });

    // Eigene Zutatenlisten: Export / Import
    if ($('own-export')) {
      $('own-export').addEventListener('click', function () {
        if (!OwnStore.count()) { $('own-state').textContent = 'Noch nichts zu exportieren.'; return; }
        var txt = OwnStore.exportText();
        var ta = $('own-import-text');
        function showText() {
          $('own-import-form').hidden = false;
          document.querySelector('label[for="own-import-text"]').textContent = 'Dein Export – kopieren und z. B. in einer Notiz sichern:';
          ta.value = txt; ta.focus(); ta.select();
          $('own-state').textContent = 'Text markiert – kopieren und z. B. in einer Notiz sichern.';
        }
        try {
          navigator.clipboard.writeText(txt).then(function () {
            $('own-state').textContent = OwnStore.count() + ' Einträge in die Zwischenablage kopiert – z. B. in einer Notiz sichern.';
          }, showText);
        } catch (e) { showText(); }
      });
      $('own-import-toggle').addEventListener('click', function () {
        var f = $('own-import-form'); f.hidden = !f.hidden;
        if (!f.hidden) { document.querySelector('label[for="own-import-text"]').textContent = 'Exportierten Text einfügen:'; $('own-import-text').value = ''; $('own-import-text').focus(); }
      });
      $('own-import-text').addEventListener('input', function () { $('own-import-error').textContent = ''; });
      $('own-import-form').addEventListener('submit', function (e) {
        e.preventDefault();
        try {
          var n = OwnStore.importText($('own-import-text').value);
          $('own-import-form').hidden = true;
          $('own-state').textContent = n + ' Einträge übernommen.';
          renderOwn();
        } catch (err) {
          $('own-import-error').textContent = err && /VeganCheck/.test(err.message) ? err.message : 'Der Text konnte nicht gelesen werden – bitte den kompletten Export einfügen.';
        }
      });
    }

    // USDA-Schlüssel (nur lokal)
    renderUsdaState();
    $('usda-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var k = str($('usda-key').value).replace(/\s+/g, '');
      if (!/^[A-Za-z0-9]{20,64}$/.test(k)) { $('usda-state').textContent = 'Das sieht nicht nach einem gültigen Schlüssel aus.'; return; }
      try { localStorage.setItem(LS.usdaKey, k); } catch (err) { /* egal */ }
      $('usda-key').value = '';
      renderUsdaState();
      toast('USDA-Schlüssel gespeichert');
    });
    $('usda-clear').addEventListener('click', function () {
      try { localStorage.removeItem(LS.usdaKey); } catch (err) { /* egal */ }
      renderUsdaState();
      toast('USDA-Schlüssel entfernt');
    });

    $('cf-brand-q').addEventListener('input', function () {
      clearTimeout(cfSearchTimer);
      cfSearchTimer = setTimeout(runCfBrandSearch, 150);
    });

    $('catalog-search').addEventListener('input', function () { catalogQuery = this.value; renderCatalog(); });
    $('show-vegan').addEventListener('change', function () {
      Profile.settings.showVegan = this.checked;
      Profile.saveSettings();
    });

    $('history-clear').addEventListener('click', function () {
      var favs = Store.history.filter(function (x) { return x.fav; }).length;
      confirmDialog({
        title: 'Verlauf löschen?',
        text: 'Alle ' + Store.history.length + ' Einträge' + (favs ? ' (inkl. ' + favs + ' Favoriten)' : '') + ' werden von diesem Gerät entfernt. Das kann nicht rückgängig gemacht werden.',
        yes: 'Alles löschen'
      }).then(function (ok) {
        if (!ok) return;
        Store.clearHistory();
        historyFilter = 'all';
        renderHistory();
        toast('Verlauf gelöscht');
      });
    });

    // Topbar-Schatten beim Scrollen
    window.addEventListener('scroll', function () {
      document.querySelector('.topbar').classList.toggle('scrolled', window.scrollY > 4);
    }, { passive: true });

    // Kamera bei verstecktem Tab stoppen
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) Scanner.stop();
      else if (Router.current === 'scan') maybeStartCamera();
    });
    window.addEventListener('pagehide', function () { Scanner.stop(); });

    window.addEventListener('hashchange', function () { Router.handle(); });
    window.addEventListener('online', function () { toast('Wieder online'); });
    window.addEventListener('offline', function () { toast('Offline – Verlauf bleibt verfügbar'); });

    if (!location.hash) history.replaceState(null, '', '#scan');
    Router.handle();

    if ('serviceWorker' in navigator && window.isSecureContext) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js').catch(function (e) { console.warn('SW-Registrierung fehlgeschlagen', e); });
      });
    }
  }

  // Für Tests/Debugging
  window.VeganCheckApp = {
    normalizeBarcode: normalizeBarcode,
    gtinCheckOk: gtinCheckOk,
    upcEtoA: upcEtoA,
    highlightIngredients: highlightIngredients,
    version: APP_VERSION
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
