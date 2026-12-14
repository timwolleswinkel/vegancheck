/*
 * cf-engine.js – Tierversuchs-/Cruelty-free-Datenbank für VeganCheck (Version 1.0)
 *
 * Reines Browser-JS, kein Build-Schritt. Läuft im Browser (window.CFEngine) und in Node (module.exports).
 *
 * Daten:  data/cruelty-free.json       – kuratierte Markenliste (ein Datensatz je Marke, mit Quellen)
 *         data/cruelty-free-meta.json  – Stand, Methodik, Zertifikate, "Selbst prüfen"-Links, Haftung
 *         localStorage 'vc.cf.custom'  – eigene Einträge des Nutzers (haben Vorrang, custom: true)
 *
 * API:
 *   load(opts?)            -> Promise<{ count, custom }>
 *                             opts: { data, meta, storage, dataUrl, metaUrl } (data/meta direkt übergeben = kein Laden)
 *   lookupBrand(brands)    -> { entry, matched, confidence } | null
 *                             brands: OFF-Feld "brands" (kommagetrennt, z. B. "Balea,dm")
 *                             confidence: 1 exakt (Name), 0.95 exakt (Alias), 0.8/0.7 Teiltreffer
 *   searchBrands(query)    -> Eintrag[] (leere Anfrage = alle, alphabetisch)
 *   addCustom(entry)       -> gespeicherter Eintrag (wirft Error bei ungültiger Eingabe)
 *   removeCustom(brand)    -> true, wenn entfernt
 *   getMeta(), getAll(), normalize(str), CERTS
 */
