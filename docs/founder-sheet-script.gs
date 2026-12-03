/**
 * SmartPantry v2 — Free Founder Anonymous Insights Collector (Google Apps Script)
 *
 * How to set up (takes 3 minutes, costs Rs 0):
 * 1. Open Google Sheets (sheets.google.com) -> Create a new blank spreadsheet named "SmartPantry Insights".
 * 2. Click Extensions -> Apps Script.
 * 3. Delete any starter code, paste this entire file, and press Ctrl+S to save.
 * 4. Click Deploy -> New deployment -> Select type: Web app.
 * 5. Set "Execute as": Me, and "Who has access": Anyone -> Click Deploy.
 * 6. Authorize permissions when prompted, copy the Web app URL, and paste it into:
 *    docs/config.js -> ANALYTICS_WEBHOOK_URL
 */

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : "{}";
    var data = JSON.parse(raw);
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

    return ContentService
      .createTextOutput(JSON.stringify({ ok: true }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

function doGet() {
  return ContentService
    .createTextOutput(JSON.stringify({ status: "SmartPantry Anonymous Insights Endpoint Ready" }))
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
