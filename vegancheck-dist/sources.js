/*
 * VeganCheck – Datenquellen (window.VCSources)
 *
 * Lookup-Kette (sequenziell, Timeout je 8 s, Fehler/CORS still überspringen):
 *   1. Open Food Facts API v3 "universal" (product_type=all → OFF, Open Beauty Facts,
 *      Open Pet Food Facts, Open Products Facts); bei Fehlschlag: v2-Kette OFF → OBF
 *   2. USDA FoodData Central (nur mit eigenem API-Key des Nutzers), wenn noch keine Zutaten
 *   3. UPCitemdb (trial, ohne Key) – nur Name/Marke/Bild, letzter Fallback
 * Außerdem: OCR der Zutatenliste mit Tesseract.js (lazy geladen).
 *
 * Alle Quellen liefern ein auf das OFF-Format normalisiertes product-Objekt mit
 *   _source: { id, name, url }  und optional  _ingredientsSource: { id, name, url }
 */
(function (global) {
  'use strict';

  var TIMEOUT = 8000;
  var TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js';

  var FIELDS = [
    'code', 'product_name', 'product_name_de', 'generic_name', 'brands', 'product_type',
    'image_front_small_url', 'image_front_url',
    'ingredients_text', 'ingredients_text_de', 'ingredients_text_en', 'ingredients',
    'ingredients_analysis_tags', 'labels_tags', 'allergens_tags', 'traces_tags',
    'additives_tags', 'categories_tags', 'nutriscore_grade', 'lang',
    'nutriments', 'nutrient_levels', 'nutrition_grades', 'nova_group', 'serving_size', 'quantity'
  ].join(',');

  /** Datenquellen mit Lizenzangaben (auch für die Info-Seite). */
  var INFO = {
    off:  { id: 'off',  name: 'Open Food Facts',       site: 'https://world.openfoodfacts.org',      license: 'ODbL' },
    obf:  { id: 'obf',  name: 'Open Beauty Facts',     site: 'https://world.openbeautyfacts.org',    license: 'ODbL' },
    opff: { id: 'opff', name: 'Open Pet Food Facts',   site: 'https://world.openpetfoodfacts.org',   license: 'ODbL' },
    opf:  { id: 'opf',  name: 'Open Products Facts',   site: 'https://world.openproductsfacts.org',  license: 'ODbL' },
    usda: { id: 'usda', name: 'USDA FoodData Central', site: 'https://fdc.nal.usda.gov',             license: 'Public Domain (CC0)' },
    upc:  { id: 'upc',  name: 'UPCitemdb',             site: 'https://www.upcitemdb.com',            license: 'nur Name/Marke/Bild' },
    ocr:  { id: 'ocr',  name: 'Eigenes Foto (OCR)',    site: '',                                     license: '' },
    manual: { id: 'manual', name: 'Eigene Eingabe',    site: '',                                     license: '' }
  };
  var TYPE_TO_SOURCE = { food: 'off', beauty: 'obf', petfood: 'opff', product: 'opf' };
  var HOST_TO_SOURCE = [
    [/openbeautyfacts\./, 'obf'], [/openpetfoodfacts\./, 'opff'], [/openproductsfacts\./, 'opf'], [/openfoodfacts\./, 'off']
  ];

  function str(v) { return typeof v === 'string' ? v.trim() : (v == null ? '' : String(v).trim()); }

  function sourceRef(id, code, extraUrl) {
    var s = INFO[id] || INFO.off;
    var url = extraUrl || '';
    if (!url && s.site && /^(off|obf|opff|opf)$/.test(id)) url = s.site + '/product/' + encodeURIComponent(code);
    return { id: s.id, name: s.name, url: url };
  }

  function fetchJson(url, ms) {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, ms || TIMEOUT);
    return fetch(url, { signal: ctrl ? ctrl.signal : undefined, credentials: 'omit', mode: 'cors' })
      .then(function (res) {
        return res.json().then(function (json) { return { res: res, json: json }; }, function () { return { res: res, json: null }; });
      })
      .finally(function () { clearTimeout(timer); });
  }

  function hasIngredients(p) {
    if (!p) return false;
    if (Array.isArray(p.ingredients) && p.ingredients.length) return true;
    return Object.keys(p).some(function (k) { return /^ingredients_text(_[a-z]{2})?$/.test(k) && str(p[k]); });
  }

  // -------------------------------------------------------------------------
  // 1. Open Food Facts
  // -------------------------------------------------------------------------
  /** v3 universal. Ergebnis: {status:'found', product} | {status:'missing'}; wirft bei Netz-/Formatfehler. */
  function offV3(code) {
    var url = 'https://world.openfoodfacts.org/api/v3/product/' + encodeURIComponent(code) +
      '?product_type=all&fields=' + FIELDS;
    return fetchJson(url).then(function (r) {
      var j = r.json;
      if (!j || typeof j !== 'object') throw new Error('v3: ungültige Antwort (HTTP ' + r.res.status + ')');
      var ok = /^success/.test(str(j.status));
      var resultId = j.result && str(j.result.id);
      if (ok && j.product) {
        var p = j.product;
        var id = TYPE_TO_SOURCE[str(p.product_type)] || null;
        if (!id) {
          var host = '';
          try { host = new URL(r.res.url).hostname; } catch (e) { /* egal */ }
          HOST_TO_SOURCE.some(function (hs) { if (hs[0].test(host)) { id = hs[1]; return true; } return false; });
        }
        p._source = sourceRef(id || 'off', code);
        return { status: 'found', product: p };
      }
      if (r.res.status === 404 || resultId === 'product_not_found' || str(j.status) === 'failure') return { status: 'missing' };
      throw new Error('v3: unerwarteter Status ' + r.res.status);
    });
  }

  /** v2 für eine Instanz (Fallback-Kette). */
  function offV2(id, code) {
    var base = id === 'obf' ? 'https://world.openbeautyfacts.org' : 'https://world.openfoodfacts.org';
    var url = base + '/api/v2/product/' + encodeURIComponent(code) + '.json?fields=' + FIELDS;
    return fetchJson(url).then(function (r) {
      if (r.res.status === 404) return { status: 'missing' };
      if (!r.res.ok) throw new Error('v2 HTTP ' + r.res.status);
      var j = r.json;
      if (j && j.status === 1 && j.product) {
        j.product._source = sourceRef(id, code);
        return { status: 'found', product: j.product };
      }
      return { status: 'missing' };
    });
  }

  function lookupOff(code) {
    return offV3(code).catch(function () {
      // v3 fehlgeschlagen → bisherige v2-Kette
      return offV2('off', code).then(function (r) {
        if (r.status === 'found') return r;
        return offV2('obf', code).catch(function () { return { status: 'missing' }; });
      });
    });
  }

  // -------------------------------------------------------------------------
  // 2. USDA FoodData Central (nur mit Nutzer-Key)
  // -------------------------------------------------------------------------
  function stripZeros(c) { return str(c).replace(/^0+/, ''); }

  var USDA_MAP = [
    { re: /^energy$/i, unit: /kcal/i, key: 'energy-kcal' },
    { re: /^protein$/i, key: 'proteins' },
    { re: /^total lipid \(fat\)$/i, key: 'fat' },
    { re: /^fatty acids, total saturated$/i, key: 'saturated-fat' },
    { re: /^(sugars, total( including nlea)?|total sugars)$/i, key: 'sugars' },
    { re: /^fiber, total dietary$/i, key: 'fiber' },
    { re: /^carbohydrate, by difference$/i, key: 'carbohydrates' }
  ];

  function mapUsdaNutrients(list) {
    var n = {};
    (list || []).forEach(function (fn) {
      var name = str(fn.nutrientName), unit = str(fn.unitName), val = Number(fn.value);
      if (!isFinite(val)) return;
      if (/^sodium, na$/i.test(name)) {
        var mg = /^mg$/i.test(unit) ? val : /^g$/i.test(unit) ? val * 1000 : null;
        if (mg != null) { n.sodium_100g = Math.round(mg) / 1000; n.salt_100g = Math.round(mg * 2.5) / 1000; n.salt_unit = 'g'; }
        return;
      }
      USDA_MAP.some(function (m) {
        if (!m.re.test(name)) return false;
        if (m.unit && !m.unit.test(unit)) return false;
        n[m.key + '_100g'] = val;
        n[m.key + '_unit'] = unit.toLowerCase();
        return true;
      });
    });
    return n;
  }

  function lookupUsda(code, key) {
    if (!key) return Promise.resolve({ status: 'missing' });
    var q = stripZeros(code);
    var url = 'https://api.nal.usda.gov/fdc/v1/foods/search?api_key=' + encodeURIComponent(key) +
      '&query=' + encodeURIComponent(q) + '&dataType=Branded&pageSize=5';
    return fetchJson(url).then(function (r) {
      if (!r.res.ok || !r.json || !Array.isArray(r.json.foods)) return { status: 'missing' };
      var hit = r.json.foods.filter(function (f) { return stripZeros(f.gtinUpc) === q; })[0];
      if (!hit) return { status: 'missing' };
      var ingredients = str(hit.ingredients);
      // englischer Großbuchstaben-Text → lesbarer
      if (ingredients && ingredients === ingredients.toUpperCase()) {
        ingredients = ingredients.toLowerCase().replace(/(^|[.]\s+)([a-z])/g, function (m, a, b) { return a + b.toUpperCase(); });
      }
      var product = {
        code: code,
        product_name: str(hit.description).replace(/\b([A-Z])([A-Z]+)\b/g, function (m, a, b) { return a + b.toLowerCase(); }),
        brands: str(hit.brandName) || str(hit.brandOwner),
        ingredients_text: ingredients,
        ingredients_text_en: ingredients,
        lang: 'en',
        nutriments: mapUsdaNutrients(hit.foodNutrients),
        categories_tags: hit.brandedFoodCategory ? ['usda:' + str(hit.brandedFoodCategory).toLowerCase()] : [],
        _source: sourceRef('usda', code, hit.fdcId ? 'https://fdc.nal.usda.gov/food-details/' + encodeURIComponent(hit.fdcId) + '/nutrients' : INFO.usda.site)
      };
      return { status: 'found', product: product };
    }).catch(function () { return { status: 'missing' }; });
  }

  // -------------------------------------------------------------------------
  // 3. UPCitemdb (trial) – nur Name/Marke/Bild
  // -------------------------------------------------------------------------
  function lookupUpc(code) {
    var url = 'https://api.upcitemdb.com/prod/trial/lookup?upc=' + encodeURIComponent(code);
    return fetchJson(url).then(function (r) {
      var items = r.json && Array.isArray(r.json.items) ? r.json.items : [];
      if (!r.res.ok || !items.length) return { status: 'missing' };
      var it = items[0];
      var img = Array.isArray(it.images) ? it.images.filter(function (u) { return /^https:\/\//.test(str(u)); })[0] : '';
      return {
        status: 'found',
        product: {
          code: code,
          product_name: str(it.title),
          brands: str(it.brand),
          image_front_small_url: img || '',
          image_front_url: img || '',
          _source: sourceRef('upc', code, 'https://www.upcitemdb.com/upc/' + encodeURIComponent(code))
        }
      };
    }).catch(function () { return { status: 'missing' }; }); // CORS/Limit → still überspringen
  }

  // -------------------------------------------------------------------------
  // Gesamte Kette
  // -------------------------------------------------------------------------
  /**
   * opts: { usdaKey }
   * Ergebnis: { status:'found'|'missing', product|null }
   * Wirft nur, wenn Open Food Facts gar nicht erreichbar war und keine andere Quelle etwas fand
   * (→ App zeigt Offline-/Verbindungsfehler).
   */
  function lookup(code, opts) {
    opts = opts || {};
    var offError = null;
    var base = null;

    return lookupOff(code).catch(function (e) { offError = e; return { status: 'missing' }; }).then(function (r) {
      if (r.status === 'found') base = r.product;
      if (base && hasIngredients(base)) return null;
      return lookupUsda(code, opts.usdaKey);
    }).then(function (u) {
      if (u && u.status === 'found') {
        if (!base) base = u.product;
        else if (hasIngredients(u.product)) {
          // Zutaten aus USDA übernehmen, Quelle getrennt ausweisen
          base.ingredients_text = u.product.ingredients_text;
          base.ingredients_text_en = u.product.ingredients_text_en;
          if (!base.lang) base.lang = 'en';
          base._ingredientsSource = u.product._source;
          if (!base.nutriments || !Object.keys(base.nutriments).length) base.nutriments = u.product.nutriments;
        }
      }
      if (base) return null;
      return lookupUpc(code);
    }).then(function (up) {
      if (up && up.status === 'found') base = up.product;
      if (base) return { status: 'found', product: base };
      if (offError) throw offError;
      return { status: 'missing', product: null };
    });
  }

  // -------------------------------------------------------------------------
  // Alkohol
  // -------------------------------------------------------------------------
  var ALCOHOL_TAGS = ['en:alcoholic-beverages', 'en:wines', 'en:beers', 'en:ciders', 'en:spirits', 'en:sparkling-wines'];
  function isAlcohol(p) {
    var cats = (p && p.categories_tags) || [];
    return cats.some(function (c) { return ALCOHOL_TAGS.indexOf(c) !== -1; });
  }
  function barnivoreUrl(p) {
    var brand = str(p && p.brands).split(',')[0].trim() || str(p && p.product_name);
    return 'https://www.barnivore.com/search?keyword=' + encodeURIComponent(brand);
  }

  // -------------------------------------------------------------------------
  // OCR (Tesseract.js, lazy)
  // -------------------------------------------------------------------------
  var tessPromise = null;
  var workerPromise = null;

  function loadTesseract() {
    if (global.Tesseract) return Promise.resolve(global.Tesseract);
    if (tessPromise) return tessPromise;
    tessPromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = TESSERACT_URL;
      s.async = true;
      s.crossOrigin = 'anonymous';
      s.onload = function () { global.Tesseract ? resolve(global.Tesseract) : reject(new Error('Tesseract fehlt')); };
      s.onerror = function () { tessPromise = null; reject(new Error('Texterkennung konnte nicht geladen werden')); };
      document.head.appendChild(s);
    });
    return tessPromise;
  }

  var progressCb = null;
  function getWorker() {
    if (workerPromise) return workerPromise;
    workerPromise = loadTesseract().then(function (T) {
      return T.createWorker(['deu', 'eng'], 1, {
        logger: function (m) { if (progressCb) progressCb(m); }
      });
    }).catch(function (e) { workerPromise = null; throw e; });
    return workerPromise;
  }

  function loadImg(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('Bild konnte nicht gelesen werden')); };
      img.src = url;
    });
  }

  /** Verkleinern (max. 1600 px), Graustufen, Kontrast strecken (2.–98. Perzentil). */
  function preprocess(img) {
    var max = 1600;
    var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    var s = Math.min(1, max / Math.max(w, h));
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * s));
    c.height = Math.max(1, Math.round(h * s));
    var ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, c.width, c.height);
    var data = ctx.getImageData(0, 0, c.width, c.height);
    var d = data.data, hist = new Array(256).fill(0), n = d.length / 4, i;
    for (i = 0; i < d.length; i += 4) {
      var g = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
      d[i] = g; hist[g]++;
    }
    var lo = 0, hi = 255, acc = 0;
    for (i = 0; i < 256; i++) { acc += hist[i]; if (acc > n * 0.02) { lo = i; break; } }
    acc = 0;
    for (i = 255; i >= 0; i--) { acc += hist[i]; if (acc > n * 0.02) { hi = i; break; } }
    var range = Math.max(1, hi - lo);
    for (i = 0; i < d.length; i += 4) {
      var v = Math.max(0, Math.min(255, Math.round((d[i] - lo) * 255 / range)));
      d[i] = d[i + 1] = d[i + 2] = v;
      d[i + 3] = 255;
    }
    ctx.putImageData(data, 0, 0);
    return c;
  }

  /** OCR-Rohtext → Zutatenliste (Silbentrennung zusammenfügen, ab "Zutaten:" schneiden). */
  function cleanOcrText(t) {
    t = str(t).replace(/\r/g, '');
    t = t.replace(/(\w)-\n(\w)/g, '$1$2').replace(/\s*\n\s*/g, ' ').replace(/[ \t]{2,}/g, ' ');
    var m = t.match(/(zutaten|ingredients|ingrédients|ingredienti)\s*[:.]?\s*/i);
    if (m && m.index < t.length - 10) t = t.slice(m.index + m[0].length);
    return t.trim();
  }

  /**
   * Erkennt Text auf einem Foto.
   * onProgress({phase:'laden'|'erkennen', progress:0..1, status})
   */
  function recognize(file, onProgress) {
    progressCb = function (m) {
      if (!onProgress || !m) return;
      var phase = /recogniz/.test(m.status || '') ? 'erkennen' : 'laden';
      onProgress({ phase: phase, progress: typeof m.progress === 'number' ? m.progress : 0, status: m.status || '' });
    };
    if (onProgress) onProgress({ phase: 'laden', progress: 0, status: 'start' });
    return Promise.all([getWorker(), loadImg(file)]).then(function (res) {
      var worker = res[0];
      var canvas = preprocess(res[1]);
      return worker.recognize(canvas);
    }).then(function (out) {
      var text = out && out.data ? out.data.text : '';
      return { raw: text || '', text: cleanOcrText(text || '') };
    }).finally(function () { progressCb = null; });
  }

  global.VCSources = {
    INFO: INFO,
    lookup: lookup,
    lookupOff: lookupOff,
    lookupUsda: lookupUsda,
    lookupUpc: lookupUpc,
    mapUsdaNutrients: mapUsdaNutrients,
    hasIngredients: hasIngredients,
    isAlcohol: isAlcohol,
    barnivoreUrl: barnivoreUrl,
    sourceRef: sourceRef,
    ocr: { recognize: recognize, cleanText: cleanOcrText, preprocess: preprocess, TESSERACT_URL: TESSERACT_URL }
  };
})(typeof window !== 'undefined' ? window : globalThis);