(function (root) {
  'use strict';

  var STORAGE_KEY = 'vc.cf.custom';
  var STATUSES = ['cruelty-free', 'nicht-cruelty-free', 'unklar'];

  /** Kurzbeschreibung der Zertifikate (Fallback, falls Meta-Datei fehlt). */
  var CERTS = [
    { id: 'Leaping Bunny', name: 'Leaping Bunny (Cruelty Free International)', searchUrl: 'https://www.crueltyfreeinternational.org/approved-brands/',
      description: 'Keine Tierversuche an Endprodukt und Inhaltsstoffen, fester Stichtag, Lieferantenbestätigung, unabhängige Audits.' },
    { id: 'PETA Beauty Without Bunnies', name: 'PETA Beauty Without Bunnies', searchUrl: 'https://crueltyfree.peta.org/',
      description: 'Unterschriebene Erklärung: keine Tierversuche durch Firma, Lieferanten oder Dritte, weltweit. Keine externen Audits.' },
    { id: 'Vegan Society', name: 'Vegan Trademark (The Vegan Society)', searchUrl: 'https://www.vegansociety.com/search/products',
      description: 'Keine tierischen Inhaltsstoffe und keine vom Unternehmen veranlassten Tierversuche.' },
    { id: 'V-Label', name: 'V-Label', searchUrl: 'https://www.v-label.com/general-information/licensed-products/',
      description: 'Vegan/vegetarisch-Kennzeichnung, vor allem für Lebensmittel – kein Tierversuchssiegel.' },
    { id: 'NATRUE', name: 'NATRUE', searchUrl: null, description: 'Naturkosmetik-Standard; kein reines Tierversuchssiegel.' },
    { id: 'COSMOS', name: 'COSMOS', searchUrl: null, description: 'Naturkosmetik-/Bio-Standard; kein reines Tierversuchssiegel.' },
    { id: 'Hersteller-Angabe', name: 'Hersteller-Angabe', searchUrl: null, description: 'Eigenerklärung, nicht unabhängig geprüft.' }
  ];

  /* ------------------------------------------------------------------ *
   * Normalisierung
   * ------------------------------------------------------------------ */
  // Rechtsformen/Füllwörter, die beim Vergleich wegfallen
  var LEGAL = { gmbh: 1, ag: 1, kg: 1, kgaa: 1, ohg: 1, ug: 1, se: 1, inc: 1, ltd: 1, llc: 1, plc: 1, corp: 1,
    corporation: 1, co: 1, company: 1, limited: 1, sa: 1, sas: 1, srl: 1, spa: 1, bv: 1, nv: 1, ab: 1, as: 1 };

  /** "L'Oréal Paris GmbH" -> "loreal paris" ; "Dr.Hauschka" -> "dr hauschka" ; "Head & Shoulders" -> "head and shoulders" */
  function normalize(s) {
    if (s == null) return '';
    var t = String(s).toLowerCase();
    t = t.replace(/ß/g, 'ss').replace(/æ/g, 'ae').replace(/œ/g, 'oe').replace(/ø/g, 'o');
    if (t.normalize) t = t.normalize('NFD').replace(/[̀-ͯ]/g, '');
    t = t.replace(/['’‘`´ʼ]/g, '');            // Apostrophe: l'oreal -> loreal
    t = t.replace(/\s*(?:&|\bund\b|\band\b)\s*co\b\.?/g, ' ');   // "& Co. KG" ist Rechtsform
    t = t.replace(/&/g, ' and ').replace(/\+/g, ' plus ');
    t = t.replace(/[^a-z0-9]+/g, ' ');
    var words = t.split(' ').filter(Boolean).map(function (w) { return w === 'und' ? 'and' : w; });
    // Rechtsformen entfernen (nicht, wenn sonst nichts übrig bleibt)
    var kept = words.filter(function (w) { return !LEGAL[w]; });
    if (kept.length) words = kept;
    return words.join(' ');
  }
  function compact(s) { return s.replace(/ /g, ''); }

  /* ------------------------------------------------------------------ *
   * Zustand
   * ------------------------------------------------------------------ */
  var base = [];        // Einträge aus data/cruelty-free.json
  var custom = [];      // eigene Einträge
  var merged = [];      // custom + base (ohne von custom überschriebene)
  var index = [];       // { key, compact, words, entry, kind: 'name'|'alias'|'owner' }
  var meta = null;
  var loaded = false;
  var storage = null;   // localStorage-ähnlich: getItem/setItem/removeItem

  function defaultStorage() {
    try { if (typeof localStorage !== 'undefined' && localStorage) return localStorage; } catch (e) { /* gesperrt */ }
    var mem = {};
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null; },
      setItem: function (k, v) { mem[k] = String(v); },
      removeItem: function (k) { delete mem[k]; }
    };
  }

  function readCustom() {
    try {
      var raw = storage && storage.getItem(STORAGE_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.filter(function (e) { return e && normalize(e.brand); }).map(markCustom) : [];
    } catch (e) { return []; }
  }
  function writeCustom() {
    try { storage && storage.setItem(STORAGE_KEY, JSON.stringify(custom)); } catch (e) { /* voll/gesperrt */ }
  }
  function markCustom(e) {
    var o = {};
    for (var k in e) if (Object.prototype.hasOwnProperty.call(e, k)) o[k] = e[k];
    o.custom = true;
    if (STATUSES.indexOf(o.status) < 0) o.status = 'unklar';
    if (!Array.isArray(o.aliases)) o.aliases = [];
    if (!Array.isArray(o.certs)) o.certs = [];
    if (!Array.isArray(o.sources)) o.sources = [];
    if (!Array.isArray(o.categories)) o.categories = [];
    if (!o.note) o.note = 'Eigener Eintrag – nicht von VeganCheck geprüft.';
    return o;
  }

  function rebuild() {
    var overridden = {};
    custom.forEach(function (c) {
      overridden[normalize(c.brand)] = 1;
      (c.aliases || []).forEach(function (a) { overridden[normalize(a)] = 1; });
    });
    merged = custom.concat(base.filter(function (b) { return !overridden[normalize(b.brand)]; }));
    index = [];
    merged.forEach(function (e) {
      add(e.brand, e, 'name');
      (e.aliases || []).forEach(function (a) { add(a, e, 'alias'); });
    });
    function add(text, entry, kind) {
      var key = normalize(text);
      if (!key) return;
      index.push({ key: key, compact: compact(key), words: key.split(' '), entry: entry, kind: kind });
    }
  }

  /* ------------------------------------------------------------------ *
   * Laden
   * ------------------------------------------------------------------ */
  function getJson(url) {
    if (typeof fetch === 'function' && typeof window !== 'undefined') {
      return fetch(url, { credentials: 'omit' }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status + ' für ' + url);
        return r.json();
      });
    }
    // Node: relativ zu dieser Datei lesen
    return new Promise(function (resolve, reject) {
      try {
        var fs = require('fs'), path = require('path');
        resolve(JSON.parse(fs.readFileSync(path.join(__dirname, url), 'utf8')));
      } catch (e) { reject(e); }
    });
  }

  /* ------------------------------------------------------------------ *
   * Zweite Ebene: PETA-Liste (data/cruelty-free-peta.json, Stand siehe sourceDate)
   * Kuratierte Einträge haben Vorrang; PETA ergänzt fehlende Marken und hängt
   * bei vorhandenen Marken ein Zertifikat an. Widerspruch → status 'unklar'.
   * ------------------------------------------------------------------ */
  function fmtDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    return m ? m[3] + '.' + m[2] + '.' + m[1] : (iso || '');
  }
  function petaCert(p) {
    return { name: 'PETA Beauty Without Bunnies', url: p.sourceUrl, checked: p.sourceDate, via: 'PETA-Liste' };
  }
  function mergePeta(curated, peta) {
    var out = curated.map(function (e) {
      var o = {}; for (var k in e) if (Object.prototype.hasOwnProperty.call(e, k)) o[k] = e[k];
      o.certs = Array.isArray(e.certs) ? e.certs.slice() : [];
      o.sources = Array.isArray(e.sources) ? e.sources.slice() : [];
      o.layer = 'kuratiert';
      return o;
    });
    var byKey = {};
    out.forEach(function (e) {
      byKey[normalize(e.brand)] = e;
      (e.aliases || []).forEach(function (a) { var k = normalize(a); if (k && !byKey[k]) byKey[k] = e; });
    });
    peta.forEach(function (p) {
      if (!p || !normalize(p.brand)) return;
      var key = normalize(p.brand);
      var stand = 'laut PETA-Liste vom ' + fmtDate(p.sourceDate) + ' – Stand kann sich geändert haben';
      var hit = byKey[key];
      if (hit) {
        var hasPeta = hit.certs.some(function (c) { return /peta/i.test(c.name || ''); });
        if (!hasPeta) hit.certs.push(petaCert(p));
        if (hit.sources.indexOf(p.sourceUrl) < 0) hit.sources.push(p.sourceUrl);
        if (hit.status === 'unklar' && !/PETA-Liste/.test(hit.note || '')) {
          hit.note = (hit.note ? hit.note + ' ' : '') + 'In der PETA-Liste „Firmen, die nicht an Tieren testen“ (' + fmtDate(p.sourceDate) + ') wird die Marke als tierversuchsfrei geführt.';
        }
        if (hit.status === 'nicht-cruelty-free') {
          hit.status = 'unklar';
          hit.conflict = true;
          hit.note = (hit.note ? hit.note + ' ' : '') +
            'Widerspruch: In der PETA-Liste „PETA-Approved" (' + fmtDate(p.sourceDate) +
            ') steht die Marke als tierversuchsfrei – bitte aktuellen Stand selbst prüfen.';
        }
        if (p.vegan === 'alle Produkte' && (!hit.vegan || hit.vegan === 'unklar')) hit.vegan = 'alle Produkte';
        return;
      }
      var e = {
        brand: p.brand,
        aliases: [],
        owner: p.owner || null,
        parent: p.owner || null,
        status: 'cruelty-free',
        certs: [petaCert(p)],
        vegan: p.vegan || 'unklar',
        parentTests: null,
        chinaMainland: 'unklar',
        categories: [],
        note: 'Tierversuchsfrei ' + stand + '.' +
          (p.owner ? ' Zugehörigkeit laut Liste: ' + p.owner + ' – ob der Konzern selbst tierversuchsfrei ist, ist damit nicht gesagt.' : '') +
          (p.vegan === 'alle Produkte' ? ' PETA kennzeichnet die Firma als ausschließlich vegan.' : ''),
        sources: [p.sourceUrl].concat(p.website && /^https?:\/\//.test(p.website) ? [p.website] : []),
        website: p.website || null,
        peta: p.peta || null,
        layer: 'peta'
      };
      out.push(e);
      byKey[key] = e;
    });
    return out;
  }

  function load(opts) {
    opts = opts || {};
    storage = opts.storage || storage || defaultStorage();
    var pData = opts.data ? Promise.resolve(opts.data) : getJson(opts.dataUrl || 'data/cruelty-free.json');
    var pMeta = opts.meta ? Promise.resolve(opts.meta)
      : getJson(opts.metaUrl || 'data/cruelty-free-meta.json').catch(function () { return null; });
    var pPeta = opts.peta ? Promise.resolve(opts.peta)
      : (opts.petaUrl === false ? Promise.resolve([])
        : getJson(opts.petaUrl || 'data/cruelty-free-peta.json').catch(function () { return []; }));
    return Promise.all([pData, pMeta, pPeta]).then(function (res) {
      var curated = (Array.isArray(res[0]) ? res[0] : []).filter(function (e) { return e && normalize(e.brand); });
      base = mergePeta(curated, Array.isArray(res[2]) ? res[2] : []);
      meta = res[1] || { certs: CERTS };
      custom = readCustom();
      rebuild();
      loaded = true;
      return { count: merged.length, custom: custom.length };
    });
  }

  /* ------------------------------------------------------------------ *
   * Lookup
   * ------------------------------------------------------------------ */
  /** Teilt den OFF-brands-String; der ganze String kommt zusätzlich als Kandidat dazu. */
  function splitBrands(s) {
    var parts = String(s || '').split(/[,;]/).map(function (p) { return p.trim(); }).filter(Boolean);
    return parts;
  }

  /** Bewertung eines normalisierten Kandidaten gegen einen Indexeintrag. 0 = kein Treffer. */
  function score(q, qc, qw, it) {
    if (q === it.key) return it.kind === 'name' ? 1 : 0.95;
    if (qc === it.compact && qc.length >= 3) return it.kind === 'name' ? 0.97 : 0.93;   // "dr.hauschka" vs "dr hauschka"
    // Eintrag steht als ganze Wortfolge im Kandidaten ("balea men sensitive" ⊃ "balea")
    if (containsWords(qw, it.words)) return it.words.length > 1 ? 0.8 : 0.75;
    // Kandidat steht als ganze Wortfolge im Eintrag ("nyx" ⊂ "nyx professional makeup")
    if (qc.length >= 3 && containsWords(it.words, qw)) return 0.7;
    // zusammengeschriebene Präfixe ("lorealparis" beginnt mit "loreal")
    if (qc.length >= 5 && it.compact.length >= 5 && (qc.indexOf(it.compact) === 0 || it.compact.indexOf(qc) === 0)) return 0.65;
    return 0;
  }
  function containsWords(hay, needle) {
    if (!needle.length || needle.length > hay.length) return false;
    for (var i = 0; i + needle.length <= hay.length; i++) {
      var ok = true;
      for (var j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) { ok = false; break; }
      if (ok) return true;
    }
    return false;
  }

  function lookupBrand(brands) {
    if (!loaded || brands == null) return null;
    var parts = Array.isArray(brands) ? brands.map(String) : splitBrands(brands);
    if (!parts.length) return null;
    var best = null;
    parts.forEach(function (part, pi) {
      var q = normalize(part);
      if (!q) return;
      var qc = compact(q), qw = q.split(' ');
      index.forEach(function (it) {
        var s = score(q, qc, qw, it);
        if (!s) return;
        // eigene Einträge gewinnen bei gleicher Güte; frühere Marken im String leicht bevorzugt
        var rank = s + (it.entry.custom ? 0.001 : 0) - pi * 0.0001;
        if (!best || rank > best.rank) best = { rank: rank, entry: it.entry, matched: part, confidence: s };
      });
    });
    if (!best) return null;
    return { entry: best.entry, matched: best.matched, confidence: Math.round(best.confidence * 100) / 100 };
  }

  /* ------------------------------------------------------------------ *
   * Suche (UI-Liste)
   * ------------------------------------------------------------------ */
  function sortByBrand(a, b) { return normalize(a.brand) < normalize(b.brand) ? -1 : normalize(a.brand) > normalize(b.brand) ? 1 : 0; }

  function searchBrands(query) {
    if (!loaded) return [];
    var q = normalize(query);
    if (!q) return merged.slice().sort(function (a, b) { return (b.custom ? 1 : 0) - (a.custom ? 1 : 0) || sortByBrand(a, b); });
    var qc = compact(q);
    var hits = [];
    merged.forEach(function (e) {
      var keys = [e.brand].concat(e.aliases || []).map(normalize);
      var owner = normalize(e.owner) + ' ' + normalize(e.parent);
      var r = 0;
      keys.forEach(function (k, i) {
        var kc = compact(k), w = i === 0 ? 0 : 0.05;
        if (k === q || kc === qc) r = Math.max(r, 4 - w);
        else if (k.indexOf(q) === 0 || kc.indexOf(qc) === 0) r = Math.max(r, 3 - w);
        else if (k.indexOf(q) >= 0 || (qc.length >= 3 && kc.indexOf(qc) >= 0)) r = Math.max(r, 2 - w);
      });
      if (!r && q.length >= 3 && owner.indexOf(q) >= 0) r = 1;   // Konzernsuche: "unilever" listet Dove, Axe …
      if (r) hits.push({ r: r, e: e });
    });
    hits.sort(function (a, b) { return b.r - a.r || sortByBrand(a.e, b.e); });
    return hits.map(function (h) { return h.e; });
  }

  /* ------------------------------------------------------------------ *
   * Eigene Einträge
   * ------------------------------------------------------------------ */
  function addCustom(entry) {
    if (!entry || !normalize(entry.brand)) throw new Error('Marke fehlt');
    if (!storage) storage = defaultStorage();
    var src = (Array.isArray(entry.sources) ? entry.sources : [entry.sources]).filter(function (u) {
      return typeof u === 'string' && /^https?:\/\/[^\s]+$/i.test(u.trim());
    }).map(function (u) { return u.trim(); });
    var e = markCustom({
      brand: String(entry.brand).trim().slice(0, 80),
      aliases: (Array.isArray(entry.aliases) ? entry.aliases : []).map(String).filter(normalize).slice(0, 10),
      owner: entry.owner ? String(entry.owner).slice(0, 80) : null,
      parent: entry.parent ? String(entry.parent).slice(0, 80) : null,
      status: STATUSES.indexOf(entry.status) >= 0 ? entry.status : 'unklar',
      certs: Array.isArray(entry.certs) ? entry.certs : [],
      vegan: entry.vegan || 'unklar',
      parentTests: typeof entry.parentTests === 'boolean' ? entry.parentTests : null,
      chinaMainland: entry.chinaMainland || 'unklar',
      categories: Array.isArray(entry.categories) ? entry.categories : [],
      note: entry.note ? String(entry.note).slice(0, 500) : '',
      sources: src,
      added: new Date().toISOString().slice(0, 10)
    });
    var key = normalize(e.brand);
    custom = custom.filter(function (c) { return normalize(c.brand) !== key; });
    custom.unshift(e);
    writeCustom();
    rebuild();
    return e;
  }

  function removeCustom(brand) {
    var key = normalize(brand);
    var before = custom.length;
    custom = custom.filter(function (c) { return normalize(c.brand) !== key; });
    if (custom.length === before) return false;
    writeCustom();
    rebuild();
    return true;
  }

  function getMeta() { return meta; }
  function getAll() { return merged.slice(); }

  var CFEngine = {
    load: load, lookupBrand: lookupBrand, searchBrands: searchBrands, addCustom: addCustom, removeCustom: removeCustom,
    getMeta: getMeta, getAll: getAll, normalize: normalize, CERTS: CERTS, STORAGE_KEY: STORAGE_KEY, VERSION: '1.0'
  };
  root.__CFEngine = CFEngine;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));

const CFEngine = (typeof window !== 'undefined' ? window : globalThis).__CFEngine;
const { load, lookupBrand, searchBrands, CERTS } = CFEngine;
if (typeof module !== 'undefined') module.exports = CFEngine; else window.CFEngine = CFEngine;
