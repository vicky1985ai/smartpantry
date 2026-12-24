/**
 * SmartPantry v2 — Free Founder Insights & Multi-Provider Vision AI Bill Scanner (Google Apps Script)
 *
 * ONE single free Web App URL powers BOTH:
 *   1. Anonymous product/market trend logging into Google Sheets (zero PII!)
 *   2. Secure Free Multi-Provider Vision AI Bill Scanning (API keys stay hidden here — NEVER in the app!)
 *
 * Supported Free Vision AI Providers (auto-failover in priority order):
 *   1. GROQ_API_KEY       -> https://console.groq.com/keys   (Free, no credit card, ultra-fast Llama 4 Vision)
 *   2. OPENROUTER_API_KEY -> https://openrouter.ai/keys      (Free, no credit card, openrouter/free auto-router)
 *   3. MISTRAL_API_KEY    -> https://console.mistral.ai/     (Optional free Experiment plan, Pixtral 12B Vision)
 *   4. GEMINI_API_KEY     -> https://aistudio.google.com/    (Optional fallback, Gemini 2.5/2.0 Flash)
 *
 * How to activate (60 seconds, ₹0/month, zero credit card):
 *   1. Open your existing SmartPantry Apps Script -> https://script.google.com/home/my
 *   2. Replace all code in Code.gs with this file -> Save (Ctrl+S).
 *   3. Click the Gear icon (Project Settings) -> Script properties -> Add script property:
 *        Property: GROQ_API_KEY        Value: gsk_...      (from console.groq.com/keys)
 *        Property: OPENROUTER_API_KEY  Value: sk-or-...    (from openrouter.ai/keys)
 *      (You can add one or both — having both gives automatic backup failover!)
 *   4. Click Deploy -> Manage deployments -> Edit (pencil icon) -> Version: "New version" -> Deploy.
 *      (Your Web App URL stays EXACTLY the same — zero app rebuild needed!)
 */

var AI_DAILY_PER_FAMILY_LIMIT = 10;
var AI_DAILY_GLOBAL_LIMIT = 300;
var AI_MAX_PAGES = 5;
var AI_MAX_BASE64_CHARS_PER_PAGE = 5500000; // ~4 MB JPEG per page

var GROQ_FALLBACK_MODELS = [
  "qwen/qwen3.8-27b"
];
var OPENROUTER_MODELS = [
  "google/gemma-4-31b-it:free",
  "google/gemma-4-26b-a4b-it:free",
  "particle-ai/particle-1:free",
  "nvidia/nemotron-3.5-super-vl:free",
  "openrouter/free"
];
var MISTRAL_MODELS = [
  "mistral-small-latest",
  "pixtral-12b-2409"
];
var GEMINI_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash"];

function getProp(name) {
  var val = PropertiesService.getScriptProperties().getProperty(name);
  return val ? String(val).trim() : "";
}

function getConfiguredProviders() {
  var list = [];
  if (getProp("GROQ_API_KEY")) list.push("groq");
  if (getProp("MISTRAL_API_KEY")) list.push("mistral");
  if (getProp("OPENROUTER_API_KEY")) list.push("openrouter");
  if (getProp("GEMINI_API_KEY")) list.push("gemini");
  return list;
}

function doPost(e) {
  try {
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : "{}";
    var data = JSON.parse(raw);

    // AI Vision Bill Scanning bypasses the Sheets lock so scans never wait on analytics writes
    if (data && data.action === "ai_scan_bill") {
      return jsonResponse(handleAiBillScan(data));
    }

    return handleAnalyticsEvent(data);
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  }
}

