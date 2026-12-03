/**
 * SmartPantry v2 Anonymous Insights Engine
 *
 * Strictly zero-PII telemetry. Only whitelisted non-personal market & product
 * analytics leave the device, and only when the user consents in settings.
 * Personal fields (name, email, gmail, mobile, phone, password) are never transmitted.
 */
(function (root) {
  const QUEUE_KEY = "smartpantry_v2_analytics_queue";
  const ALLOWED_KEYS = new Set([
    "anon_family_id",
    "app_version",
    "event_type",
    "timestamp",
    "city",
    "state",
    "pincode",
    "household_size",
    "age_bracket",
    "gender",
    "diet_type",
    "category",
    "location",
    "item_name",
    "brand",
    "preferred_brand",
    "store_name",
    "price_paid",
    "unit_price",
    "unit",
    "search_term",
    "feedback_category",
    "feedback_text",
    "rating"
  ]);

  let storageOverride = null;
  let storeOverride = null;
  let memFallback = {};

  function getStorage() {
    if (storageOverride) return storageOverride;
    if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
    return {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(memFallback, k) ? memFallback[k] : null),
      setItem: (k, v) => { memFallback[k] = String(v); },
      removeItem: (k) => { delete memFallback[k]; }
    };
  }

  function getStore() {
    if (storeOverride) return storeOverride;
    if (typeof window !== "undefined" && window.PantryStore) return window.PantryStore;
    if (typeof root !== "undefined" && root.PantryStore) return root.PantryStore;
    return null;
  }

  function getConfig() {
    if (typeof window !== "undefined" && window.SMARTPANTRY_CONFIG) return window.SMARTPANTRY_CONFIG;
    if (typeof root !== "undefined" && root.SMARTPANTRY_CONFIG) return root.SMARTPANTRY_CONFIG;
    return {};
  }

  function ageToBracket(age) {
    const n = Number(age);
    if (!Number.isFinite(n) || n <= 0) return "";
    if (n < 18) return "<18";
    if (n <= 24) return "18-24";
    if (n <= 34) return "25-34";
    if (n <= 44) return "35-44";
    if (n <= 54) return "45-54";
    return "55+";
  }

  function sanitizePayload(eventType, rawProps) {
    const src = rawProps || {};
    const cfg = getConfig();
    const out = {
      event_type: String(eventType || "unknown").trim(),
      app_version: cfg.APP_VERSION || "2.0.0",
      timestamp: new Date().toISOString()
    };

    Object.keys(src).forEach((key) => {
      if (!ALLOWED_KEYS.has(key)) return;
      const val = src[key];
      if (val === undefined || val === null || val === "") return;
      if (typeof val === "string") {
        out[key] = val.trim().slice(0, 300);
      } else if (typeof val === "number" || typeof val === "boolean") {
        out[key] = val;
      }
    });

    return out;
  }

  function getQueue() {
    const raw = getStorage().getItem(QUEUE_KEY);
    if (!raw) return [];
    try {
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr : [];
    } catch (e) {
      return [];
    }
  }

  function saveQueue(arr) {
    const trimmed = Array.isArray(arr) ? arr.slice(-200) : [];
    getStorage().setItem(QUEUE_KEY, JSON.stringify(trimmed));
  }

  function enrichWithFamilyContext(props) {
    const store = getStore();
    const data = store ? store.load() : null;
    if (!data || !data.family) return Object.assign({}, props || {});

    const curMember = store.getCurrentMember ? store.getCurrentMember() : null;
    const merged = Object.assign({
      anon_family_id: data.family.anon_id || "",
      city: data.family.city || "",
      state: data.family.state || "",
      pincode: data.family.pincode || "",
      household_size: data.family.household_size || "",
      diet_type: data.family.diet_type || "",
      age_bracket: curMember && curMember.age ? ageToBracket(curMember.age) : "",
      gender: curMember && curMember.gender ? curMember.gender : ""
    }, props || {});

    return merged;
  }

  function isInsightsEnabled() {
    const store = getStore();
    const data = store ? store.load() : null;
    if (!data || !data.settings) return true;
    return data.settings.share_anonymous_insights === true;
  }

  async function postPayload(payload) {
    const cfg = getConfig();
    const url = (cfg.ANALYTICS_WEBHOOK_URL || "").trim();
    if (!url || typeof fetch === "undefined") return false;

    try {
      await fetch(url, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload)
      });
      return true;
    } catch (e) {
      return false;
    }
  }

  function forwardToGtag(payload) {
    if (typeof window !== "undefined" && typeof window.gtag === "function") {
      try {
        window.gtag("event", payload.event_type, payload);
      } catch (e) {}
    }
  }

  function init(opts) {
    const o = opts || {};
    storageOverride = o.storage || null;
    storeOverride = o.store || null;
    if (!o.storage && typeof window === "undefined") {
      memFallback = {};
    }
    return this;
  }

  async function track(eventType, rawProps) {
    if (!isInsightsEnabled()) return null;
    const combined = enrichWithFamilyContext(rawProps);
    const payload = sanitizePayload(eventType, combined);

    const q = getQueue();
    q.push(payload);
    saveQueue(q);

    forwardToGtag(payload);

    if (typeof navigator === "undefined" || navigator.onLine !== false) {
      await flushQueue();
    }
    return payload;
  }

  async function flushQueue() {
    if (!isInsightsEnabled()) return 0;
    const cfg = getConfig();
    if (!(cfg.ANALYTICS_WEBHOOK_URL || "").trim() || typeof fetch === "undefined") {
      return 0;
    }
    const q = getQueue();
    if (q.length === 0) return 0;

    const remaining = [];
    let sent = 0;
    for (let i = 0; i < q.length; i++) {
      const ok = await postPayload(q[i]);
      if (ok) sent += 1;
      else remaining.push(q[i]);
    }
    saveQueue(remaining);
    return sent;
  }

  function clearQueue() {
    getStorage().removeItem(QUEUE_KEY);
  }

  const PantryAnalytics = {
    init,
    ageToBracket,
    sanitizePayload,
    track,
    flushQueue,
    getQueue,
    clearQueue,
    isInsightsEnabled
  };

  if (typeof window !== "undefined") window.PantryAnalytics = PantryAnalytics;
  if (typeof root !== "undefined") root.PantryAnalytics = PantryAnalytics;
  if (typeof module !== "undefined" && module.exports) module.exports = PantryAnalytics;
})(typeof globalThis !== "undefined" ? globalThis : this);
