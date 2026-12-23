/**
 * SmartPantry v2 Multi-Page Bill Scanner (AI Vision + Upgraded Offline POS Parser)
 *
 * - Default mode: When ANALYTICS_WEBHOOK_URL is configured and Gemini Vision AI is active
 *   in the founder's free Google Apps Script, sends compressed page images transiently over HTTPS
 *   for ~98% accuracy on Indian thermal bills (Reliance Smart, DMart, Kirana, Zepto, Blinkit, etc.).
 * - Automatic Fallback: If offline, before Gemini key is set, or if daily free quota is reached,
 *   seamlessly falls back to the upgraded table-aware offline parser (pdf.js + Tesseract.js).
 */
(function (root) {
  let tesseractPromise = null;
  let pdfJsPromise = null;
  const MAX_PAGES = 5;
  const MAX_IMAGE_WIDTH = 1400;

  const STORE_PATTERNS = [
    { name: "Blinkit", regex: /\bblinkit\b|\bgrofers\b/i },
    { name: "Zepto", regex: /\bzepto\b|\bkiranakart\b/i },
    { name: "Swiggy Instamart", regex: /\binstamart\b|\bswiggy\b|\bbundl\b/i },
    { name: "Amazon", regex: /\bamazon(?:\.in)?\b|\bamazon\s*fresh\b/i },
    { name: "Flipkart", regex: /\bflipkart\b|\bflipkart\s*grocery\b|\bsupermart\b/i },
    { name: "Reliance Smart", regex: /\breliance\s*smart\b|\bsmart\s*bazaar\b/i },
    { name: "JioMart", regex: /\bjiomart\b|\bjio\s*mart\b|\breliance\s*retail\b/i },
    { name: "BigBasket", regex: /\bbigbasket\b|\bbig\s*basket\b|\bbbnow\b|\bsupermarket\s*grocery\b/i },
    { name: "DMart", regex: /\bd[\s\-]*mart\b|\bavenue\s*supermarts\b/i },
    { name: "More", regex: /\bmore\s*(retail|megastore|supermarket)?\b/i }
  ];

  const NOISE_LINE_REGEX = /(sub\s*total|grand\s*total|total\s*amount|net\s*sales\s*value|gross\s*sales\s*value|total\s*discount|net\s*payable|amount\s*paid|bill\s*total|to\s*pay|delivery\s*(fee|charge)|handling\s*(fee|charge)|platform\s*fee|packing\s*charge|small\s*cart|surge|discount|coupon|you\s*have\s*saved|saved\s*rs|cgst|sgst|igst|cess\b|gst\s*breakup|taxable\s*amount|tax\s*invoice|original\s*for\s*recipient|order\s*(id|no|number|date|#)|bill\s*(no|date|#)|payment\s*ref|onlineeft|rone\s*card|sold\s*by|ship\s*to|delivered\s*to|customer\s*care|customer\s*type|place\s*of\s*supply|cin\s*no|gstin|fssai|thank\s*you|terms\s*&|certify\s*that|hsn\s*code|item\s*description|net\s*price|pos\s*no|cashier|store\s*:|items\s*:\s*\d+)/i;
  const HEADER_ONLY_LINE_REGEX = /^(total|date|order|bill|tax|items?|qty|mrp|amount|price|ind|1\)|2\)|3\))\b[:\s]/i;
  const DATE_ONLY_LINE_REGEX = /^(?:date[:\s]*)?\d{1,4}[\-\/\s](?:\d{1,2}|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\-\/\s,]*\d{2,4}$/i;
  const NON_GROCERY_REGEX = /\b(x\s*mas|christmas|decor|gift\s*wrap|hot\s*water\s*bag|cocktail\s*paper|sterling|fleece|towel|utensil|fridge\s*bottle)\b/i;

  function getStoreModule() {
    if (typeof window !== "undefined" && window.PantryStore) return window.PantryStore;
    if (typeof root !== "undefined" && root.PantryStore) return root.PantryStore;
    if (typeof require === "function") {
      try {
        return require("./store.js");
      } catch (e) {}
    }
    return null;
  }

  function getConfigModule() {
    if (typeof window !== "undefined" && window.SMARTPANTRY_CONFIG) return window.SMARTPANTRY_CONFIG;
    if (typeof root !== "undefined" && root.SMARTPANTRY_CONFIG) return root.SMARTPANTRY_CONFIG;
    return null;
  }

  function detectStoreName(text) {
    for (const s of STORE_PATTERNS) {
      if (s.regex.test(text)) return s.name;
    }
    return "Local Store";
  }

  function detectOrderId(text) {
    const src = String(text || "");
    const amazonMatch = src.match(/\b(\d{3}-\d{7}-\d{7})\b/);
    if (amazonMatch) return amazonMatch[1].toUpperCase();

    const flipkartMatch = src.match(/\b(OD\d{12,22})\b/i);
    if (flipkartMatch) return flipkartMatch[1].toUpperCase();

    const taxInvMatch = src.match(/tax\s*invoice\s*[#:]?\s*([A-Z0-9][A-Z0-9\-_\/]{5,28})/i);
    if (taxInvMatch) return taxInvMatch[1].trim().toUpperCase();

    const payRefMatch = src.match(/payment\s*ref\s*(?:no\.?)?\s*[#:]?\s*([A-Z0-9][A-Z0-9\-_\/]{5,28})/i);
    if (payRefMatch) return payRefMatch[1].trim().toUpperCase();

    const labeledMatch = src.match(/(?:order\s*(?:id|no\.?|number|#)|invoice\s*(?:no\.?|#)|bill\s*(?:no\.?|#))[:\s#\-]*([A-Z0-9][A-Z0-9\-_\/]{2,28})/i);
    if (labeledMatch) return labeledMatch[1].trim().toUpperCase();

    return "";
  }

  function fnv1aHex(str, seed) {
    let h = seed >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return ("00000000" + h.toString(16)).slice(-8);
  }

  function computeOrderFingerprint(order) {
    const o = order || {};
    const store = String(o.store_name || "").trim().toLowerCase().replace(/\s+/g, " ");
    const date = String(o.bill_date || "").trim();
    const total = Math.round((Number(o.total_amount) || 0) * 100);
    const itemsSig = (o.items || [])
      .filter((it) => it && it.name && String(it.name).trim())
      .map((it) => {
        const nm = String(it.name).trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
        const qt = Math.round((Number(it.quantity) || 1) * 1000);
        const pr = Math.round((Number(it.price_paid) || 0) * 100);
        return `${nm}:${qt}:${pr}`;
      })
      .sort()
      .join("|");
    const canonical = `${store}||${date}||${total}||${itemsSig}`;
    return `fp_${fnv1aHex(canonical, 0x811c9dc5)}${fnv1aHex(canonical, 0x9e3779b1)}`;
  }

  function detectBillDate(text) {
    const iso = text.match(/\b(20\d{2})[\-\/](\d{1,2})[\-\/](\d{1,2})\b/);
    if (iso) {
      return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
    }
    const dmy = text.match(/\b(\d{1,2})[\-\/](\d{1,2})[\-\/](20\d{2})\b/);
    if (dmy) {
      return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
    }
    const months = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };
    const monMatch = text.match(/\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[\s,]+(20\d{2})\b/i);
    if (monMatch) {
      const m = months[monMatch[2].toLowerCase().slice(0, 3)] || "01";
      return `${monMatch[3]}-${m}-${monMatch[1].padStart(2, "0")}`;
    }
    return new Date().toISOString().slice(0, 10);
  }

  function detectTotalAmount(text) {
    const lines = text.split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (/\b(grand\s*total|net\s*sales\s*value|net\s*payable|total\s*payable|total\s*amount\s*paid|amount\s*paid|bill\s*total|to\s*pay|total)\b/i.test(line)) {
        const numMatch = line.match(/(?:₹|Rs\.?|INR)?\s*(\d[\d,]*\.?\d*)\s*$/i);
        if (numMatch) {
          const val = parseFloat(numMatch[1].replace(/,/g, ""));
          if (!isNaN(val) && val > 0) return val;
        }
      }
    }
    return 0;
  }

  function extractPackSize(lineText) {
    // Handles both "500G", "10KG", "1L" and attached forms like "ATTA10KG" / "PEANUTS1KG"
    const m = String(lineText || "").match(/(\d+(?:\.\d+)?)\s*(kg|kgs|gm|gms|g|ltr|litre|litres|l|ml)\b/i);
    if (!m) return null;
    const rawVal = parseFloat(m[1]);
    if (isNaN(rawVal) || rawVal <= 0) return null;
    const rawUnit = m[2].toLowerCase();

    if (rawUnit === "kg" || rawUnit === "kgs") {
      return { value: rawVal, unit: "kg", gramsOrMl: rawVal * 1000 };
    }
    if (rawUnit === "g" || rawUnit === "gm" || rawUnit === "gms") {
      if (rawVal >= 250) {
        return { value: Math.round((rawVal / 1000) * 1000) / 1000, unit: "kg", gramsOrMl: rawVal };
      }
      return { value: rawVal, unit: "g", gramsOrMl: rawVal };
    }
    if (rawUnit === "l" || rawUnit === "ltr" || rawUnit === "litre" || rawUnit === "litres") {
      return { value: rawVal, unit: "L", gramsOrMl: rawVal * 1000 };
    }
    if (rawUnit === "ml") {
      if (rawVal >= 250) {
        return { value: Math.round((rawVal / 1000) * 1000) / 1000, unit: "L", gramsOrMl: rawVal };
      }
      return { value: rawVal, unit: "ml", gramsOrMl: rawVal };
    }
    return null;
  }

  function parseQuantityAndUnit(lineText, defaultUnit) {
    const pack = extractPackSize(lineText);
    if (pack) {
      return { quantity: pack.value, unit: pack.unit };
    }
    const countMatch = String(lineText || "").match(/(\d+(?:\.\d+)?)\s*(pcs|pc|pack|packs|bottle|box|roll|strip|bundle)\b/i);
    if (countMatch) {
      let u = countMatch[2].toLowerCase();
      if (u === "pc") u = "pcs";
      else if (u === "packs") u = "pack";
      return { quantity: parseFloat(countMatch[1]) || 1, unit: u };
    }
    return { quantity: 1, unit: defaultUnit || "pcs" };
  }

  function normalizeParsedItem(storeMod, rawName, explicitBrand, qty, unit, pricePaid, isGrocery) {
    const norm = storeMod && storeMod.normalizeGroceryItem
      ? storeMod.normalizeGroceryItem(rawName, explicitBrand)
      : { canonical_name: String(rawName || "").trim(), brand: explicitBrand || "", category: "Other", default_unit: unit || "pcs" };

    const cleanUnit = storeMod && storeMod.normalizeUnit
      ? storeMod.normalizeUnit(unit || norm.default_unit || "pcs")
      : (unit || "pcs");

    const std = storeMod && storeMod.computeStandardUnitPrice
      ? storeMod.computeStandardUnitPrice(pricePaid, qty, cleanUnit)
      : { unit_price: qty > 0 ? Math.round((pricePaid / qty) * 100) / 100 : pricePaid, std_unit: cleanUnit };

    const nonGroc = isGrocery === false || (isGrocery === undefined && NON_GROCERY_REGEX.test(rawName));
    const effectiveUnit = nonGroc && cleanUnit === "kg" && !extractPackSize(rawName) ? "pcs" : cleanUnit;
    const effectiveCategory = nonGroc && norm.category === "Grains & Dals" ? "Other" : (norm.category || "Other");

    const effectiveStd = storeMod && storeMod.computeStandardUnitPrice
      ? storeMod.computeStandardUnitPrice(pricePaid, qty, effectiveUnit)
      : std;

    return {
      name: norm.canonical_name || String(rawName || "").trim(),
      brand: norm.brand || String(explicitBrand || "").trim(),
      raw_text: String(rawName || "").trim(),
      category: effectiveCategory,
      quantity: Math.round((Number(qty) || 1) * 1000) / 1000,
      unit: effectiveUnit,
      price_paid: Math.round((Number(pricePaid) || 0) * 100) / 100,
      unit_price: effectiveStd.unit_price,
      std_unit: effectiveStd.std_unit,
      is_grocery: !nonGroc,
      selected: !nonGroc
    };
  }

  function parseReceiptText(rawText) {
    const text = String(rawText || "");
    const storeName = detectStoreName(text);
    const billDate = detectBillDate(text);
    const detectedTotal = detectTotalAmount(text);
    const storeMod = getStoreModule();
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

    const items = [];
    let runningSum = 0;

    lines.forEach((line) => {
      if (line.length < 4) return;
      if (NOISE_LINE_REGEX.test(line)) return;
      if (HEADER_ONLY_LINE_REGEX.test(line)) return;
      if (DATE_ONLY_LINE_REGEX.test(line)) return;

      // 1) Try Indian Supermarket 3-column POS format:
      //    "<HSN?> <Description> <Net Price> <Qty> <Value>"
      //    e.g. "170113 LSE PRE JGRY 1kg CBD 78.98 0.236 18.64"
      //    e.g. "110100 ASHUD W WHT ATTA10KG 465.00 2 930.00"
      const pos3Match = line.match(/^(.+?)\s+(\d{1,5}(?:\.\d{1,2})?)\s+(\d{1,4}(?:\.\d{1,3})?)\s+(\d{1,6}(?:\.\d{1,2})?)\s*$/);
      if (pos3Match) {
        const descRaw = pos3Match[1].replace(/^\d{4,8}\s+/, "").trim();
        const netPrice = parseFloat(pos3Match[2]);
        const colQty = parseFloat(pos3Match[3]);
        const valuePaid = parseFloat(pos3Match[4]);
        const mathOk = netPrice > 0 && colQty > 0 && valuePaid > 0
          && Math.abs(netPrice * colQty - valuePaid) <= Math.max(1.5, valuePaid * 0.03);

        if (mathOk && /[a-zA-Z]{2,}/.test(descRaw)) {
          const norm = storeMod && storeMod.normalizeGroceryItem ? storeMod.normalizeGroceryItem(descRaw, "") : { default_unit: "kg", category: "Other" };
          const pack = extractPackSize(descRaw);
          const qtyIsDecimal = pos3Match[3].indexOf(".") !== -1 || colQty < 1;

          let totalQty = colQty;
          let finalUnit = norm.default_unit || "pcs";

          if (qtyIsDecimal || (pack && pack.value === 1 && pack.unit === "kg" && colQty < 1)) {
            // Loose weighted produce / kirana item: Qty column IS kg!
            totalQty = colQty;
            finalUnit = (pack && (pack.unit === "L" || pack.unit === "ml")) ? "L" : "kg";
          } else if (pack && Number.isInteger(colQty)) {
            // Multi-pack staple vs small-gram countable household item (e.g. 72g air freshener block x 6)
            const isCountableCategory = /personal care|cleaning/i.test(norm.category || "") && pack.gramsOrMl < 200;
            if (!isCountableCategory && (pack.unit === "kg" || pack.unit === "L") && pack.gramsOrMl >= 250) {
              totalQty = Math.round(colQty * pack.value * 1000) / 1000;
              finalUnit = pack.unit;
            } else if (!isCountableCategory && pack.gramsOrMl >= 100 && pack.unit === "g") {
              totalQty = Math.round(((colQty * pack.gramsOrMl) / 1000) * 1000) / 1000;
              finalUnit = "kg";
            } else if (!isCountableCategory && pack.gramsOrMl >= 100 && pack.unit === "ml") {
              totalQty = Math.round(((colQty * pack.gramsOrMl) / 1000) * 1000) / 1000;
              finalUnit = "L";
            } else {
              totalQty = colQty;
              finalUnit = "pcs";
            }
          } else if (pack) {
            totalQty = colQty;
            finalUnit = pack.unit;
          }

          runningSum += valuePaid;
          items.push(normalizeParsedItem(storeMod, descRaw, "", totalQty, finalUnit, valuePaid, undefined));
          return;
        }
      }

      // 2) Standard 1-price or MRP + price line (Zepto / Blinkit / pasted text)
      const priceEndMatch = line.match(/^(.+?)\s+(?:(?:₹|Rs\.?|INR)\s*)?(\d{1,5}(?:\.\d{1,2})?)\s*$/i);
      if (!priceEndMatch) return;

      let leftPart = priceEndMatch[1].trim();
      const pricePaid = parseFloat(priceEndMatch[2]);
      if (isNaN(pricePaid) || pricePaid <= 0 || pricePaid > 50000) return;

      // Strip leading serial index or HSN code
      leftPart = leftPart.replace(/^\d+[\.\)]\s*/, "").replace(/^\d{4,8}\s+/, "").trim();

      let multiQty = 1;
      const qtyColMatch = leftPart.match(/\s+(?:qty[:\s]*|x\s*)(\d+(?:\.\d+)?)\s*$/i);
      if (qtyColMatch) {
        multiQty = parseFloat(qtyColMatch[1]) || 1;
        leftPart = leftPart.slice(0, qtyColMatch.index).trim();
      }

      // Strip optional trailing strike/MRP number if two prices appear
      const mrpTrail = leftPart.match(/^(.+?)\s+(?:₹|Rs\.?)?\s*(\d{1,5}(?:\.\d{1,2})?)$/i);
      if (mrpTrail && /[a-zA-Z]{2,}/.test(mrpTrail[1])) {
        const candidateMrp = parseFloat(mrpTrail[2]);
        if (candidateMrp >= pricePaid) {
          leftPart = mrpTrail[1].trim();
        }
      }

      if (!/[a-zA-Z]{2,}/.test(leftPart)) return;

      const norm = storeMod && storeMod.normalizeGroceryItem ? storeMod.normalizeGroceryItem(leftPart, "") : { default_unit: "pcs" };
      const qu = parseQuantityAndUnit(leftPart, norm.default_unit || "pcs");
      const totalQty = Math.round(qu.quantity * multiQty * 1000) / 1000;

      runningSum += pricePaid;
      items.push(normalizeParsedItem(storeMod, leftPart, "", totalQty, qu.unit, pricePaid, undefined));
    });

    const totalAmount = detectedTotal > 0 ? detectedTotal : Math.round(runningSum * 100) / 100;
    const orderId = detectOrderId(text);
    const result = {
      store_name: storeName,
      order_id: orderId,
      bill_date: billDate,
      total_amount: totalAmount,
      currency: "INR",
      engine: "offline",
      items: items,
      raw_text: text
    };
    result.fingerprint = computeOrderFingerprint(result);
    return result;
  }

  function loadTesseract() {
    if (typeof window !== "undefined" && window.Tesseract) {
      return Promise.resolve(window.Tesseract);
    }
    if (tesseractPromise) return tesseractPromise;

    tesseractPromise = new Promise((resolve, reject) => {
      if (typeof document === "undefined") {
        reject(new Error("Tesseract requires a browser DOM."));
        return;
      }
      const script = document.createElement("script");
      script.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
      script.async = true;
      script.onload = () => {
        if (window.Tesseract) resolve(window.Tesseract);
        else reject(new Error("Tesseract library failed to initialize."));
      };
      script.onerror = () => {
        tesseractPromise = null;
        reject(new Error("Could not load offline OCR engine. Check internet connection once to cache OCR."));
      };
      document.head.appendChild(script);
    });
    return tesseractPromise;
  }

  function loadPdfJs() {
    if (typeof window !== "undefined" && window.pdfjsLib) {
      return Promise.resolve(window.pdfjsLib);
    }
    if (pdfJsPromise) return pdfJsPromise;

    pdfJsPromise = new Promise((resolve, reject) => {
      if (typeof document === "undefined") {
        reject(new Error("PDF reader requires a browser DOM."));
        return;
      }
      const script = document.createElement("script");
      script.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
      script.async = true;
      script.onload = () => {
        if (window.pdfjsLib) {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc =
            "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
          resolve(window.pdfjsLib);
        } else {
          reject(new Error("PDF.js failed to initialize."));
        }
      };
      script.onerror = () => {
        pdfJsPromise = null;
        reject(new Error("Could not load PDF reader. Check internet connection once to cache it."));
      };
      document.head.appendChild(script);
    });
    return pdfJsPromise;
  }

  function compressImageFileToJpegBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const scale = img.width > MAX_IMAGE_WIDTH ? MAX_IMAGE_WIDTH / img.width : 1;
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL("image/jpeg", 0.80);
          resolve({
            mime_type: "image/jpeg",
            base64: dataUrl.replace(/^data:image\/jpeg;base64,/, "")
          });
        };
        img.onerror = () => reject(new Error("Could not decode image file."));
        img.src = reader.result;
      };
      reader.onerror = () => reject(new Error("Could not read image file."));
      reader.readAsDataURL(file);
    });
  }

  async function renderPdfPagesToJpegBase64(file, onProgress, remainingSlots) {
    if (typeof onProgress === "function") onProgress("Preparing PDF pages for AI Vision...");
    const pdfjsLib = await loadPdfJs();
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    const count = Math.min(pdf.numPages, remainingSlots);
    const out = [];

    for (let pageNum = 1; pageNum <= count; pageNum++) {
      if (typeof onProgress === "function") onProgress(`Rendering page ${pageNum} of ${count}...`);
      const page = await pdf.getPage(pageNum);
      const baseVp = page.getViewport({ scale: 1 });
      const targetScale = Math.min(2.0, MAX_IMAGE_WIDTH / Math.max(1, baseVp.width));
      const vp = page.getViewport({ scale: targetScale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
      out.push({
        mime_type: "image/jpeg",
        base64: dataUrl.replace(/^data:image\/jpeg;base64,/, "")
      });
    }
    return out;
  }

  async function prepareBillPages(files, onProgress) {
    const pages = [];
    for (let i = 0; i < files.length && pages.length < MAX_PAGES; i++) {
      const f = files[i];
      if (!f) continue;
      const isPdf = f.type === "application/pdf" || (f.name && f.name.toLowerCase().endsWith(".pdf"));
      if (isPdf) {
        const rendered = await renderPdfPagesToJpegBase64(f, onProgress, MAX_PAGES - pages.length);
        rendered.forEach((p) => pages.push(p));
      } else {
        if (typeof onProgress === "function") onProgress(`Optimizing photo ${i + 1} of ${files.length}...`);
        pages.push(await compressImageFileToJpegBase64(f));
      }
    }
    return pages;
  }

  async function tryAiBillScan(files, onProgress) {
    const cfg = getConfigModule();
    const endpoint = cfg && cfg.ANALYTICS_WEBHOOK_URL ? String(cfg.ANALYTICS_WEBHOOK_URL).trim() : "";
    if (!endpoint) return { ok: false, ai_not_configured: true };
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return { ok: false, error: "You are offline — using on-device scan." };
    }

    const pages = await prepareBillPages(files, onProgress);
    if (pages.length === 0) return { ok: false, error: "No readable pages found." };

    if (typeof onProgress === "function") {
      onProgress(`AI Smart Scan reading ${pages.length} bill page(s)...`);
    }

    const storeMod = getStoreModule();
    const famData = storeMod && storeMod.load ? storeMod.load() : null;
    const anonId = famData && famData.family && famData.family.anon_id ? famData.family.anon_id : "anon";

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "ai_scan_bill",
        anon_family_id: anonId,
        pages: pages
      })
    });

    if (!res.ok) {
      return { ok: false, error: `AI endpoint HTTP ${res.status}` };
    }
    const data = await res.json();
    if (!data || !data.ok || !Array.isArray(data.items)) {
      return data || { ok: false, error: "AI returned empty response." };
    }

    const items = data.items.map((it) => {
      const rawName = String(it.canonical_name || it.name || "").trim();
      const rawText = String(it.raw_text || rawName).trim();
      const qty = Number(it.quantity) > 0 ? Number(it.quantity) : 1;
      const price = Number(it.price_paid) >= 0 ? Number(it.price_paid) : 0;
      const item = normalizeParsedItem(storeMod, rawName, it.brand || "", qty, it.unit || "pcs", price, it.is_grocery);
      if (it.category && String(it.category).trim()) item.category = String(it.category).trim();
      item.raw_text = rawText;
      return item;
    }).filter((x) => x.name);

    const draft = {
      store_name: String(data.store_name || "Local Store"),
      order_id: String(data.order_id || "").toUpperCase(),
      bill_date: String(data.bill_date || new Date().toISOString().slice(0, 10)),
      total_amount: Number(data.total_amount) || 0,
      currency: "INR",
      engine: "ai",
      model: data.model || "gemini",
      items: items
    };
    draft.fingerprint = computeOrderFingerprint(draft);
    return { ok: true, draft };
  }

  async function extractPdfText(file, onProgress) {
    if (typeof onProgress === "function") onProgress("Loading on-device PDF reader...");
    const pdfjsLib = await loadPdfJs();
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    const allLines = [];

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      if (typeof onProgress === "function") onProgress(`Reading PDF page ${pageNum} of ${pdf.numPages}...`);
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      const rows = [];

      (textContent.items || []).forEach((item) => {
        const str = String(item.str || "").trim();
        if (!str) return;
        const y = Math.round(item.transform ? item.transform[5] : 0);
        const x = item.transform ? item.transform[4] : 0;
        let row = rows.find((r) => Math.abs(r.y - y) <= 4);
        if (!row) {
          row = { y, cells: [] };
          rows.push(row);
        }
        row.cells.push({ x, str });
      });

      rows.sort((a, b) => b.y - a.y);
      rows.forEach((row) => {
        row.cells.sort((a, b) => a.x - b.x);
        const line = row.cells.map((c) => c.str).join(" ").replace(/\s+/g, " ").trim();
        if (line) allLines.push(line);
      });
    }

    return allLines.join("\n");
  }

  async function offlineScanFiles(files, onProgress) {
    const textChunks = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (!f) continue;
      const isPdf = f.type === "application/pdf" || (f.name && f.name.toLowerCase().endsWith(".pdf"));
      if (isPdf) {
        textChunks.push(await extractPdfText(f, onProgress));
      } else {
        const Tesseract = await loadTesseract();
        const result = await Tesseract.recognize(f, "eng", {
          logger: (m) => {
            if (typeof onProgress === "function" && m && m.status) {
              const pct = m.progress ? Math.round(m.progress * 100) : 0;
              const prefix = files.length > 1 ? `Photo ${i + 1}/${files.length}: ` : "";
              onProgress(`${prefix}${m.status}${pct ? ` (${pct}%)` : ""}`);
            }
          }
        });
        textChunks.push((result && result.data && result.data.text) || "");
      }
    }
    return parseReceiptText(textChunks.join("\n"));
  }

  async function scanBillFiles(fileInput, onProgress, options) {
    const files = Array.isArray(fileInput)
      ? fileInput.filter(Boolean)
      : (fileInput && typeof fileInput.length === "number" ? Array.from(fileInput).filter(Boolean) : [fileInput].filter(Boolean));
    if (files.length === 0) throw new Error("No bill file selected.");

    const opts = options || {};
    let fallbackReason = "";

    if (!opts.offlineOnly) {
      try {
        const aiOut = await tryAiBillScan(files, onProgress);
        if (aiOut && aiOut.ok && aiOut.draft) {
          return aiOut.draft;
        }
        if (aiOut && aiOut.ai_not_configured) {
          fallbackReason = "Offline smart parser used (AI key not yet enabled in Apps Script).";
        } else if (aiOut && aiOut.error) {
          fallbackReason = `${aiOut.error} — fell back to offline scan.`;
        }
      } catch (err) {
        fallbackReason = "AI scan unavailable right now — fell back to offline scan.";
      }
    }

    const draft = await offlineScanFiles(files, onProgress);
    if (fallbackReason) draft.fallback_reason = fallbackReason;
    return draft;
  }

  async function scanBillFile(file, onProgress, options) {
    return scanBillFiles([file], onProgress, options);
  }

  async function scanBillImage(file, onProgress, options) {
    return scanBillFiles([file], onProgress, options);
  }

  const BillOCR = {
    detectOrderId,
    computeOrderFingerprint,
    parseReceiptText,
    scanBillFiles,
    scanBillFile,
    scanBillImage
  };

  if (typeof window !== "undefined") window.BillOCR = BillOCR;
  if (typeof root !== "undefined") root.BillOCR = BillOCR;
  if (typeof module !== "undefined" && module.exports) module.exports = BillOCR;
})(typeof globalThis !== "undefined" ? globalThis : this);