function handleAnalyticsEvent(data) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var ts = data.timestamp || new Date().toISOString();
    var evt = data.event_type || "unknown";

    if (evt === "family_registered") {
      appendRowWithHeader(
        ss,
        "Demographics",
        ["timestamp", "anon_family_id", "city", "state", "pincode", "household_size", "age_bracket", "gender", "diet_type"],
        [ts, data.anon_family_id || "", data.city || "", data.state || "", data.pincode || "", data.household_size || "", data.age_bracket || "", data.gender || "", data.diet_type || ""]
      );
    } else if (evt === "feedback_submitted") {
      appendRowWithHeader(
        ss,
        "App_Ideas_Feedback",
        ["timestamp", "anon_family_id", "feedback_category", "feedback_text", "rating", "city", "household_size"],
        [ts, data.anon_family_id || "", data.feedback_category || "", data.feedback_text || "", data.rating || "", data.city || "", data.household_size || ""]
      );
    } else if (evt === "price_recorded" || evt === "brand_starred" || evt === "bill_item_logged") {
      appendRowWithHeader(
        ss,
        "Market_Prices",
        ["timestamp", "anon_family_id", "item_name", "category", "brand", "preferred_brand", "store_name", "price_paid", "unit_price", "unit", "city", "pincode"],
        [ts, data.anon_family_id || "", data.item_name || "", data.category || "", data.brand || "", data.preferred_brand || "", data.store_name || "", data.price_paid || "", data.unit_price || "", data.unit || "", data.city || "", data.pincode || ""]
      );
    } else {
      appendRowWithHeader(
        ss,
        "Custom_Needs",
        ["timestamp", "anon_family_id", "event_type", "category", "location", "search_term", "city"],
        [ts, data.anon_family_id || "", evt, data.category || "", data.location || "", data.search_term || "", data.city || ""]
      );
    }

    return jsonResponse({ ok: true });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function handleAiBillScan(data) {
  var providers = getConfiguredProviders();
  if (providers.length === 0) {
    return {
      ok: false,
      ai_not_configured: true,
      error: "No AI API key configured yet in Apps Script properties (add GROQ_API_KEY or OPENROUTER_API_KEY)."
    };
  }

  var rawPages = Array.isArray(data.pages) ? data.pages : [];
  if (rawPages.length === 0) {
    return { ok: false, error: "No bill page images received." };
  }
  if (rawPages.length > AI_MAX_PAGES) {
    rawPages = rawPages.slice(0, AI_MAX_PAGES);
  }

  var pages = [];
  for (var i = 0; i < rawPages.length; i++) {
    var p = rawPages[i] || {};
    var b64 = String(p.base64 || "").replace(/^data:[^;]+;base64,/, "").trim();
    if (!b64 || b64.length > AI_MAX_BASE64_CHARS_PER_PAGE) continue;
    var mime = String(p.mime_type || "image/jpeg");
    if (mime !== "image/jpeg" && mime !== "image/png" && mime !== "image/webp") {
      mime = "image/jpeg";
    }
    pages.push({ mime: mime, b64: b64 });
  }
  if (pages.length === 0) {
    return { ok: false, error: "Could not read bill image payload." };
  }

  // Fair free-tier quota guard (never logs images or personal data!)
  var cache = CacheService.getScriptCache();
  var dayKey = new Date().toISOString().slice(0, 10);
  var anonId = String(data.anon_family_id || "anon").replace(/[^a-zA-Z0-9_\-]/g, "").slice(0, 40) || "anon";
  var famCounterKey = "ai_fam_" + dayKey + "_" + anonId;
  var globalCounterKey = "ai_glob_" + dayKey;
  var famCount = parseInt(cache.get(famCounterKey) || "0", 10) || 0;
  var globCount = parseInt(cache.get(globalCounterKey) || "0", 10) || 0;

  if (famCount >= AI_DAILY_PER_FAMILY_LIMIT || globCount >= AI_DAILY_GLOBAL_LIMIT) {
    return {
      ok: false,
      quota_exceeded: true,
      error: "Daily free AI bill scan limit reached — switched to offline scan."
    };
  }

  var prompt = buildBillExtractionPrompt();
  var errors = [];

  for (var k = 0; k < providers.length; k++) {
    var provider = providers[k];
    var out = null;
    try {
      if (provider === "groq") {
        out = callGroqVision(getProp("GROQ_API_KEY"), prompt, pages);
      } else if (provider === "openrouter") {
        out = callOpenRouterVision(getProp("OPENROUTER_API_KEY"), prompt, pages);
      } else if (provider === "mistral") {
        out = callMistralVision(getProp("MISTRAL_API_KEY"), prompt, pages);
      } else if (provider === "gemini") {
        out = callGeminiVision(getProp("GEMINI_API_KEY"), prompt, pages);
      }
    } catch (err) {
      out = { ok: false, error: provider + ": " + String(err) };
    }

    if (out && out.ok && out.parsed && Array.isArray(out.parsed.items)) {
      cache.put(famCounterKey, String(famCount + 1), 21600);
      cache.put(globalCounterKey, String(globCount + 1), 21600);
      return {
        ok: true,
        engine: provider + "-ai",
        model: out.model || provider,
        store_name: String(out.parsed.store_name || "Local Store"),
        order_id: String(out.parsed.order_id || "").toUpperCase(),
        bill_date: String(out.parsed.bill_date || new Date().toISOString().slice(0, 10)),
        total_amount: Number(out.parsed.total_amount) || 0,
        items: out.parsed.items
      };
    }

    errors.push(out && out.error ? out.error : provider + ": unknown error");
  }

  return { ok: false, error: errors.join(" | ") || "All AI providers temporarily busy." };
}

