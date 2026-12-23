/**
 * SmartPantry v2 — Free Founder Insights & Gemini Vision AI Bill Scanner (Google Apps Script)
 *
 * ONE single free Web App URL powers BOTH:
 *   1. Anonymous product/market trend logging into Google Sheets (zero PII!)
 *   2. Secure Free Google Gemini Vision AI Bill Scanning (API key stays hidden here — NEVER in the app!)
 *
 * How to activate AI Smart Bill Scan (takes 90 seconds, costs ₹0/month):
 *   1. Open https://aistudio.google.com/apikey (sign in with vicky1985ai@gmail.com) -> Create API key -> Copy it.
 *   2. Open your existing Google Sheet -> Extensions -> Apps Script.
 *   3. Replace the entire Code.gs content with this file -> Save (Ctrl+S).
 *   4. Click the Gear icon (Project Settings) on the left -> scroll to "Script properties" -> Add script property:
 *        Property: GEMINI_API_KEY
 *        Value:    (paste your AIza... key from Google AI Studio)
 *      Click "Save script properties".
 *   5. Click Deploy -> Manage deployments -> Edit (pencil icon) -> Version: "New version" -> Deploy.
 *      (Your existing Web App URL stays EXACTLY the same — zero app rebuild needed!)
 */

var AI_DAILY_PER_FAMILY_LIMIT = 10;
var AI_DAILY_GLOBAL_LIMIT = 300;
var AI_MAX_PAGES = 5;
var AI_MAX_BASE64_CHARS_PER_PAGE = 5500000; // ~4 MB JPEG per page
var GEMINI_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash"];

function getGeminiApiKey() {
  var propKey = PropertiesService.getScriptProperties().getProperty("GEMINI_API_KEY");
  return propKey ? String(propKey).trim() : "";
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
  var apiKey = getGeminiApiKey();
  if (!apiKey) {
    return {
      ok: false,
      ai_not_configured: true,
      error: "Gemini API key is not configured yet in Apps Script properties."
    };
  }

  var pages = Array.isArray(data.pages) ? data.pages : [];
  if (pages.length === 0) {
    return { ok: false, error: "No bill page images received." };
  }
  if (pages.length > AI_MAX_PAGES) {
    pages = pages.slice(0, AI_MAX_PAGES);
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

  var parts = [{ text: buildBillExtractionPrompt() }];
  for (var i = 0; i < pages.length; i++) {
    var p = pages[i] || {};
    var b64 = String(p.base64 || "").replace(/^data:[^;]+;base64,/, "").trim();
    if (!b64 || b64.length > AI_MAX_BASE64_CHARS_PER_PAGE) continue;
    var mime = String(p.mime_type || "image/jpeg");
    if (mime !== "image/jpeg" && mime !== "image/png" && mime !== "image/webp") {
      mime = "image/jpeg";
    }
    parts.push({
      inline_data: {
        mime_type: mime,
        data: b64
      }
    });
  }

  if (parts.length < 2) {
    return { ok: false, error: "Could not read bill image payload." };
  }

  var payload = {
    contents: [{ role: "user", parts: parts }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: "application/json"
    }
  };

  var lastError = "";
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
    var bodyText = res.getContentText() || "";

    if (code >= 200 && code < 300) {
      var parsed = parseGeminiJsonResponse(bodyText);
      if (parsed && Array.isArray(parsed.items)) {
        cache.put(famCounterKey, String(famCount + 1), 21600);
        cache.put(globalCounterKey, String(globCount + 1), 21600);
        return {
          ok: true,
          engine: "gemini-ai",
          model: model,
          store_name: String(parsed.store_name || "Local Store"),
          order_id: String(parsed.order_id || "").toUpperCase(),
          bill_date: String(parsed.bill_date || new Date().toISOString().slice(0, 10)),
          total_amount: Number(parsed.total_amount) || 0,
          items: parsed.items
        };
      }
      lastError = "AI returned unexpected JSON format.";
      break;
    }

    lastError = "Gemini HTTP " + code + ": " + bodyText.slice(0, 220);
    // Only retry next model on quota/model-not-found errors
    if (code !== 404 && code !== 429 && code !== 503) {
      break;
    }
  }

  return { ok: false, error: lastError || "AI service temporarily busy." };
}

function parseGeminiJsonResponse(bodyText) {
  var outer = JSON.parse(bodyText);
  var candidateText = "";
  if (outer && outer.candidates && outer.candidates[0] && outer.candidates[0].content && outer.candidates[0].content.parts) {
    var rparts = outer.candidates[0].content.parts;
    for (var i = 0; i < rparts.length; i++) {
      if (rparts[i] && rparts[i].text) {
        candidateText += rparts[i].text;
      }
    }
  }
  if (!candidateText) return null;
  var cleaned = candidateText.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/i, "").trim();
  return JSON.parse(cleaned);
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
    "Return ONLY valid JSON matching this exact schema:",
    "{",
    '  "store_name": "string",',
    '  "order_id": "string",',
    '  "bill_date": "YYYY-MM-DD",',
    '  "total_amount": 0,',
    '  "items": [',
    "    {",
    '      "canonical_name": "string",',
    '      "brand": "string",',
    '      "raw_text": "string",',
    '      "category": "Grains & Dals | Cooking Oils & Ghee | Spices & Masalas | Dairy & Eggs | Vegetables & Fruits | Snacks & Beverages | Cleaning & Household | Personal Care | Stationery | Other",',
    '      "quantity": 0,',
    '      "unit": "kg | g | L | ml | pcs | pack",',
    '      "price_paid": 0,',
    '      "rate_per_unit": 0,',
    '      "is_grocery": true',
    "    }",
    "  ]",
    "}"
  ].join("\n");
}

function doGet() {
  return jsonResponse({
    status: "SmartPantry Insights & AI Endpoint Ready",
    ai_ready: Boolean(getGeminiApiKey())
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
