/**
 * SmartPantry v2 On-Device Free Receipt OCR (Tesseract.js + Indian Grocery Parser)
 *
 * Runs 100% locally inside the user's phone/browser at Rs 0 API cost.
 * Never uploads user receipt images or raw bills to developer servers.
 */
(function (root) {
  let tesseractPromise = null;
  let pdfJsPromise = null;

  const STORE_PATTERNS = [
    { name: "Blinkit", regex: /\bblinkit\b|\bgrofers\b/i },
    { name: "Zepto", regex: /\bzepto\b|\bkiranakart\b/i },
    { name: "Swiggy Instamart", regex: /\binstamart\b|\bswiggy\b|\bbundl\b/i },
    { name: "Amazon", regex: /\bamazon(?:\.in)?\b|\bamazon\s*fresh\b/i },
    { name: "Flipkart", regex: /\bflipkart\b|\bflipkart\s*grocery\b|\bsupermart\b/i },
    { name: "JioMart", regex: /\bjiomart\b|\bjio\s*mart\b|\breliance\s*retail\b/i },
    { name: "BigBasket", regex: /\bbigbasket\b|\bbig\s*basket\b|\bbbnow\b|\bsupermarket\s*grocery\b/i },
    { name: "DMart", regex: /\bd[\s\-]*mart\b|\bavenue\s*supermarts\b/i },
    { name: "Reliance Smart", regex: /\breliance\s*smart\b|\bsmart\s*bazaar\b/i },
    { name: "More", regex: /\bmore\s*(retail|megastore|supermarket)?\b/i }
  ];

  const NOISE_LINE_REGEX = /(sub\s*total|grand\s*total|total\s*amount|net\s*payable|amount\s*paid|bill\s*total|to\s*pay|delivery\s*(fee|charge)|handling\s*(fee|charge)|platform\s*fee|packing\s*charge|small\s*cart|surge|discount|coupon|saved|gst|cgst|sgst|tax|invoice|order\s*(id|no|number|date|#)|bill\s*(no|date|#)|sold\s*by|ship\s*to|delivered\s*to|gstin|fssai|thank\s*you|payment|upi|cash|card|round\s*off|tip)/i;
  const HEADER_ONLY_LINE_REGEX = /^(total|date|order|bill|tax|items?|qty|mrp|amount|price)\b[:\s]/i;
  const DATE_ONLY_LINE_REGEX = /^(?:date[:\s]*)?\d{1,4}[\-\/\s](?:\d{1,2}|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\-\/\s,]*\d{2,4}$/i;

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

  function detectOrderId(text) {
    const src = String(text || "");
    const amazonMatch = src.match(/\b(\d{3}-\d{7}-\d{7})\b/);
    if (amazonMatch) return amazonMatch[1].toUpperCase();

    const flipkartMatch = src.match(/\b(OD\d{12,22})\b/i);
    if (flipkartMatch) return flipkartMatch[1].toUpperCase();

    const labeledMatch = src.match(/(?:order\s*(?:id|no\.?|number|#)|invoice\s*(?:no\.?|#)|bill\s*(?:no\.?|#))[:\s#\-]*([A-Z0-9][A-Z0-9\-_\/]{4,28})/i);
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
        const qt = Math.round((Number(it.quantity) || 1) * 100);
        const pr = Math.round((Number(it.price_paid) || 0) * 100);
        return `${nm}:${qt}:${pr}`;
      })
      .sort()
      .join("|");
    const canonical = `${store}||${date}||${total}||${itemsSig}`;
    return `fp_${fnv1aHex(canonical, 0x811c9dc5)}${fnv1aHex(canonical, 0x9e3779b1)}`;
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
      if (HEADER_ONLY_LINE_REGEX.test(line)) return;
      if (DATE_ONLY_LINE_REGEX.test(line)) return;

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
        unit_price: unitPrice,
        selected: true
      });
    });

    const totalAmount = detectedTotal > 0 ? detectedTotal : Math.round(runningSum * 100) / 100;
    const orderId = detectOrderId(text);
    const result = {
      store_name: storeName,
      order_id: orderId,
      bill_date: billDate,
      total_amount: totalAmount,
      currency: "INR",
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

  async function scanBillFile(file, onProgress) {
    if (!file) throw new Error("No file selected.");
    const isPdf = file.type === "application/pdf" || (file.name && file.name.toLowerCase().endsWith(".pdf"));
    if (isPdf) {
      const rawText = await extractPdfText(file, onProgress);
      return parseReceiptText(rawText);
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

  async function scanBillImage(file, onProgress) {
    return scanBillFile(file, onProgress);
  }

  const BillOCR = {
    detectOrderId,
    computeOrderFingerprint,
    parseReceiptText,
    scanBillFile,
    scanBillImage
  };

  if (typeof window !== "undefined") window.BillOCR = BillOCR;
  if (typeof root !== "undefined") root.BillOCR = BillOCR;
  if (typeof module !== "undefined" && module.exports) module.exports = BillOCR;
})(typeof globalThis !== "undefined" ? globalThis : this);