function buildOpenAiUserContent(prompt, pages) {
  var content = [{ type: "text", text: prompt }];
  for (var i = 0; i < pages.length; i++) {
    content.push({
      type: "image_url",
      image_url: {
        url: "data:" + pages[i].mime + ";base64," + pages[i].b64
      }
    });
  }
  return content;
}

function getGroqVisionModels(apiKey) {
  var cache = CacheService.getScriptCache();
  var cached = cache.get("groq_vision_models_v1");
  var best = cache.get("groq_best_vision_model");
  if (cached) {
    try {
      var list = JSON.parse(cached);
      if (Array.isArray(list) && list.length > 0) {
        if (best && list.indexOf(best) > 0) {
          list = [best].concat(list.filter(function (x) { return x !== best; }));
        }
        return list;
      }
    } catch (e) {}
  }

  try {
    var res = UrlFetchApp.fetch("https://api.groq.com/openai/v1/models", {
      method: "get",
      headers: { Authorization: "Bearer " + apiKey },
      muteHttpExceptions: true
    });
    if (res.getResponseCode() >= 200 && res.getResponseCode() < 300) {
      var body = JSON.parse(res.getContentText() || "{}");
      var items = Array.isArray(body.data) ? body.data : [];
      var skipRe = /(whisper|orpheus|guard|safeguard|tts|playai|distil|compound|embed)/i;
      var candidates = [];
      for (var i = 0; i < items.length; i++) {
        var id = items[i] && items[i].id ? String(items[i].id) : "";
        if (!id || skipRe.test(id)) continue;
        candidates.push(id);
      }
      var score = function (id) {
        var s = id.toLowerCase();
        if (s.indexOf("qwen3.8") !== -1) return 100;
        if (s.indexOf("vl") !== -1 || s.indexOf("vision") !== -1) return 90;
        if (s.indexOf("llama-4") !== -1 || s.indexOf("scout") !== -1 || s.indexOf("maverick") !== -1) return 80;
        if (s.indexOf("qwen") !== -1) return 60;
        if (s.indexOf("gemma") !== -1) return 50;
        return 10;
      };
      candidates.sort(function (a, b) {
        var diff = score(b) - score(a);
        return diff !== 0 ? diff : a.localeCompare(b);
      });
      var top = candidates.slice(0, 4);
      if (top.length > 0) {
        cache.put("groq_vision_models_v1", JSON.stringify(top), 21600);
        if (best && top.indexOf(best) > 0) {
          top = [best].concat(top.filter(function (x) { return x !== best; }));
        }
        return top;
      }
    }
  } catch (e) {}

  return GROQ_FALLBACK_MODELS.slice();
}

function callGroqVision(apiKey, prompt, pages) {
  var errs = [];
  var content = buildOpenAiUserContent(prompt, pages);
  var models = getGroqVisionModels(apiKey);
  var cache = CacheService.getScriptCache();

  for (var i = 0; i < models.length; i++) {
    var model = models[i];
    var res = UrlFetchApp.fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "post",
      contentType: "application/json",
      headers: { Authorization: "Bearer " + apiKey },
      payload: JSON.stringify({
        model: model,
        messages: [{ role: "user", content: content }],
        temperature: 0.1,
        max_completion_tokens: 6000
      }),
      muteHttpExceptions: true
    });
    var code = res.getResponseCode();
    var body = res.getContentText() || "";
    if (code >= 200 && code < 300) {
      var parsed = parseOpenAiJsonResponse(body);
      if (parsed && Array.isArray(parsed.items)) {
        cache.put("groq_best_vision_model", model, 43200);
        return { ok: true, model: model, parsed: parsed };
      }
      errs.push("groq(" + model + "): invalid JSON");
    } else {
      errs.push("groq(" + model + ") HTTP " + code + ": " + body.slice(0, 120));
    }
  }
  return { ok: false, error: errs.join("; ") };
}

