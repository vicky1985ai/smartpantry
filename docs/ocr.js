/**
 * SmartPantry v2 On-Device Free Receipt OCR (Tesseract.js + Indian Grocery Parser)
 *
 * Runs 100% locally inside the user's phone/browser at Rs 0 API cost.
 * Never uploads user receipt images or raw bills to developer servers.
 */
(function (root) {
  let tesseractPromise = null;

  const STORE_PATTERNS = [
    { name: "Blinkit", regex: /\bblinkit\b|\bgrofers\b/i },
    { name: "Zepto", regex: /\bzepto\b|\bkiranakart\b/i },
    { name: "Swiggy Instamart", regex: /\binstamart\b|\bswiggy\b|\bbundl\b/i },
    { name: "JioMart", regex: /\bjiomart\b|\bjio\s*mart\b|\breliance\s*retail\b/i },
    { name: "BigBasket", regex: /\bbigbasket\b|\bbig\s*basket\b|\bbbnow\b|\bsupermarket\s*grocery\b/i },
    { name: "DMart", regex: /\bd[\s\-]*mart\b|\bavenue\s*supermarts\b/i },
    { name: "Reliance Smart", regex: /\breliance\s*smart\b|\bsmart\s*bazaar\b/i },
    { name: "More", regex: /\bmore\s*(retail|megastore|supermarket)?\b/i }
  ];

  const NOISE_LINE_REGEX = /(sub\s*total|grand\s*total|total\s*amount|net\s*payable|amount\s*paid|bill\s*total|delivery\s*(fee|charge)|handling\s*(fee|charge)|small\s*cart|surge|discount|saved|gst|cgst|sgst|tax|invoice|order\s*id|gstin|fssai|thank\s*you|payment|upi|cash|card|round\s*off|tip)/i;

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

  function detectStoreName(text) {
    for (const s of STORE_PATTERNS) {
      if (s.regex.test(text)) return s.name;
    }
    return "Local Store";
  }

  function detectBillDate(text) {
    // ISO YYYY-MM-DD
    const iso = text.match(/\b(20\d{2})[\-\/](\d{1,2})[\-\/](\d{1,2})\b/);
    if (iso) {
      return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
    }
    // DD/MM/YYYY or DD-MM-YYYY
    const dmy = text.match(/\b(\d{1,2})[\-\/](\d{1,2})[\-\/](20\d{2})\b/);
    if (dmy) {
      return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
    }
    // DD Mon YYYY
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
      if (/\b(grand\s*total|net\s*payable|total\s*payable|amount\s*paid|bill\s*total|to\s*pay|total)\b/i.test(line)) {
        const numMatch = line.match(/(?:₹|Rs\.?|INR)?\s*(\d[\d,]*\.?\d*)\s*$/i);
        if (numMatch) {
          const val = parseFloat(numMatch[1].replace(/,/g, ""));
          if (!isNaN(val) && val > 0) return val;
        }
      }
    }
    return 0;
  }

  function parseQuantityAndUnit(lineText, defaultUnit) {
    // Check pack weight/volume like 500g, 1.5 kg, 2 L, 750 ml, 6 pcs, 1 pack
    const packMatch = lineText.match(/(\d+(?:\.\d+)?)\s*(kg|kgs|gm|gms|g|ltr|litre|litres|l|ml|pcs|pc|pack|packs|bottle|box|roll|strip|bundle)\b/i);
    if (!packMatch) {
      return { quantity: 1, unit: defaultUnit || "pcs" };
    }
    let qty = parseFloat(packMatch[1]);
    let rawUnit = packMatch[2].toLowerCase();

    if (rawUnit === "kgs") rawUnit = "kg";
    else if (rawUnit === "gm" || rawUnit === "gms" || rawUnit === "g") {
      if (qty >= 250) {
        qty = Math.round((qty / 1000) * 1000) / 1000;
        rawUnit = "kg";
      } else {
        rawUnit = "g";
      }
    } else if (rawUnit === "ltr" || rawUnit === "litre" || rawUnit === "litres" || rawUnit === "l") {
      rawUnit = "L";
    } else if (rawUnit === "ml") {
      if (qty >= 250) {
        qty = Math.round((qty / 1000) * 1000) / 1000;
        rawUnit = "L";
      }
    } else if (rawUnit === "pc" || rawUnit === "pcs") {
      rawUnit = "pcs";
    } else if (rawUnit === "packs" || rawUnit === "pack") {
      rawUnit = "pack";
    }

    return { quantity: qty > 0 ? qty : 1, unit: rawUnit };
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

      // Expect item line ending with price like "₹175", "Rs 145.00", "175.00" (and optional MRP before it)
      const priceEndMatch = line.match(/^(.+?)\s+(?:(?:₹|Rs\.?|INR)\s*)?(\d{1,5}(?:\.\d{1,2})?)\s*$/i);
      if (!priceEndMatch) return;

      let leftPart = priceEndMatch[1].trim();
      const pricePaid = parseFloat(priceEndMatch[2]);
      if (isNaN(pricePaid) || pricePaid <= 0 || pricePaid > 50000) return;

      // Strip leading item index e.g. "1." or "2)"
      leftPart = leftPart.replace(/^\d+[\.\)]\s*/, "").trim();

      // Strip optional trailing "x 1" or "Qty 2" or trailing MRP token like "₹190 ₹175"
      let multiQty = 1;
      const qtyColMatch = leftPart.match(/\s+(?:qty[:\s]*|x\s*)(\d+)\s*$/i);
      if (qtyColMatch) {
        multiQty = parseInt(qtyColMatch[1], 10) || 1;
        leftPart = leftPart.slice(0, qtyColMatch.index).trim();
      }

      // Strip optional trailing strike/MRP number if two prices appear on the same line
      let mrp = pricePaid;
      const mrpTrail = leftPart.match(/^(.+?)\s+(?:₹|Rs\.?)?\s*(\d{1,5}(?:\.\d{1,2})?)$/i);
      if (mrpTrail && /[a-zA-Z]{2,}/.test(mrpTrail[1])) {
        const candidateMrp = parseFloat(mrpTrail[2]);
        if (candidateMrp >= pricePaid) {
          mrp = candidateMrp;
          leftPart = mrpTrail[1].trim();
        }
      }

      if (!/[a-zA-Z]{2,}/.test(leftPart)) return;

      const enriched = storeMod ? storeMod.autoEnrichOffline(leftPart) : { brand: "", category: "Other", default_unit: "pcs" };
      const qu = parseQuantityAndUnit(leftPart, enriched.default_unit || "pcs");
      const totalQty = Math.round(qu.quantity * multiQty * 1000) / 1000;
      const unitPrice = totalQty > 0 ? Math.round((pricePaid / totalQty) * 100) / 100 : pricePaid;

      // Clean display name by removing excess whitespace
      const cleanName = leftPart.replace(/\s+/g, " ").trim();
      runningSum += pricePaid;

      items.push({
        name: cleanName,
        brand: enriched.brand || "",
        category: enriched.category || "Other",
        quantity: totalQty,
        unit: qu.unit,
        price_paid: pricePaid,
        mrp: mrp,
        unit_price: unitPrice
      });
    });

    const totalAmount = detectedTotal > 0 ? detectedTotal : Math.round(runningSum * 100) / 100;

    return {
      store_name: storeName,
      bill_date: billDate,
      total_amount: totalAmount,
      currency: "INR",
      items: items,
      raw_text: text
    };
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

  async function scanBillImage(file, onProgress) {
    if (!file) throw new Error("No file selected.");
    if (file.type === "application/pdf" || (file.name && file.name.toLowerCase().endsWith(".pdf"))) {
      throw new Error("On-device free OCR currently scans bill images/screenshots (JPG/PNG). Please take a screenshot or photo of the PDF bill.");
    }
    const Tesseract = await loadTesseract();
    const result = await Tesseract.recognize(file, "eng", {
      logger: (m) => {
        if (typeof onProgress === "function" && m && m.status) {
          const pct = m.progress ? Math.round(m.progress * 100) : 0;
          onProgress(`${m.status}${pct ? ` (${pct}%)` : ""}`);
        }
      }
    });
    const rawText = (result && result.data && result.data.text) || "";
    return parseReceiptText(rawText);
  }

  const BillOCR = {
    parseReceiptText,
    scanBillImage
  };

  if (typeof window !== "undefined") window.BillOCR = BillOCR;
  if (typeof root !== "undefined") root.BillOCR = BillOCR;
  if (typeof module !== "undefined" && module.exports) module.exports = BillOCR;
})(typeof globalThis !== "undefined" ? globalThis : this);