function callOpenRouterVision(apiKey, prompt, pages) {
  var content = buildOpenAiUserContent(prompt, pages);
  var errs = [];
  for (var i = 0; i < OPENROUTER_MODELS.length; i++) {
    var model = OPENROUTER_MODELS[i];
    var res = UrlFetchApp.fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "post",
      contentType: "application/json",
      headers: {
        Authorization: "Bearer " + apiKey,
        "HTTP-Referer": "https://vicky1985ai.github.io/smartpantry/",
        "X-Title": "SmartPantry"
      },
      payload: JSON.stringify({
        model: model,
        messages: [{ role: "user", content: content }],
        temperature: 0.1,
        max_tokens: 6500
      }),
      muteHttpExceptions: true
    });
    var code = res.getResponseCode();
    var body = res.getContentText() || "";
    if (code >= 200 && code < 300) {
      var parsed = parseOpenAiJsonResponse(body);
      if (parsed && Array.isArray(parsed.items)) {
        var outer = JSON.parse(body);
        return { ok: true, model: (outer && outer.model) || model, parsed: parsed };
      }
      errs.push("or(" + model + "): invalid JSON");
      continue;
    }
    errs.push("or(" + model + ") HTTP " + code + ": " + body.slice(0, 120));
    // Retry next free Vision model on temporary outage, rate limit, unsupported option, or missing model
    if (code !== 400 && code !== 404 && code !== 429 && code !== 500 && code !== 502 && code !== 503 && code !== 504) {
      break;
    }
  }
  return { ok: false, error: errs.join("; ") };
}

function callMistralVision(apiKey, prompt, pages) {
  var content = buildOpenAiUserContent(prompt, pages);
  var errs = [];
  for (var i = 0; i < MISTRAL_MODELS.length; i++) {
    var model = MISTRAL_MODELS[i];
    var res = UrlFetchApp.fetch("https://api.mistral.ai/v1/chat/completions", {
      method: "post",
      contentType: "application/json",
      headers: { Authorization: "Bearer " + apiKey },
      payload: JSON.stringify({
        model: model,
        messages: [{ role: "user", content: content }],
        temperature: 0.1,
        max_tokens: 6000
      }),
      muteHttpExceptions: true
    });
    var code = res.getResponseCode();
    var body = res.getContentText() || "";
    if (code >= 200 && code < 300) {
      var parsed = parseOpenAiJsonResponse(body);
      if (parsed && Array.isArray(parsed.items)) {
        return { ok: true, model: model, parsed: parsed };
      }
      errs.push("mistral(" + model + "): invalid JSON");
      continue;
    }
    errs.push("mistral(" + model + ") HTTP " + code + ": " + body.slice(0, 120));
    if (code !== 400 && code !== 404 && code !== 429 && code !== 500 && code !== 502 && code !== 503 && code !== 504) {
      break;
    }
  }
  return { ok: false, error: errs.join("; ") };
}

function callGeminiVision(apiKey, prompt, pages) {
  var parts = [{ text: prompt }];
  for (var i = 0; i < pages.length; i++) {
    parts.push({
      inline_data: {
        mime_type: pages[i].mime,
        data: pages[i].b64
      }
    });
  }
  var payload = {
    contents: [{ role: "user", parts: parts }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: "application/json"
    }
  };
  var lastErr = "";
  for (var m = 0; m < GEMINI_MODELS.length; m++) {
    var model = GEMINI_MODELS[m];
    var url = "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent?key=" + encodeURIComponent(apiKey);
    var res = UrlFetchApp.fetch(url, {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });
    var code = res.getResponseCode();
    var body = res.getContentText() || "";
    if (code >= 200 && code < 300) {
      var parsed = parseGeminiJsonResponse(body);
      if (parsed && Array.isArray(parsed.items)) {
        return { ok: true, model: model, parsed: parsed };
      }
      lastErr = "gemini(" + model + "): invalid JSON output";
      break;
    }
    lastErr = "gemini(" + model + ") HTTP " + code + ": " + body.slice(0, 180);
    if (code !== 404 && code !== 429 && code !== 503) {
      break;
    }
  }
  return { ok: false, error: lastErr };
}

function parseOpenAiJsonResponse(bodyText) {
  var outer = JSON.parse(bodyText);
  var msg = outer && outer.choices && outer.choices[0] && outer.choices[0].message;
  if (!msg) return null;
  var text = "";
  if (typeof msg.content === "string") {
    text = msg.content;
  } else if (Array.isArray(msg.content)) {
    for (var i = 0; i < msg.content.length; i++) {
      if (msg.content[i] && msg.content[i].text) text += msg.content[i].text;
    }
  }
  return extractJsonObject(text);
}

function parseGeminiJsonResponse(bodyText) {
  var outer = JSON.parse(bodyText);
  var text = "";
  if (outer && outer.candidates && outer.candidates[0] && outer.candidates[0].content && outer.candidates[0].content.parts) {
    var rparts = outer.candidates[0].content.parts;
    for (var i = 0; i < rparts.length; i++) {
      if (rparts[i] && rparts[i].text) text += rparts[i].text;
    }
  }
  return extractJsonObject(text);
}

function extractJsonObject(rawText) {
  if (!rawText) return null;
  var cleaned = String(rawText)
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch (e) {
    var firstBrace = cleaned.indexOf("{");
    var lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      var slice = cleaned.slice(firstBrace, lastBrace + 1).replace(/,\s*([}\]])/g, "$1");
      try {
        return JSON.parse(slice);
      } catch (e2) {}
    }
    // Recover valid prefix if a very long 40+ item receipt clipped near the closing bracket
    if (firstBrace !== -1 && cleaned.indexOf('"items"') !== -1) {
      var lastObjEnd = cleaned.lastIndexOf("}");
      while (lastObjEnd > firstBrace) {
        var attempt = cleaned.slice(firstBrace, lastObjEnd + 1).replace(/,\s*$/, "") + "]}";
        try {
          var rec = JSON.parse(attempt);
          if (rec && Array.isArray(rec.items)) return rec;
        } catch (e3) {}
        lastObjEnd = cleaned.lastIndexOf("}", lastObjEnd - 1);
      }
    }
    return null;
  }
}

function buildBillExtractionPrompt() {
  return [
    "You are an expert Indian supermarket, kirana, and quick-commerce receipt reader (Reliance Smart, JioMart, DMart, Zepto, Swiggy Instamart, Blinkit, BigBasket, Amazon Fresh, Flipkart Grocery).",
    "Read ALL attached receipt page images together as ONE single bill.",
    "CRITICAL RULES:",
    "1. TABLE COLUMNS: Carefully align each row's 2D columns: Description | Net Price (rate per unit/kg) | Qty | Value (actual amount paid).",
    "   - ALWAYS use the rightmost VALUE / AMOUNT PAID as price_paid — NEVER use the per-kg Net Price!",
    "2. EXACT PURCHASED QUANTITY (NEVER confuse pack-size label with purchased weight!):",
    "   - Loose weighted items like '170113 LSE PRE JGRY 1kg CBD | 78.98 | 0.236 | 18.64':",
    "     quantity = 0.236, unit = 'kg', price_paid = 18.64 (because user bought 236 g, NOT 1 kg!).",
    "   - Loose item '120230 LOOSE RAW PEANUTS1KG | 173.00 | 0.580 | 100.34':",
    "     quantity = 0.58, unit = 'kg', price_paid = 100.34.",
    "   - Multi-pack staples like '110100 ASHUD W WHT ATTA10KG | 465.00 | 2 | 930.00':",
    "     quantity = 20, unit = 'kg', price_paid = 930 (2 packs x 10 kg = 20 kg total!).",
    "   - Single pack staples like 'BEST FARMS MASO 500G | 75.00 | 1 | 75.00':",
    "     quantity = 0.5, unit = 'kg', price_paid = 75 (convert 500g->0.5 kg, 500ml->0.5 L).",
    "   - Countable household items like 'ODNL LAV BLK 72G | 81.00 | 6 | 486.00':",
    "     quantity = 6, unit = 'pcs', price_paid = 486.",
    "3. SEPARATE CANONICAL ITEM NAME FROM BRAND (SO SAME STAPLES NEVER DUPLICATE!):",
    "   - 'Tata Sampann Arhar Dal', 'Lifegood Arhar', 'BB Royal Toor Dal' -> canonical_name: 'Arhar / Toor Dal', brand: 'Tata Sampann' / 'Lifegood' / 'BB Royal'.",
    "   - Decode Indian POS abbreviations accurately:",
    "     ASHUD -> brand 'Aashirvaad', canonical_name 'Whole Wheat Atta'",
    "     RDLBL -> brand 'Red Label', canonical_name 'Tea Leaves'",
    "     MD -> brand 'Mother Dairy'; AD -> brand 'Aanchal Dairy'; GL / GOOD LF -> brand 'Good Life'",
    "     WKFLD -> brand 'Weikfield'; DLMNT -> brand 'Del Monte'; PTJ DK TP -> brand 'Patanjali', canonical_name 'Toothpaste'",
    "     COL UW PURPLE TP -> brand 'Colgate', canonical_name 'Toothpaste'",
    "     ODNL LAV BLK -> brand 'Odonil', canonical_name 'Air Freshener Block'",
    "     MR MSCLE DRANEX -> brand 'Mr Muscle', canonical_name 'Drain Cleaner'",
    "     W320 -> 'Cashew (Kaju)'; LSE PRE JGRY -> 'Jaggery (Gud)'; MASO WHL BLK -> 'Masoor Dal (Whole)'; MASO -> 'Masoor Dal'.",
    "   - Keep vegetables/fruits clean (e.g., 'Tomato', 'Onion', 'Garlic', 'Green Peas', 'Lemon', 'Cucumber', 'Cauliflower', 'Ginger', 'Papaya', 'Amla (Gooseberry)').",
    "   - Put generic brand as '' for loose unbranded items.",
    "4. ORDER METADATA:",
    "   - store_name: clean store name (e.g., 'Reliance Smart', 'JioMart', 'Zepto', 'DMart', 'Blinkit', 'Swiggy Instamart', 'Amazon', 'Flipkart', 'BigBasket').",
    "   - order_id: prefer TaxInvoice#, Invoice#, Order ID, or Bill No (e.g., 'TNC116426583496').",
    "   - bill_date: YYYY-MM-DD format.",
    "   - total_amount: Net Sales Value / Total Amount Paid (number).",
    "5. NON-GROCERY FLAG:",
    "   - Set is_grocery = false for seasonal decor, gift wrap, utensils, hot water bags, clothes, napkins, party items (still include them so user can choose).",
    "   - Set is_grocery = true for food, staples, spices, dairy, produce, cleaning supplies, toiletries, medicines, stationery.",
    "6. SKIP GST headers, totals, savings banners, discounts, payment lines, and barcode/QR text.",
    "Return ONLY compact valid JSON (no extra text, no markdown fences) matching this exact schema:",
    "{",
    '  "store_name": "string",',
    '  "order_id": "string",',
    '  "bill_date": "YYYY-MM-DD",',
    '  "total_amount": 0,',
    '  "items": [',
    "    {",
    '      "canonical_name": "string",',
    '      "brand": "string",',
    '      "category": "Grains & Dals | Cooking Oils & Ghee | Spices & Masalas | Dairy & Eggs | Vegetables & Fruits | Snacks & Beverages | Cleaning & Household | Personal Care | Stationery | Other",',
    '      "quantity": 0,',
    '      "unit": "kg | g | L | ml | pcs | pack",',
    '      "price_paid": 0,',
    '      "is_grocery": true',
    "    }",
    "  ]",
    "}"
  ].join("\n");
}

function testAI() {
  var providers = getConfiguredProviders();
  Logger.log("Configured AI providers: " + JSON.stringify(providers));
  if (providers.indexOf("groq") !== -1) {
    var r = UrlFetchApp.fetch("https://api.groq.com/openai/v1/models", {
      headers: { Authorization: "Bearer " + getProp("GROQ_API_KEY") },
      muteHttpExceptions: true
    });
    Logger.log("Groq check HTTP " + r.getResponseCode());
  }
  if (providers.indexOf("openrouter") !== -1) {
    var r2 = UrlFetchApp.fetch("https://openrouter.ai/api/v1/auth/key", {
      headers: { Authorization: "Bearer " + getProp("OPENROUTER_API_KEY") },
      muteHttpExceptions: true
    });
    Logger.log("OpenRouter check HTTP " + r2.getResponseCode());
  }
}

function doGet() {
  var providers = getConfiguredProviders();
  var groqKey = getProp("GROQ_API_KEY");
  var groqModels = groqKey ? getGroqVisionModels(groqKey) : [];
  return jsonResponse({
    status: "SmartPantry Insights & Multi-AI Endpoint Ready",
    ai_ready: providers.length > 0,
    providers: providers,
    groq_models: groqModels
  });
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function appendRowWithHeader(ss, sheetName, headers, row) {
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight("bold");
  } else if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight("bold");
  }
  sheet.appendRow(row);
}
