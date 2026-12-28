/**
 * SmartPantry v2 UI Controller
 *
 * Connects the responsive mobile-first UI in index.html to:
 * - PantryStore (local-first storage & merge)
 * - DriveSync (BYO Google Drive family sync)
 * - BillOCR (free offline receipt OCR)
 * - PantryAnalytics (zero-PII anonymous founder insights)
 */
(function () {
  let currentCategory = "All";
  let currentStatus = "All";
  let parsedBillDraft = null;
  let searchMissTimer = null;
  let autoSyncTimer = null;
  let lastLoggedSearchMiss = "";
  let pendingGoogleUser = null;
  let pendingOrderDraft = null;
  const expandedGroups = new Set();
  const showFinishedGroups = new Set();
  const APP_PUBLIC_URL = "https://vicky1985ai.github.io/smartpantry/";
  const SHARED_INBOX_CACHE = "smartpantry-shared-inbox";

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function escapeAttr(str) {
    return String(str == null ? "" : str).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  }

  function refreshIcons() {
    if (typeof lucide !== "undefined" && lucide.createIcons) {
      lucide.createIcons();
    }
  }

  function updateSyncBadgeUI(state, message) {
    const btn = document.getElementById("sync-status-btn");
    const txt = document.getElementById("sync-status-text");
    if (!btn || !txt) return;

    if (state === "connected") {
      btn.className = "px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center space-x-1 transition";
      txt.textContent = "Drive Synced";
    } else if (state === "syncing") {
      btn.className = "px-2.5 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-xs font-bold text-amber-800 flex items-center space-x-1 transition";
      txt.textContent = "Syncing...";
    } else if (state === "error" || state === "offline") {
      btn.className = "px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs font-bold text-rose-800 flex items-center space-x-1 transition";
      txt.textContent = state === "offline" ? "Offline" : "Sync Retry";
    } else {
      btn.className = "px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-xs font-bold text-slate-700 flex items-center space-x-1 transition";
      txt.textContent = "Local Mode";
    }
    btn.title = message || txt.textContent;
  }

  function scheduleBackgroundSync() {
    clearTimeout(autoSyncTimer);
    autoSyncTimer = setTimeout(() => {
      if (typeof DriveSync !== "undefined" && DriveSync.isConfigured() && DriveSync.isSignedIn()) {
        DriveSync.syncNow({ silent: true }).then((res) => {
          if (res && res.ok) renderAll();
        });
      }
    }, 1500);
  }

  document.addEventListener("DOMContentLoaded", () => {
    refreshIcons();

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }

    if (typeof DriveSync !== "undefined") {
      DriveSync.onStatusChange((ev) => updateSyncBadgeUI(ev.state, ev.message));
      if (!DriveSync.isConfigured()) {
        updateSyncBadgeUI("local", "Local Mode (Add GOOGLE_CLIENT_ID in config.js for Google Drive Sync)");
      }
    }

    const existing = PantryStore.load();
    if (!existing || !existing.family) {
      showOnboarding();
    } else {
      hideOnboarding();
      renderAll();
      if (typeof PantryAnalytics !== "undefined") {
        PantryAnalytics.flushQueue();
      }
      checkIncomingSharedOrder();
    }

    window.addEventListener("online", () => {
      if (typeof PantryAnalytics !== "undefined") PantryAnalytics.flushQueue();
      scheduleBackgroundSync();
    });
  });

  function showOnboarding() {
    const el = document.getElementById("screen-onboarding");
    if (el) el.classList.remove("hidden");
    const note = document.getElementById("onboard-google-note");
    if (note && typeof DriveSync !== "undefined" && DriveSync.isConfigured()) {
      note.innerHTML = "Google Drive Sync is <b>enabled</b>! Tap <b>Sign in with Google</b> to connect your Gmail, or join an existing family via <b>Join Shared Family</b>.";
    }
    refreshIcons();
  }

  function hideOnboarding() {
    const el = document.getElementById("screen-onboarding");
    if (el) el.classList.add("hidden");
  }

  window.handleOnboardingGoogleSignIn = async function () {
    if (!DriveSync.isConfigured()) {
      alert("Google Drive Sign-In requires your free GOOGLE_CLIENT_ID in docs/config.js (see MAINTAINER_GUIDE.md). For now, fill the form below to start immediately in Offline/Local Mode!");
      return;
    }
    try {
      const user = await DriveSync.signInWithGoogle();
      pendingGoogleUser = user;
      const nameInput = document.getElementById("reg-name");
      const emailInput = document.getElementById("reg-email");
      if (nameInput && !nameInput.value && user.name) nameInput.value = user.name;
      if (emailInput && user.email) emailInput.value = user.email;

      // Check if this Google user already has a SmartPantry_Family.json in Drive
      const existingFile = await DriveSync.findOrCreateFamilyFile();
      if (existingFile && existingFile.remoteData && existingFile.remoteData.family) {
        PantryStore.joinSharedFamily(existingFile.remoteData, user);
        hideOnboarding();
        renderAll();
        alert(`Welcome back! Loaded '${existingFile.remoteData.family.name}' from your Google Drive.`);
      } else {
        alert(`Connected as ${user.email}! Please complete the short Family profile below to finish.`);
      }
    } catch (err) {
      alert("Google Sign-In note: " + err.message);
    }
  };

  window.handleOnboardingJoinFamily = async function () {
    if (!DriveSync.isConfigured()) {
      alert("Joining a family across phones requires GOOGLE_CLIENT_ID and GOOGLE_API_KEY in docs/config.js (see MAINTAINER_GUIDE.md).");
      return;
    }
    try {
      if (!DriveSync.isSignedIn()) {
        await DriveSync.signInWithGoogle();
      }
      await DriveSync.openSharedFilePicker();
      hideOnboarding();
      renderAll();
      alert("Joined shared family pantry via Google Drive!");
    } catch (err) {
      if (!String(err.message).includes("cancelled")) {
        alert("Could not join shared family: " + err.message);
      }
    }
  };

  window.submitFamilyRegistration = async function (event) {
    event.preventDefault();
    const familyName = document.getElementById("reg-family-name").value.trim();
    const name = document.getElementById("reg-name").value.trim();
    const mobile = document.getElementById("reg-mobile").value.trim();
    const gender = document.getElementById("reg-gender").value;
    const age = document.getElementById("reg-age").value;
    const email = document.getElementById("reg-email").value.trim();
    const city = document.getElementById("reg-city").value.trim();
    const state = document.getElementById("reg-state").value.trim();
    const pincode = document.getElementById("reg-pincode").value.trim();
    const householdSize = document.getElementById("reg-household-size").value;
    const dietType = document.getElementById("reg-diet").value;
    const consentTerms = document.getElementById("reg-consent-terms").checked;
    const consentInsights = document.getElementById("reg-consent-insights").checked;

    if (!consentTerms) {
      alert("Please accept the Terms & Privacy Policy to continue.");
      return;
    }

    const { data } = PantryStore.createFamilyAccount({
      family_name: familyName,
      name: name,
      mobile: mobile,
      gender: gender,
      age: age,
      email: email || (pendingGoogleUser ? pendingGoogleUser.email : ""),
      city: city,
      state: state,
      pincode: pincode,
      household_size: householdSize,
      diet_type: dietType,
      share_anonymous_insights: consentInsights,
      login_mode: pendingGoogleUser ? "google" : "local"
    });

    if (consentInsights && typeof PantryAnalytics !== "undefined") {
      PantryAnalytics.track("family_registered", {
        city: data.family.city,
        state: data.family.state,
        pincode: data.family.pincode,
        household_size: data.family.household_size,
        diet_type: data.family.diet_type
      });
    }

    hideOnboarding();
    renderAll();

    if (DriveSync.isConfigured() && DriveSync.isSignedIn()) {
      await DriveSync.findOrCreateFamilyFile();
    }
  };

  function renderAll() {
    const data = PantryStore.load();
    if (!data || !data.family) return;

    const member = PantryStore.getCurrentMember();
    document.getElementById("header-family-name").textContent = data.family.name || "Family Pantry";
    document.getElementById("header-member-name").textContent = member ? member.name : "Member";
    const adminBadge = document.getElementById("header-admin-badge");
    if (adminBadge) adminBadge.classList.toggle("hidden", !PantryStore.isAdmin());

    renderCategoryChips();
    populateDropdowns();
    filterInventory();
    updateStatusCounts();
    renderShoppingList();
    renderEmptyAndLowPicker();
    renderPriceRadar();
    renderFamilySection();
    renderActivityLog();
    updateDailyOrderBanner();
    refreshIcons();
  }

  window.switchTab = function (tabId) {
    document.querySelectorAll(".tab-view").forEach((el) => el.classList.add("hidden"));
    const target = document.getElementById(`view-${tabId}`);
    if (target) target.classList.remove("hidden");

    ["pantry", "shopping", "scanner", "radar", "family"].forEach((t) => {
      const btnD = document.getElementById(`nav-d-${t}`);
      const btnM = document.getElementById(`nav-m-${t}`);
      if (btnD) {
        btnD.className = t === tabId
          ? "flex-1 py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center space-x-2 bg-white text-brand-700 shadow-sm"
          : "flex-1 py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center space-x-2 text-slate-600 hover:text-slate-900";
      }
      if (btnM) {
        if (t === tabId) {
          btnM.classList.replace("text-slate-400", "text-brand-600");
          btnM.classList.add("font-bold");
        } else {
          btnM.classList.replace("text-brand-600", "text-slate-400");
          btnM.classList.remove("font-bold");
        }
      }
    });

    if (tabId === "pantry") {
      filterInventory();
      updateStatusCounts();
    } else if (tabId === "shopping") {
      renderShoppingList();
      renderEmptyAndLowPicker();
    } else if (tabId === "radar") {
      renderPriceRadar();
    } else if (tabId === "family") {
      renderFamilySection();
      renderActivityLog();
    }
    refreshIcons();
  };

  window.triggerSyncNow = async function () {
    const res = await DriveSync.syncNow({ silent: false });
    if (res && res.ok) {
      renderAll();
    } else if (res && res.status === "auth_required") {
      await handleConnectDriveClick();
    } else if (res && res.status === "unconfigured") {
      alert("Currently running in Local Mode (100% functional on this device). Add your free GOOGLE_CLIENT_ID in docs/config.js anytime to enable multi-phone Google Drive Sync!");
    }
  };

  // ----------------- CATEGORIES & LOCATIONS -----------------
  function renderCategoryChips() {
    const data = PantryStore.load();
    const container = document.getElementById("category-chips-container");
    if (!container || !data) return;

    let html = `
      <button onclick="setCategoryFilter('All')" class="px-3.5 py-1.5 rounded-full transition ${currentCategory === "All" ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-700 hover:bg-slate-100 border-slate-200"} border whitespace-nowrap">
        All Items
      </button>
    `;

    (data.categories || []).forEach((c) => {
      const active = currentCategory === c.name;
      html += `
        <button onclick="setCategoryFilter('${escapeAttr(c.name)}')" class="px-3.5 py-1.5 rounded-full transition ${active ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-700 hover:bg-slate-100 border-slate-200"} border whitespace-nowrap">
          <span>${escapeHtml(c.icon)}</span> <span>${escapeHtml(c.name)}</span>
        </button>
      `;
    });

    html += `
      <button onclick="openAddCategoryModal()" class="px-3.5 py-1.5 rounded-full transition bg-brand-50 text-brand-700 hover:bg-brand-100 border border-brand-200 font-bold whitespace-nowrap flex items-center space-x-1">
        <i data-lucide="plus" class="w-3.5 h-3.5"></i><span>New Category</span>
      </button>
    `;
    container.innerHTML = html;
    refreshIcons();
  }

  function populateDropdowns() {
    const data = PantryStore.load();
    if (!data) return;
    const catHtml = (data.categories || []).map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>`).join("");
    const locHtml = (data.locations || []).map((l) => `<option value="${escapeHtml(l.name)}">${escapeHtml(l.icon)} ${escapeHtml(l.name)}</option>`).join("");

    ["add-category", "edit-category"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = catHtml;
    });
    ["add-location", "edit-location"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = locHtml;
    });
  }

  window.setCategoryFilter = function (cat) {
    currentCategory = cat;
    renderCategoryChips();
    filterInventory();
  };

  window.setStatusFilter = function (status) {
    currentStatus = status;
    const map = { all: "All", low: "low", out: "out_of_stock", in: "in_stock" };
    Object.keys(map).forEach((suffix) => {
      const tab = document.getElementById(`status-tab-${suffix}`);
      if (!tab) return;
      tab.className = map[suffix] === status
        ? "text-brand-600 border-b-2 border-brand-600 pb-2 font-extrabold"
        : "hover:text-slate-900 pb-2";
    });
    filterInventory();
  };

  // ----------------- SEARCH & INVENTORY GRID -----------------
  window.onSearchInput = function () {
    filterInventory();
    const raw = (document.getElementById("pantry-search").value || "").trim();
    clearTimeout(searchMissTimer);
    if (raw.length >= 3) {
      searchMissTimer = setTimeout(() => {
        const grid = document.getElementById("inventory-grid");
        if (grid && grid.children.length === 0 && raw.toLowerCase() !== lastLoggedSearchMiss) {
          lastLoggedSearchMiss = raw.toLowerCase();
          PantryAnalytics.track("search_miss", { search_term: raw });
        }
      }, 1200);
    }
  };

  window.clearPantrySearch = function () {
    const searchEl = document.getElementById("pantry-search");
    if (searchEl) {
      searchEl.value = "";
      searchEl.focus();
    }
    filterInventory();
  };

  window.toggleGroupExpand = function (groupKey) {
    if (expandedGroups.has(groupKey)) expandedGroups.delete(groupKey);
    else expandedGroups.add(groupKey);
    filterInventory();
  };

  window.toggleFinishedLots = function (groupKey) {
    if (showFinishedGroups.has(groupKey)) showFinishedGroups.delete(groupKey);
    else showFinishedGroups.add(groupKey);
    filterInventory();
  };

  function filterInventory() {
    const groups = PantryStore.getClubbedPantryGroups ? PantryStore.getClubbedPantryGroups() : [];
    const searchEl = document.getElementById("pantry-search");
    const clearBtn = document.getElementById("btn-clear-pantry-search");
    const rawVal = searchEl ? searchEl.value : "";
    if (clearBtn) clearBtn.classList.toggle("hidden", rawVal.length === 0);

    const q = rawVal.trim().toLowerCase();
    const list = groups.filter((g) => {
      if (currentCategory !== "All" && g.category !== currentCategory && !g.lots.some((l) => l.category === currentCategory)) {
        return false;
      }
      if (currentStatus !== "All" && g.group_status !== currentStatus) return false;
      if (!q) return true;
      if (g.group_name.toLowerCase().includes(q)) return true;
      if (g.category && g.category.toLowerCase().includes(q)) return true;
      if (g.storage_location && g.storage_location.toLowerCase().includes(q)) return true;
      if (g.preferred_brand && g.preferred_brand.toLowerCase().includes(q)) return true;
      return g.lots.some((l) =>
        (l.name && l.name.toLowerCase().includes(q)) ||
        (l.brand && l.brand.toLowerCase().includes(q)) ||
        (l.preferred_brand && l.preferred_brand.toLowerCase().includes(q)) ||
        (l.storage_location && l.storage_location.toLowerCase().includes(q))
      );
    });

    renderInventoryGrid(list, q);
  }

  function renderBrandLotRow(lot, serialNo) {
    const safeId = escapeAttr(lot.id);
    const isFinished = (Number(lot.quantity) || 0) <= 0;
    const isStarred = Boolean(lot.preferred_brand && lot.preferred_brand.trim());
    const rateText = lot.rate_per_std_unit > 0
      ? `₹${escapeHtml(lot.rate_per_std_unit)}/${escapeHtml(lot.std_unit)}`
      : `<span class="text-slate-300">—</span>`;
    const stepAmt = lot.unit === "g" || lot.unit === "ml" ? 100 : 1;

    return `
      <tr class="border-t border-slate-100 ${isFinished ? "bg-slate-50/70 opacity-70" : "bg-white"}">
        <td class="py-1.5 px-1.5 text-slate-400 font-bold text-center align-top">${serialNo}</td>
        <td class="py-1.5 px-1.5 align-top">
          <div class="font-semibold text-slate-800 leading-tight">${escapeHtml(lot.name)}</div>
          ${lot.brand ? `<div class="text-[10px] text-slate-500 font-medium">${escapeHtml(lot.brand)}${isStarred ? " ⭐" : ""}</div>` : (isStarred ? `<div class="text-[10px] text-amber-700 font-semibold">⭐ ${escapeHtml(lot.preferred_brand)}</div>` : "")}
        </td>
        <td class="py-1.5 px-1.5 font-extrabold text-slate-900 whitespace-nowrap align-top">${escapeHtml(lot.quantity)} ${escapeHtml(lot.unit)}</td>
        <td class="py-1.5 px-1.5 text-slate-700 font-semibold whitespace-nowrap align-top">${rateText}</td>
        <td class="py-1.5 px-1.5 text-right whitespace-nowrap align-top">
          <div class="inline-flex items-center gap-0.5">
            <button type="button" onclick="consumeItem('${safeId}', 'decrement', ${stepAmt})" title="Decrease -${stepAmt} ${escapeAttr(lot.unit)}" class="px-1.5 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded font-extrabold text-[10px]">-</button>
            <button type="button" onclick="consumeItem('${safeId}', 'increment', ${stepAmt})" title="Increase +${stepAmt} ${escapeAttr(lot.unit)}" class="px-1.5 py-0.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded font-extrabold text-[10px]">+</button>
            <button type="button" onclick="openStarModal('${safeId}')" title="Star Preferred Brand" class="p-0.5 ${isStarred ? "text-amber-500" : "text-slate-300 hover:text-amber-500"} text-[11px]">★</button>
            <button type="button" onclick="openEditModal('${safeId}')" title="Edit Brand / Qty / Group" class="p-0.5 text-slate-400 hover:text-brand-600"><i data-lucide="edit-3" class="w-3 h-3"></i></button>
            <button type="button" onclick="deleteInventoryItem('${safeId}')" title="Delete" class="p-0.5 text-slate-400 hover:text-rose-600"><i data-lucide="trash-2" class="w-3 h-3"></i></button>
          </div>
        </td>
      </tr>
    `;
  }

  function renderInventoryGrid(groups, activeSearch) {
    const container = document.getElementById("inventory-grid");
    const emptyMsg = document.getElementById("inventory-empty");
    if (!container) return;

    if (!groups || groups.length === 0) {
      container.innerHTML = "";
      if (emptyMsg) emptyMsg.classList.remove("hidden");
      return;
    }
    if (emptyMsg) emptyMsg.classList.add("hidden");

    const data = PantryStore.load();
    const prices = (data && data.price_history) || [];

    container.innerHTML = groups.map((g) => {
      const isLow = g.group_status === "low";
      const isOut = g.group_status === "out_of_stock";
      const statusBadge = isOut
        ? `<span class="bg-rose-100 text-rose-800 text-[10px] font-bold px-2 py-0.5 rounded-full">🔴 Empty</span>`
        : isLow
          ? `<span class="bg-amber-100 text-amber-800 text-[10px] font-bold px-2 py-0.5 rounded-full">🟡 Low Stock</span>`
          : `<span class="bg-emerald-100 text-emerald-800 text-[10px] font-bold px-2 py-0.5 rounded-full">🟢 In Stock</span>`;

      const isMulti = g.lots.length > 1;
      const isExpanded = expandedGroups.has(g.group_key) || (Boolean(activeSearch) && isMulti);
      const showFinished = showFinishedGroups.has(g.group_key);
      const isStarred = Boolean(g.preferred_brand && g.preferred_brand.trim());
      const primary = g.primary_lot;
      const safePrimaryId = escapeAttr(primary.id);
      const safeGroupKeyAttr = escapeAttr(g.group_key);
      const safeGroupNameAttr = escapeAttr(g.group_name);
      const safeCatAttr = escapeAttr(g.category);
      const safeLocAttr = escapeAttr(g.storage_location);
      const safeAlertUnitAttr = escapeAttr(g.alert_unit || g.display_unit);
      const safeDispAttr = escapeAttr(g.total_display);
      const safePrimaryUnitAttr = escapeAttr(primary.unit);

      const starBrand = isStarred
        ? `<button type="button" onclick="openStarModal('${escapeAttr((g.preferred_lot || primary).id)}')" class="inline-flex items-center space-x-1 bg-amber-50 text-amber-900 border border-amber-300 px-2 py-0.5 rounded-lg text-[11px] font-bold hover:bg-amber-100 transition text-left">
            <span>⭐ ${escapeHtml(g.preferred_brand)}</span>
            ${g.brand_reason ? `<span class="text-amber-700 font-normal">(${escapeHtml(g.brand_reason)})</span>` : ""}
          </button>`
        : `<button type="button" onclick="openStarModal('${safePrimaryId}')" class="inline-flex items-center space-x-1 text-slate-400 hover:text-amber-600 text-[11px] font-semibold">
            <i data-lucide="star" class="w-3.5 h-3.5"></i><span>Star Preferred Brand</span>
          </button>`;

      // Price Radar hint across all lots in group
      const matchedPrices = prices
        .filter((p) => {
          if (!p || !p.item_name) return false;
          const pCanon = PantryStore.normalizeGroceryItem ? PantryStore.normalizeGroceryItem(p.item_name, p.brand || "").canonical_name.toLowerCase() : p.item_name.toLowerCase();
          return pCanon === g.group_key;
        })
        .sort((a, b) => (Number(a.unit_price) || 999999) - (Number(b.unit_price) || 999999));

      const cheapestTip = g.cheapest_lot && g.active_lots.length > 1
        ? `<div class="text-[11px] text-slate-600 flex items-center space-x-1 mt-1">
            <i data-lucide="tag" class="w-3 h-3 text-brand-600"></i>
            <span>Cheapest in stock: <b>${escapeHtml(g.cheapest_lot.brand || g.cheapest_lot.name)} (₹${escapeHtml(g.cheapest_lot.rate_per_std_unit)}/${escapeHtml(g.cheapest_lot.std_unit)})</b></span>
          </div>`
        : (matchedPrices.length > 0 && matchedPrices[0].unit_price > 0
          ? `<div class="text-[11px] text-slate-500 flex items-center space-x-1 mt-1">
              <i data-lucide="tag" class="w-3 h-3 text-brand-600"></i>
              <span>Lowest: <b>₹${escapeHtml(matchedPrices[0].unit_price)}/${escapeHtml(matchedPrices[0].unit)}</b>${matchedPrices[0].brand ? ` (${escapeHtml(matchedPrices[0].brand)})` : ""} @ ${escapeHtml(matchedPrices[0].store_name)}</span>
            </div>`
          : "");

      const brandCountBadge = isMulti
        ? `<span class="bg-brand-50 text-brand-800 border border-brand-200 text-[10px] font-bold px-1.5 py-0.5 rounded-md">${g.active_lots.length} Brand${g.active_lots.length === 1 ? "" : "s"}</span>`
        : (primary.brand ? `<span class="text-[10px] font-semibold text-slate-500">• ${escapeHtml(primary.brand)}</span>` : "");

      const avgSummaryRow = g.weighted_avg_rate > 0
        ? `<div class="flex items-center justify-between text-[11px] pt-1.5 border-t border-slate-200/50">
            <span class="text-slate-600">Avg Rate: <b class="text-slate-900">₹${escapeHtml(g.weighted_avg_rate)}/${escapeHtml(g.rate_unit)}</b></span>
            ${g.total_stock_value > 0 ? `<span class="text-slate-500">Value: <b class="text-emerald-700">₹${escapeHtml(g.total_stock_value)}</b></span>` : ""}
          </div>`
        : "";

      const brandTableHtml = isMulti && isExpanded ? (() => {
        const activeRows = g.active_lots.map((l, idx) => renderBrandLotRow(l, idx + 1)).join("");
        const finishedRows = showFinished ? g.finished_lots.map((l, idx) => renderBrandLotRow(l, g.active_lots.length + idx + 1)).join("") : "";
        const finishedToggle = g.finished_lots.length > 0
          ? `<button type="button" onclick="toggleFinishedLots('${safeGroupKeyAttr}')" class="text-[10px] font-bold text-slate-500 hover:text-brand-700 hover:underline mt-1">
              ${showFinished ? "Hide" : "Show"} ${g.finished_lots.length} finished brand${g.finished_lots.length === 1 ? "" : "s"} (0 ${escapeHtml(g.display_unit)})
            </button>`
          : "";
        return `
          <div class="mt-2 border border-slate-200 rounded-xl overflow-hidden bg-white">
            <div class="overflow-x-auto">
              <table class="w-full text-[11px]">
                <thead class="bg-slate-100 text-slate-500 uppercase text-[9px] tracking-wide">
                  <tr>
                    <th class="py-1.5 px-1.5 text-center w-6">#</th>
                    <th class="py-1.5 px-1.5 text-left">Item / Brand</th>
                    <th class="py-1.5 px-1.5 text-left">Qty</th>
                    <th class="py-1.5 px-1.5 text-left">Rate</th>
                    <th class="py-1.5 px-1.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${activeRows || `<tr><td colspan="5" class="py-2 text-center text-slate-400 italic">No active brands in stock</td></tr>`}
                  ${finishedRows}
                </tbody>
                <tfoot class="bg-emerald-50/70 border-t border-emerald-200 font-extrabold text-slate-900 text-[10px]">
                  <tr>
                    <td class="py-1.5 px-1.5" colspan="2">TOTAL AVAILABLE (${g.active_lots.length} active)</td>
                    <td class="py-1.5 px-1.5 whitespace-nowrap">${escapeHtml(g.total_display)}</td>
                    <td class="py-1.5 px-1.5 whitespace-nowrap" colspan="2">${g.weighted_avg_rate > 0 ? `Avg ₹${escapeHtml(g.weighted_avg_rate)}/${escapeHtml(g.rate_unit)}${g.total_stock_value > 0 ? ` • ₹${escapeHtml(g.total_stock_value)}` : ""}` : "—"}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
          ${finishedToggle}
        `;
      })() : "";

      const footerButtons = isMulti
        ? `<div class="pt-2 border-t border-slate-100 flex items-center justify-between gap-1.5 text-xs">
            <button type="button" onclick="toggleGroupExpand('${safeGroupKeyAttr}')" class="flex-1 py-1.5 px-2.5 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-lg transition">
              ${isExpanded ? "▲ Hide Brands" : `▼ View ${g.lots.length} Brands`}
            </button>
            <button type="button" onclick="openAddBrandModal('${safeGroupNameAttr}', '${safeCatAttr}', '${safeLocAttr}', '${safePrimaryUnitAttr}')" class="py-1.5 px-2.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold rounded-lg transition whitespace-nowrap">
              + Brand
            </button>
          </div>`
        : `<div class="pt-2 border-t border-slate-100 flex items-center justify-between gap-1 text-xs">
            <button type="button" onclick="consumeItem('${safePrimaryId}', 'decrement', ${primary.unit === "g" || primary.unit === "ml" ? 100 : 1})" class="flex-1 py-1.5 px-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-extrabold rounded-lg transition">${primary.unit === "g" || primary.unit === "ml" ? "-100" : "-1"}</button>
            <button type="button" onclick="consumeItem('${safePrimaryId}', 'increment', ${primary.unit === "g" || primary.unit === "ml" ? 100 : 1})" class="flex-1 py-1.5 px-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-extrabold rounded-lg transition border border-emerald-200">${primary.unit === "g" || primary.unit === "ml" ? "+100" : "+1"}</button>
            <button type="button" onclick="consumeItem('${safePrimaryId}', 'mark_low')" class="flex-1 py-1.5 px-1 bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold rounded-lg transition">Low</button>
            <button type="button" onclick="consumeItem('${safePrimaryId}', 'mark_out')" class="flex-1 py-1.5 px-1 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold rounded-lg transition">Empty</button>
            <button type="button" onclick="openAddBrandModal('${safeGroupNameAttr}', '${safeCatAttr}', '${safeLocAttr}', '${safePrimaryUnitAttr}')" title="Add another brand under ${safeGroupNameAttr}" class="py-1.5 px-2 bg-slate-50 hover:bg-emerald-50 text-brand-700 border border-slate-200 font-bold rounded-lg transition">+Brand</button>
          </div>`;

      return `
        <div class="bg-white rounded-2xl border ${isStarred ? "border-amber-200/80" : "border-slate-200"} p-4 shadow-sm hover:shadow-md transition flex flex-col justify-between space-y-3">
          <div>
            <div class="flex items-start justify-between gap-2">
              <div class="flex-1 min-w-0">
                <div class="flex items-center justify-between gap-1">
                  <div class="flex items-center gap-1.5 min-w-0">
                    <h3 class="font-bold text-slate-900 text-sm leading-snug truncate" title="${escapeHtml(g.group_name)}">${escapeHtml(g.group_name)}</h3>
                    ${brandCountBadge}
                  </div>
                  ${!isMulti ? `<div class="flex items-center space-x-1 ml-1 shrink-0">
                    <button type="button" onclick="openEditModal('${safePrimaryId}')" title="Edit Item / Alert / Club" class="p-1 text-slate-400 hover:text-brand-600 rounded-lg hover:bg-slate-100 transition">
                      <i data-lucide="edit-3" class="w-3.5 h-3.5"></i>
                    </button>
                    <button type="button" onclick="deleteInventoryItem('${safePrimaryId}')" title="Delete Item" class="p-1 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition">
                      <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                    </button>
                  </div>` : ""}
                </div>
                <div class="mt-1">${starBrand}</div>
              </div>
              <div class="shrink-0">${statusBadge}</div>
            </div>

            <div class="mt-3 space-y-1.5 text-xs text-slate-600 bg-slate-50 p-2.5 rounded-xl border border-slate-100">
              <div class="flex items-center justify-between">
                <div>
                  <span class="text-slate-400 text-[11px]">${isMulti ? "Total Available:" : "Stock:"}</span>
                  <span class="font-extrabold text-slate-900 text-sm ml-1">${escapeHtml(g.total_display)}</span>
                </div>
                <div class="text-right">
                  <span class="font-semibold text-slate-700 bg-white px-2 py-0.5 rounded-md border border-slate-200 text-[11px]">${escapeHtml(g.category)}</span>
                </div>
              </div>
              ${avgSummaryRow}
              <div class="flex items-center justify-between text-[11px] pt-1.5 border-t border-slate-200/50 gap-2">
                <span class="text-slate-500 flex items-center space-x-1 truncate">
                  <span>📍</span>
                  <span class="font-medium text-slate-700 truncate">${escapeHtml(g.storage_location || "Kitchen Pantry")}</span>
                </span>
                <button type="button" onclick="openAlertLimitModal('${safeGroupNameAttr}', ${Number(g.alert_threshold) || 0}, '${safeAlertUnitAttr}', '${safeDispAttr}')"
                  class="text-[10px] font-semibold text-brand-700 bg-white hover:bg-brand-50 border border-slate-200 hover:border-brand-300 px-1.5 py-0.5 rounded-md transition whitespace-nowrap shrink-0">
                  🔔 Alert: ${g.alert_threshold > 0 ? escapeHtml(g.alert_display) : "Off"} ✎
                </button>
              </div>
            </div>

            ${cheapestTip}
            ${brandTableHtml}
          </div>

          ${footerButtons}
        </div>
      `;
    }).join("");

    refreshIcons();
  }

  function updateStatusCounts() {
    const groups = PantryStore.getClubbedPantryGroups ? PantryStore.getClubbedPantryGroups() : [];
    document.getElementById("count-all").textContent = groups.length;
    document.getElementById("count-in").textContent = groups.filter((g) => g.group_status === "in_stock").length;
    document.getElementById("count-low").textContent = groups.filter((g) => g.group_status === "low").length;
    document.getElementById("count-out").textContent = groups.filter((g) => g.group_status === "out_of_stock").length;
  }

  window.consumeItem = function (id, action, amount) {
    try {
      PantryStore.consumeItem(id, action, amount);
      filterInventory();
      updateStatusCounts();
      renderShoppingList();
      renderEmptyAndLowPicker();
      scheduleBackgroundSync();
    } catch (e) {
      alert(e.message);
    }
  };

  window.deleteInventoryItem = function (id) {
    const data = PantryStore.load();
    const item = data && data.inventory.find((x) => String(x.id) === String(id));
    if (!item) return;
    if (!confirm(`Permanently delete '${item.name}' from pantry?`)) return;
    PantryStore.deleteInventoryItem(id);
    filterInventory();
    updateStatusCounts();
    renderShoppingList();
    renderEmptyAndLowPicker();
    scheduleBackgroundSync();
  };

  window.deleteInventoryItemFromModal = function () {
    const id = document.getElementById("edit-id").value;
    closeEditModal();
    deleteInventoryItem(id);
  };

  // ----------------- MODALS: ADD / EDIT / CATEGORY / LOCATION / STAR -----------------
  window.openAddItemModal = function () {
    populateDropdowns();
    document.getElementById("add-name").value = "";
    document.getElementById("add-brand").value = "";
    document.getElementById("add-preferred-brand").value = "";
    document.getElementById("add-qty").value = "1";
    const grp = document.getElementById("add-group");
    if (grp) grp.value = "";
    const minEl = document.getElementById("add-min-threshold");
    if (minEl) minEl.value = "1";
    const rateEl = document.getElementById("add-rate");
    if (rateEl) rateEl.value = "";
    document.getElementById("modal-add-item").classList.remove("hidden");
  };

  window.openAddBrandModal = function (groupName, category, location, unit) {
    window.openAddItemModal();
    const grp = document.getElementById("add-group");
    if (grp) grp.value = groupName || "";
    if (category) document.getElementById("add-category").value = category;
    if (location) document.getElementById("add-location").value = location;
    if (unit) document.getElementById("add-unit").value = unit;
    document.getElementById("add-name").focus();
  };

  window.openAlertLimitModal = function (groupName, currentVal, currentUnit, totalDisplay) {
    document.getElementById("alert-limit-group").value = groupName || "";
    document.getElementById("alert-limit-subtitle").textContent = `${groupName} • Current total: ${totalDisplay || "—"}`;
    document.getElementById("alert-limit-value").value = currentVal != null ? currentVal : 1;
    const unitSel = document.getElementById("alert-limit-unit");
    if (unitSel && currentUnit) {
      const opt = Array.from(unitSel.options).find((o) => o.value === currentUnit);
      if (opt) unitSel.value = currentUnit;
    }
    document.getElementById("modal-alert-limit").classList.remove("hidden");
    refreshIcons();
  };

  window.closeAlertLimitModal = function () {
    document.getElementById("modal-alert-limit").classList.add("hidden");
  };

  window.submitAlertLimit = function () {
    const groupName = document.getElementById("alert-limit-group").value.trim();
    const val = parseFloat(document.getElementById("alert-limit-value").value);
    const unit = document.getElementById("alert-limit-unit").value;
    if (!groupName) return;
    if (isNaN(val) || val < 0) return alert("Enter a valid number (0 or higher).");
    PantryStore.setGroupAlertLimit(groupName, val, unit);
    closeAlertLimitModal();
    filterInventory();
    updateStatusCounts();
    renderShoppingList();
    renderEmptyAndLowPicker();
    scheduleBackgroundSync();
  };
  window.closeAddItemModal = function () {
    document.getElementById("modal-add-item").classList.add("hidden");
  };

  window.autoEnrichProduct = function () {
    const q = document.getElementById("add-name").value.trim();
    if (!q) return alert("Enter item name first (e.g. Fortune Mustard Oil)");
    const info = PantryStore.autoEnrichOffline(q);
    document.getElementById("add-name").value = info.name;
    if (info.brand) document.getElementById("add-brand").value = info.brand;
    document.getElementById("add-category").value = info.category;
    document.getElementById("add-qty").value = info.default_quantity;
    document.getElementById("add-unit").value = info.default_unit;
    document.getElementById("add-location").value = info.storage_location;
  };

  window.submitNewItem = function () {
    const name = document.getElementById("add-name").value.trim();
    if (!name) return alert("Please enter item name.");
    const status = document.querySelector("input[name='add-status']:checked").value;
    const item = PantryStore.addInventoryItem({
      name: name,
      item_group: (document.getElementById("add-group") && document.getElementById("add-group").value.trim()) || "",
      category: document.getElementById("add-category").value,
      brand: document.getElementById("add-brand").value.trim(),
      preferred_brand: document.getElementById("add-preferred-brand").value.trim(),
      quantity: parseFloat(document.getElementById("add-qty").value) || 1,
      unit: document.getElementById("add-unit").value,
      min_threshold: (document.getElementById("add-min-threshold") ? parseFloat(document.getElementById("add-min-threshold").value) : 1) || 0,
      rate_per_std_unit: (document.getElementById("add-rate") && parseFloat(document.getElementById("add-rate").value)) || null,
      storage_location: document.getElementById("add-location").value,
      status: status
    });

    if (item.preferred_brand) {
      PantryAnalytics.track("brand_starred", { item_name: item.name, category: item.category, preferred_brand: item.preferred_brand });
    }
    closeAddItemModal();
    renderAll();
    scheduleBackgroundSync();
  };

  window.openEditModal = function (id) {
    const data = PantryStore.load();
    const item = data && data.inventory.find((x) => String(x.id) === String(id));
    if (!item) return;

    populateDropdowns();
    document.getElementById("edit-id").value = item.id;
    document.getElementById("edit-name").value = item.name || "";
    const editGroupEl = document.getElementById("edit-group");
    if (editGroupEl) editGroupEl.value = item.item_group || (PantryStore.getItemGroupName ? PantryStore.getItemGroupName(item) : "");
    document.getElementById("edit-category").value = item.category || "";
    document.getElementById("edit-brand").value = item.brand || "";
    document.getElementById("edit-preferred-brand").value = item.preferred_brand || "";
    document.getElementById("edit-brand-reason").value = item.brand_reason || "";
    document.getElementById("edit-qty").value = item.quantity != null ? item.quantity : 1;
    document.getElementById("edit-unit").value = item.unit || "kg";
    document.getElementById("edit-min-threshold").value = item.min_threshold != null ? item.min_threshold : 1;
    const editRateEl = document.getElementById("edit-rate");
    if (editRateEl) editRateEl.value = item.rate_per_std_unit > 0 ? item.rate_per_std_unit : "";
    document.getElementById("edit-location").value = item.storage_location || "Kitchen Pantry";

    const statusVal = item.status || "in_stock";
    document.getElementsByName("edit-status").forEach((r) => {
      r.checked = r.value === statusVal;
    });

    document.getElementById("modal-edit-item").classList.remove("hidden");
    refreshIcons();
  };

  window.closeEditModal = function () {
    document.getElementById("modal-edit-item").classList.add("hidden");
  };

  window.submitEditItem = function () {
    const id = document.getElementById("edit-id").value;
    const name = document.getElementById("edit-name").value.trim();
    if (!name) return alert("Please enter item name.");
    const statusEl = Array.from(document.getElementsByName("edit-status")).find((r) => r.checked);

    const rawRate = document.getElementById("edit-rate") ? parseFloat(document.getElementById("edit-rate").value) : NaN;
    PantryStore.updateInventoryItem(id, {
      name: name,
      item_group: document.getElementById("edit-group") ? document.getElementById("edit-group").value.trim() : "",
      category: document.getElementById("edit-category").value,
      brand: document.getElementById("edit-brand").value.trim(),
      preferred_brand: document.getElementById("edit-preferred-brand").value.trim(),
      brand_reason: document.getElementById("edit-brand-reason").value.trim(),
      quantity: parseFloat(document.getElementById("edit-qty").value) || 0,
      unit: document.getElementById("edit-unit").value,
      min_threshold: !isNaN(parseFloat(document.getElementById("edit-min-threshold").value)) ? parseFloat(document.getElementById("edit-min-threshold").value) : 1,
      rate_per_std_unit: Number.isFinite(rawRate) && rawRate > 0 ? rawRate : null,
      storage_location: document.getElementById("edit-location").value,
      status: statusEl ? statusEl.value : "in_stock"
    });

    closeEditModal();
    renderAll();
    scheduleBackgroundSync();
  };

  window.openAddCategoryModal = function () {
    document.getElementById("new-cat-name").value = "";
    document.getElementById("new-cat-icon").value = "📦";
    document.getElementById("modal-add-category").classList.remove("hidden");
  };
  window.closeAddCategoryModal = function () {
    document.getElementById("modal-add-category").classList.add("hidden");
  };
  window.submitNewCategory = function () {
    const name = document.getElementById("new-cat-name").value.trim();
    const icon = document.getElementById("new-cat-icon").value.trim() || "📦";
    if (!name) return alert("Please enter category name.");
    const cat = PantryStore.addCategory(name, icon);
    PantryAnalytics.track("custom_category_created", { category: cat.name });
    closeAddCategoryModal();
    renderCategoryChips();
    populateDropdowns();
    ["add-category", "edit-category"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = cat.name;
    });
    scheduleBackgroundSync();
  };

  window.openAddLocationModal = function () {
    document.getElementById("new-loc-name").value = "";
    document.getElementById("new-loc-icon").value = "📍";
    document.getElementById("modal-add-location").classList.remove("hidden");
  };
  window.closeAddLocationModal = function () {
    document.getElementById("modal-add-location").classList.add("hidden");
  };
  window.submitNewLocation = function () {
    const name = document.getElementById("new-loc-name").value.trim();
    const icon = document.getElementById("new-loc-icon").value.trim() || "📍";
    if (!name) return alert("Please enter location name.");
    const loc = PantryStore.addLocation(name, icon);
    PantryAnalytics.track("custom_location_created", { location: loc.name });
    closeAddLocationModal();
    populateDropdowns();
    ["add-location", "edit-location"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = loc.name;
    });
    scheduleBackgroundSync();
  };

  window.openStarModal = function (id) {
    const data = PantryStore.load();
    const item = data && data.inventory.find((x) => String(x.id) === String(id));
    if (!item) return;

    document.getElementById("star-item-id").value = item.id;
    document.getElementById("star-item-title").textContent = item.name;
    document.getElementById("star-brand-input").value = item.preferred_brand || "";
    document.getElementById("star-reason-input").value = item.brand_reason || "";
    document.getElementById("btn-unstar").classList.toggle("hidden", !(item.preferred_brand && item.preferred_brand.trim()));
    document.getElementById("modal-star-brand").classList.remove("hidden");
  };
  window.closeStarModal = function () {
    document.getElementById("modal-star-brand").classList.add("hidden");
  };
  window.saveStarBrand = function () {
    const id = document.getElementById("star-item-id").value;
    const brand = document.getElementById("star-brand-input").value.trim();
    const reason = document.getElementById("star-reason-input").value.trim();
    if (!brand) return alert("Enter preferred brand name or click Remove Star.");
    const res = PantryStore.starBrand(id, brand, reason);
    PantryAnalytics.track("brand_starred", {
      item_name: res.item.name,
      category: res.item.category,
      preferred_brand: brand
    });
    closeStarModal();
    renderAll();
    scheduleBackgroundSync();
  };
  window.removeStarBrand = function () {
    const id = document.getElementById("star-item-id").value;
    if (!confirm("Remove the Star mark from this item?")) return;
    PantryStore.unstarBrand(id);
    closeStarModal();
    renderAll();
    scheduleBackgroundSync();
  };

  // ----------------- SHOPPING LIST -----------------
  function renderEmptyAndLowPicker() {
    const items = PantryStore.getEmptyAndLowPickerItems();
    const list = document.getElementById("empty-low-picker-list");
    const emptyMsg = document.getElementById("empty-low-empty-msg");
    const badge = document.getElementById("empty-low-badge");
    if (!list) return;

    badge.textContent = items.length;
    if (items.length === 0) {
      list.innerHTML = "";
      emptyMsg.classList.remove("hidden");
      return;
    }
    emptyMsg.classList.add("hidden");

    list.innerHTML = items.map((it) => {
      const isOut = it.status === "out_of_stock";
      const brandTag = it.preferred_brand ? `⭐ ${it.preferred_brand}` : (it.brand || it.category);
      return `
        <div class="bg-white p-2.5 rounded-xl border border-amber-200/70 flex items-center justify-between gap-2">
          <div>
            <p class="font-bold text-slate-900 text-xs">${escapeHtml(it.name)}</p>
            <div class="flex items-center space-x-1.5 text-[10px] text-slate-500 mt-0.5">
              <span class="font-bold ${isOut ? "text-rose-600" : "text-amber-600"}">${isOut ? "🔴 Empty" : "🟡 Low"}</span>
              <span>•</span>
              <span>Total: ${escapeHtml(it.quantity)} ${escapeHtml(it.unit)}</span>
              <span>•</span>
              <span>${escapeHtml(brandTag)}</span>
            </div>
          </div>
          <button type="button" onclick="addFromEmptyLow('${escapeAttr(it.id)}')" class="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg text-[11px]">+ Add</button>
        </div>
      `;
    }).join("");
  }

  window.addFromEmptyLow = function (invId) {
    PantryStore.addShoppingFromInventory(invId);
    renderShoppingList();
    renderEmptyAndLowPicker();
    scheduleBackgroundSync();
  };

  function renderShoppingList() {
    const items = PantryStore.getShoppingList();
    const container = document.getElementById("shopping-list-container");
    const emptyMsg = document.getElementById("shopping-empty");
    const countLabel = document.getElementById("shopping-pending-count");
    const bD = document.getElementById("badge-shopping-count");
    const bM = document.getElementById("badge-shopping-count-mobile");

    if (countLabel) countLabel.textContent = `${items.length} Items`;
    [bD, bM].forEach((b) => {
      if (!b) return;
      if (items.length > 0) {
        b.classList.remove("hidden");
        b.textContent = items.length;
      } else {
        b.classList.add("hidden");
      }
    });

    if (!container) return;
    if (items.length === 0) {
      container.innerHTML = "";
      emptyMsg.classList.remove("hidden");
      return;
    }
    emptyMsg.classList.add("hidden");

    container.innerHTML = items.map((item) => {
      const safeId = escapeAttr(item.id);
      const brandBadge = item.preferred_brand
        ? `<span class="bg-amber-100 text-amber-900 text-[11px] font-bold px-2 py-0.5 rounded-lg border border-amber-200">⭐ ${escapeHtml(item.preferred_brand)}</span>`
        : "";
      const dealTip = item.lowest_store && item.lowest_price > 0
        ? `<span class="text-xs text-brand-700 bg-brand-50 px-2 py-0.5 rounded-md font-semibold border border-brand-200">💡 Lowest: ${escapeHtml(item.lowest_store)} (₹${escapeHtml(item.lowest_price)})</span>`
        : "";
      return `
        <div class="p-3.5 sm:p-4 hover:bg-slate-50 transition flex items-center justify-between gap-3">
          <div class="flex items-start space-x-3">
            <button type="button" onclick="toggleBought('${safeId}')" title="Mark bought &amp; restock" class="mt-0.5 w-6 h-6 rounded-lg border-2 border-slate-300 hover:border-brand-500 hover:bg-brand-50 flex items-center justify-center transition text-transparent hover:text-brand-600">
              <i data-lucide="check" class="w-4 h-4"></i>
            </button>
            <div>
              <h4 class="font-bold text-slate-900 text-sm">${escapeHtml(item.item_name)}</h4>
              <div class="flex flex-wrap items-center gap-1.5 mt-1">
                ${brandBadge}${dealTip}
                <span class="text-[11px] text-slate-400">Added by ${escapeHtml(item.added_by)}</span>
              </div>
            </div>
          </div>
          <div class="flex items-center space-x-2">
            <span class="text-xs font-bold text-slate-700 bg-slate-100 px-2 py-1 rounded-lg">${escapeHtml(item.quantity_needed)} ${escapeHtml(item.unit)}</span>
            <button type="button" onclick="deleteShoppingItem('${safeId}')" class="text-slate-300 hover:text-rose-500 p-1"><i data-lucide="trash-2" class="w-4 h-4"></i></button>
          </div>
        </div>
      `;
    }).join("");

    refreshIcons();
  }

  window.toggleBought = function (id) {
    PantryStore.toggleShoppingBought(id);
    renderAll();
    scheduleBackgroundSync();
  };

  window.deleteShoppingItem = function (id) {
    PantryStore.deleteShoppingItem(id);
    renderShoppingList();
    renderEmptyAndLowPicker();
    scheduleBackgroundSync();
  };

  window.openQuickShopModal = function () {
    document.getElementById("shop-name-input").value = "";
    document.getElementById("shop-brand-input").value = "";
    document.getElementById("shop-qty-input").value = "1";
    document.getElementById("modal-quick-shop").classList.remove("hidden");
  };
  window.closeQuickShopModal = function () {
    document.getElementById("modal-quick-shop").classList.add("hidden");
  };
  window.submitQuickShopItem = function () {
    const name = document.getElementById("shop-name-input").value.trim();
    if (!name) return alert("Please enter item name.");
    PantryStore.addCustomShoppingItem({
      item_name: name,
      preferred_brand: document.getElementById("shop-brand-input").value.trim(),
      quantity_needed: parseFloat(document.getElementById("shop-qty-input").value) || 1,
      unit: document.getElementById("shop-unit-input").value
    });
    closeQuickShopModal();
    renderShoppingList();
    scheduleBackgroundSync();
  };

  // ----------------- BILL SCANNER & EDITABLE PREVIEW -----------------
  window.triggerFileInput = function () {
    document.getElementById("bill-file-input").click();
  };

  window.handleBillUpload = async function (event) {
    const files = Array.from(event.target.files || []);
    if (files.length === 0) return;

    document.getElementById("dropzone").classList.add("hidden");
    document.getElementById("scan-loading").classList.remove("hidden");
    document.getElementById("scan-result").classList.add("hidden");

    try {
      const draft = await BillOCR.scanBillFiles(files, (msg) => {
        document.getElementById("scan-progress-text").textContent = msg;
      });
      openConfirmOrderModal(draft);
    } catch (err) {
      alert("Scan message: " + err.message);
    } finally {
      document.getElementById("scan-loading").classList.add("hidden");
      document.getElementById("dropzone").classList.remove("hidden");
      event.target.value = "";
    }
  };

  window.parsePastedReceipt = function () {
    const txt = document.getElementById("bill-paste-text").value;
    if (!txt.trim()) return alert("Paste or type order summary text first.");
    const draft = BillOCR.parseReceiptText(txt);
    openConfirmOrderModal(draft);
  };

  // ----------------- 24H ORDER SYNC HUB & CONFIRMATION MODAL -----------------
  function updateDailyOrderBanner() {
    const banner = document.getElementById("banner-daily-order-sync");
    if (!banner) return;
    const show = PantryStore.shouldShowDailyOrderPrompt();
    banner.classList.toggle("hidden", !show);
  }

  window.dismissDailyOrderBanner = function () {
    PantryStore.markDailyOrderPromptHandled();
    updateDailyOrderBanner();
  };

  window.openOrderSyncHub = function () {
    const pasteEl = document.getElementById("hub-paste-text");
    if (pasteEl) pasteEl.value = "";
    renderRecentlySyncedOrders();
    document.getElementById("modal-order-sync-hub").classList.remove("hidden");
    refreshIcons();
  };

  window.closeOrderSyncHub = function () {
    document.getElementById("modal-order-sync-hub").classList.add("hidden");
  };

  function renderRecentlySyncedOrders() {
    const el = document.getElementById("hub-synced-orders-list");
    if (!el) return;
    const orders = PantryStore.getSyncedOrders();
    if (!orders || orders.length === 0) {
      el.innerHTML = `<p class="text-[11px] text-slate-400 italic py-2">No orders synced yet.</p>`;
      return;
    }
    el.innerHTML = orders.slice(0, 20).map((ord) => `
      <div class="bg-slate-50 border border-slate-200 rounded-lg p-2 flex items-center justify-between gap-2 text-[11px]">
        <div class="min-w-0">
          <p class="font-bold text-slate-800 truncate">${escapeHtml(ord.store_name)} ${ord.order_id ? `• #${escapeHtml(ord.order_id)}` : ""}</p>
          <p class="text-[10px] text-slate-500">${escapeHtml(ord.bill_date)} • ${escapeHtml(ord.item_count || 0)} items • by ${escapeHtml(ord.synced_by || "Member")}</p>
        </div>
        <span class="font-extrabold text-brand-700 shrink-0">₹${escapeHtml(ord.total_amount || 0)}</span>
      </div>
    `).join("");
  }

  window.handleOrderFileInput = async function (event) {
    const files = Array.from(event.target.files || []);
    if (files.length === 0) return;
    const loader = document.getElementById("hub-scan-loading");
    const prog = document.getElementById("hub-scan-progress-text");
    if (loader) loader.classList.remove("hidden");
    try {
      const draft = await BillOCR.scanBillFiles(files, (msg) => {
        if (prog) prog.textContent = msg;
      });
      closeOrderSyncHub();
      openConfirmOrderModal(draft);
    } catch (err) {
      alert("Could not read invoice/screenshot: " + err.message);
    } finally {
      if (loader) loader.classList.add("hidden");
      event.target.value = "";
    }
  };

  window.pasteClipboardToOrderHub = async function () {
    const ta = document.getElementById("hub-paste-text");
    if (!ta) return;
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        const txt = await navigator.clipboard.readText();
        if (txt) {
          ta.value = txt;
          return;
        }
      }
      ta.focus();
      alert("Please press and hold (or Ctrl+V) inside the text box to paste your order summary.");
    } catch (e) {
      ta.focus();
      alert("Please paste directly into the text box (Ctrl+V or long-press → Paste).");
    }
  };

  window.parseOrderHubText = function () {
    const txt = (document.getElementById("hub-paste-text").value || "").trim();
    if (!txt) return alert("Please paste your order summary text first.");
    const draft = BillOCR.parseReceiptText(txt);
    closeOrderSyncHub();
    openConfirmOrderModal(draft);
  };

  async function checkIncomingSharedOrder() {
    const params = new URLSearchParams(window.location.search);
    if (params.get("shared") !== "1") return;

    // Clean URL immediately so refreshing doesn't reopen the prompt
    if (window.history && window.history.replaceState) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    if (typeof caches === "undefined") return;
    try {
      const inbox = await caches.open(SHARED_INBOX_CACHE);
      const metaResp = await inbox.match("/_shared_meta.json");
      if (!metaResp) return;
      const meta = await metaResp.json();
      let draft = null;

      if (meta.hasFile) {
        const fileResp = await inbox.match("/_shared_file");
        if (fileResp) {
          const blob = await fileResp.blob();
          const sharedFile = new File([blob], meta.fileName || "shared-receipt", {
            type: meta.fileType || blob.type || "application/octet-stream"
          });
          alert("Reading shared order invoice/screenshot inside your device...");
          draft = await BillOCR.scanBillFile(sharedFile, () => {});
        }
      }

      if (!draft) {
        const combinedText = [meta.title, meta.text, meta.url].filter(Boolean).join("\n");
        if (combinedText.trim()) {
          draft = BillOCR.parseReceiptText(combinedText);
        }
      }

      await inbox.delete("/_shared_meta.json");
      await inbox.delete("/_shared_file");

      if (draft) {
        openConfirmOrderModal(draft);
      }
    } catch (err) {
      alert("Could not read shared order: " + err.message);
    }
  }

  function findExistingInventoryMatch(itemName) {
    const data = PantryStore.load();
    if (!data || !itemName) return null;
    if (PantryStore.findMatchingInventoryItem) {
      return PantryStore.findMatchingInventoryItem(data, itemName);
    }
    const nm = String(itemName || "").trim().toLowerCase();
    return (data.inventory || []).find(
      (x) => x.name.toLowerCase() === nm || x.name.toLowerCase().includes(nm) || nm.includes(x.name.toLowerCase())
    ) || null;
  }

  function updateOrderMathWarning() {
    const mathEl = document.getElementById("confirm-order-math-warning");
    if (!mathEl || !pendingOrderDraft) return;
    const billTotal = Number(document.getElementById("confirm-order-total").value) || 0;
    const itemsSum = (pendingOrderDraft.items || []).reduce((acc, it) => acc + (Number(it.price_paid) || 0), 0);
    if (billTotal > 0 && pendingOrderDraft.items.length > 0 && Math.abs(itemsSum - billTotal) > Math.max(25, billTotal * 0.08)) {
      mathEl.textContent = `Check totals: extracted rows add up to ₹${itemsSum.toFixed(2)}, while bill total is ₹${billTotal.toFixed(2)}. Review any skipped or misread row before syncing.`;
      mathEl.classList.remove("hidden");
    } else {
      mathEl.classList.add("hidden");
    }
  }

  window.openConfirmOrderModal = function (draft) {
    const today = new Date().toISOString().slice(0, 10);
    pendingOrderDraft = draft
      ? JSON.parse(JSON.stringify(draft))
      : { store_name: "Local Store", order_id: "", bill_date: today, total_amount: 0, items: [] };

    if (!Array.isArray(pendingOrderDraft.items) || pendingOrderDraft.items.length === 0) {
      pendingOrderDraft.items = [
        { name: "", brand: "", category: "Grains & Dals", quantity: 1, unit: "kg", price_paid: 0, selected: true }
      ];
    } else {
      pendingOrderDraft.items.forEach((it) => {
        if (it.selected === undefined) it.selected = true;
      });
    }

    document.getElementById("confirm-order-store").value = pendingOrderDraft.store_name || "Local Store";
    document.getElementById("confirm-order-id").value = pendingOrderDraft.order_id || "";
    document.getElementById("confirm-order-date").value = pendingOrderDraft.bill_date || today;
    document.getElementById("confirm-order-total").value = pendingOrderDraft.total_amount || 0;

    const storeLabel = pendingOrderDraft.store_name || "Store";
    const idLabel = pendingOrderDraft.order_id ? ` (#${pendingOrderDraft.order_id})` : "";
    document.getElementById("confirm-order-title").textContent = `🛒 Order from ${storeLabel}${idLabel}`;
    document.getElementById("confirm-order-subtitle").textContent =
      `You purchased the following items from ${storeLabel}. May I synchronize them into your pantry?`;

    const engineBadge = document.getElementById("confirm-order-engine-badge");
    if (engineBadge) {
      if (pendingOrderDraft.engine === "ai") {
        engineBadge.textContent = "✨ AI Smart Scan";
        engineBadge.className = "text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800";
      } else {
        engineBadge.textContent = "📱 Offline Smart Scan";
        engineBadge.className = "text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700";
      }
    }

    const fbNote = document.getElementById("confirm-order-fallback-note");
    if (fbNote) {
      if (pendingOrderDraft.fallback_reason) {
        fbNote.textContent = pendingOrderDraft.fallback_reason;
        fbNote.classList.remove("hidden");
      } else {
        fbNote.classList.add("hidden");
      }
    }

    renderConfirmOrderItems();
    recheckConfirmOrderDuplicate();
    updateOrderMathWarning();
    document.getElementById("modal-confirm-order-sync").classList.remove("hidden");
    refreshIcons();
  };

  window.closeConfirmOrderModal = function () {
    pendingOrderDraft = null;
    document.getElementById("modal-confirm-order-sync").classList.add("hidden");
  };

  window.recheckConfirmOrderDuplicate = function () {
    if (!pendingOrderDraft) return;
    const storeName = document.getElementById("confirm-order-store").value.trim();
    const orderId = document.getElementById("confirm-order-id").value.trim().toUpperCase();
    const billDate = document.getElementById("confirm-order-date").value;
    const totalAmt = parseFloat(document.getElementById("confirm-order-total").value) || 0;

    pendingOrderDraft.store_name = storeName;
    pendingOrderDraft.order_id = orderId;
    pendingOrderDraft.bill_date = billDate;
    pendingOrderDraft.total_amount = totalAmt;

    const fp = PantryStore.computeOrderFingerprint({
      store_name: storeName,
      bill_date: billDate,
      total_amount: totalAmt,
      items: pendingOrderDraft.items
    });
    pendingOrderDraft.fingerprint = fp;

    const dup = PantryStore.findDuplicateSyncedOrder({
      store_name: storeName,
      order_id: orderId,
      bill_date: billDate,
      total_amount: totalAmt,
      items: pendingOrderDraft.items,
      fingerprint: fp
    });

    const warn = document.getElementById("order-dup-warning");
    const warnText = document.getElementById("order-dup-warning-text");
    const syncBtn = document.getElementById("btn-confirm-order-sync");

    if (dup) {
      warn.classList.remove("hidden");
      const when = dup.synced_at ? dup.synced_at.replace("T", " ").slice(0, 16) : dup.bill_date;
      warnText.textContent = `This ${dup.store_name} order${dup.order_id ? ` (#${dup.order_id})` : ""} (₹${dup.total_amount || 0}) was already synced by ${dup.synced_by || "a family member"} on ${when}. Blocked to prevent double-adding stock.`;
      syncBtn.disabled = true;
      syncBtn.classList.add("opacity-40", "cursor-not-allowed");
    } else {
      warn.classList.add("hidden");
      syncBtn.disabled = false;
      syncBtn.classList.remove("opacity-40", "cursor-not-allowed");
    }
    updateOrderMathWarning();
  };

  function renderConfirmOrderItems() {
    const list = document.getElementById("confirm-order-items-list");
    if (!list || !pendingOrderDraft) return;
    const items = pendingOrderDraft.items || [];
    const selectedCount = items.filter((it) => it.selected !== false && it.name && it.name.trim()).length;
    document.getElementById("confirm-order-count").textContent = selectedCount;

    list.innerHTML = items.map((it, idx) => {
      const checked = it.selected !== false ? "checked" : "";
      const match = findExistingInventoryMatch(it.name);
      const dataNow = PantryStore.load();
      const normInfo = PantryStore.normalizeGroceryItem ? PantryStore.normalizeGroceryItem(it.name, it.brand || "") : { canonical_name: it.name, brand: it.brand || "" };
      const exactLot = PantryStore.findLotInGroup && dataNow ? PantryStore.findLotInGroup(dataNow, normInfo.canonical_name, it.brand || normInfo.brand || "") : null;
      const std = PantryStore.computeStandardUnitPrice
        ? PantryStore.computeStandardUnitPrice(it.price_paid, it.quantity, it.unit)
        : { unit_price: 0, std_unit: it.unit };
      const rateTag = (Number(it.price_paid) > 0 && std.unit_price > 0)
        ? `<span class="text-[9px] text-slate-500 font-semibold">₹${escapeHtml(std.unit_price)}/${escapeHtml(std.std_unit)}</span>`
        : "";
      const nonGrocTag = it.is_grocery === false
        ? `<span class="text-[9px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded-full">Non-grocery</span>`
        : "";
      const matchBadge = it.name && it.name.trim()
        ? (exactLot
          ? `<span class="text-[9px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded-full truncate max-w-[140px]" title="Restocks ${escapeAttr(exactLot.name)}">Restocks: ${escapeHtml(exactLot.brand || exactLot.name)}</span>`
          : (match
            ? `<span class="text-[9px] font-bold text-indigo-700 bg-indigo-100 px-1.5 py-0.5 rounded-full truncate max-w-[140px]" title="Clubs under ${escapeAttr(normInfo.canonical_name)}">Clubs into: ${escapeHtml(normInfo.canonical_name)}</span>`
            : `<span class="text-[9px] font-bold text-sky-700 bg-sky-100 px-1.5 py-0.5 rounded-full">New item</span>`))
        : "";
      return `
        <div class="bg-slate-50 p-2 rounded-xl text-xs space-y-1.5 ${it.is_grocery === false ? "opacity-80" : ""}">
          <div class="flex items-center justify-between gap-1.5">
            <label class="flex items-center space-x-2 flex-1 min-w-0">
              <input type="checkbox" ${checked} onchange="toggleConfirmOrderItem(${idx}, this.checked)" class="rounded text-brand-600 w-4 h-4 shrink-0" />
              <input type="text" value="${escapeHtml(it.name)}" onchange="updateConfirmOrderItemField(${idx}, 'name', this.value)" placeholder="Canonical item (e.g. Arhar / Toor Dal)" class="flex-1 min-w-0 px-2 py-1 border border-slate-200 rounded-lg bg-white font-semibold" />
            </label>
            <input type="text" value="${escapeHtml(it.brand || "")}" onchange="updateConfirmOrderItemField(${idx}, 'brand', this.value)" placeholder="Brand" class="w-24 shrink-0 px-2 py-1 border border-slate-200 rounded-lg bg-white text-[11px] text-slate-600" />
            <button type="button" onclick="removeConfirmOrderRow(${idx})" class="text-rose-500 hover:text-rose-700 px-1 font-bold">✕</button>
          </div>
          <div class="flex items-center justify-between flex-wrap gap-1.5 pl-6">
            <div class="flex items-center space-x-1.5">
              <input type="number" step="0.001" value="${escapeHtml(it.quantity)}" onchange="updateConfirmOrderItemField(${idx}, 'quantity', this.value)" class="w-16 px-1.5 py-1 border border-slate-200 rounded-lg bg-white text-center" />
              <input type="text" value="${escapeHtml(it.unit)}" onchange="updateConfirmOrderItemField(${idx}, 'unit', this.value)" class="w-12 px-1 py-1 border border-slate-200 rounded-lg bg-white text-center" />
              <input type="number" step="0.01" value="${escapeHtml(it.price_paid)}" onchange="updateConfirmOrderItemField(${idx}, 'price_paid', this.value)" placeholder="₹" class="w-20 px-1.5 py-1 border border-slate-200 rounded-lg bg-white font-bold text-right" />
              ${rateTag}
            </div>
            <div class="flex items-center gap-1">${nonGrocTag}${matchBadge}</div>
          </div>
        </div>
      `;
    }).join("");
  }

  window.toggleConfirmOrderItem = function (idx, checked) {
    if (!pendingOrderDraft || !pendingOrderDraft.items[idx]) return;
    pendingOrderDraft.items[idx].selected = Boolean(checked);
    const selectedCount = pendingOrderDraft.items.filter((it) => it.selected !== false && it.name && it.name.trim()).length;
    document.getElementById("confirm-order-count").textContent = selectedCount;
  };

  window.updateConfirmOrderItemField = function (idx, field, val) {
    if (!pendingOrderDraft || !pendingOrderDraft.items[idx]) return;
    if (field === "quantity" || field === "price_paid") {
      pendingOrderDraft.items[idx][field] = parseFloat(val) || 0;
    } else {
      pendingOrderDraft.items[idx][field] = val;
    }
    renderConfirmOrderItems();
    recheckConfirmOrderDuplicate();
    updateOrderMathWarning();
  };

  window.addConfirmOrderBlankRow = function () {
    if (!pendingOrderDraft) return;
    pendingOrderDraft.items.push({ name: "", brand: "", category: "Grains & Dals", quantity: 1, unit: "kg", price_paid: 0, selected: true });
    renderConfirmOrderItems();
  };

  window.removeConfirmOrderRow = function (idx) {
    if (!pendingOrderDraft) return;
    pendingOrderDraft.items.splice(idx, 1);
    renderConfirmOrderItems();
    recheckConfirmOrderDuplicate();
  };

  window.confirmOrderSyncModal = function () {
    if (!pendingOrderDraft) return;
    const storeName = document.getElementById("confirm-order-store").value.trim() || "Local Store";
    const orderId = document.getElementById("confirm-order-id").value.trim().toUpperCase();
    const billDate = document.getElementById("confirm-order-date").value || new Date().toISOString().slice(0, 10);
    const totalAmt = parseFloat(document.getElementById("confirm-order-total").value) || 0;
    const namedItems = (pendingOrderDraft.items || []).filter((x) => x.name && x.name.trim());
    const selectedItems = namedItems.filter((x) => x.selected !== false);

    if (selectedItems.length === 0) {
      return alert("Please tick at least one valid item to synchronize.");
    }

    const res = PantryStore.importBillItems(storeName, billDate, totalAmt, namedItems, {
      order_id: orderId
    });

    if (res.duplicate) {
      recheckConfirmOrderDuplicate();
      return;
    }

    selectedItems.forEach((it) => {
      if (it.price_paid > 0) {
        const std = PantryStore.computeStandardUnitPrice
          ? PantryStore.computeStandardUnitPrice(it.price_paid, it.quantity, it.unit)
          : { unit_price: it.quantity > 0 ? Math.round((it.price_paid / it.quantity) * 100) / 100 : it.price_paid, std_unit: it.unit };
        PantryAnalytics.track("price_recorded", {
          item_name: it.name,
          category: it.category,
          brand: it.brand || "",
          store_name: storeName,
          price_paid: it.price_paid,
          unit_price: std.unit_price,
          unit: std.std_unit
        });
      }
    });

    PantryStore.markDailyOrderPromptHandled();
    closeConfirmOrderModal();
    renderAll();
    switchTab("pantry");
    scheduleBackgroundSync();
    alert(`Synchronized ${storeName} order! ${res.updated.length} restocked, ${res.created.length} newly added.`);
  };

  function showBillPreview(draft) {
    parsedBillDraft = draft || { store_name: "Local Store", bill_date: new Date().toISOString().slice(0, 10), total_amount: 0, items: [] };
    if (!parsedBillDraft.items || parsedBillDraft.items.length === 0) {
      parsedBillDraft.items = [{ name: "", brand: "", category: "Grains & Dals", quantity: 1, unit: "kg", price_paid: 0 }];
    }
    document.getElementById("res-store").value = parsedBillDraft.store_name || "Local Store";
    document.getElementById("res-date").value = parsedBillDraft.bill_date || new Date().toISOString().slice(0, 10);
    document.getElementById("res-total").value = parsedBillDraft.total_amount || 0;
    renderBillDraftRows();
    document.getElementById("dropzone").classList.add("hidden");
    document.getElementById("scan-result").classList.remove("hidden");
  }

  function renderBillDraftRows() {
    const list = document.getElementById("res-items-list");
    const items = (parsedBillDraft && parsedBillDraft.items) || [];
    document.getElementById("res-items-count").textContent = items.length;

    list.innerHTML = items.map((it, idx) => `
      <div class="grid grid-cols-12 gap-1.5 items-center bg-slate-50 p-2 rounded-xl text-xs">
        <input type="text" value="${escapeHtml(it.name)}" onchange="updateBillRowField(${idx}, 'name', this.value)" placeholder="Item name" class="col-span-5 px-2 py-1.5 border border-slate-200 rounded-lg bg-white font-semibold" />
        <input type="number" step="0.1" value="${escapeHtml(it.quantity)}" onchange="updateBillRowField(${idx}, 'quantity', this.value)" class="col-span-2 px-2 py-1.5 border border-slate-200 rounded-lg bg-white text-center" />
        <input type="text" value="${escapeHtml(it.unit)}" onchange="updateBillRowField(${idx}, 'unit', this.value)" class="col-span-2 px-2 py-1.5 border border-slate-200 rounded-lg bg-white text-center" />
        <input type="number" step="0.1" value="${escapeHtml(it.price_paid)}" onchange="updateBillRowField(${idx}, 'price_paid', this.value)" placeholder="₹" class="col-span-2 px-2 py-1.5 border border-slate-200 rounded-lg bg-white font-bold text-right" />
        <button type="button" onclick="removeBillRow(${idx})" class="col-span-1 text-rose-500 hover:text-rose-700 p-1 text-center font-bold">✕</button>
      </div>
    `).join("");
  }

  window.updateBillRowField = function (idx, field, val) {
    if (!parsedBillDraft || !parsedBillDraft.items[idx]) return;
    if (field === "quantity" || field === "price_paid") {
      parsedBillDraft.items[idx][field] = parseFloat(val) || 0;
    } else {
      parsedBillDraft.items[idx][field] = val;
    }
  };

  window.addBlankBillRow = function () {
    if (!parsedBillDraft) return;
    parsedBillDraft.items.push({ name: "", brand: "", category: "Grains & Dals", quantity: 1, unit: "kg", price_paid: 0 });
    renderBillDraftRows();
  };

  window.removeBillRow = function (idx) {
    if (!parsedBillDraft) return;
    parsedBillDraft.items.splice(idx, 1);
    renderBillDraftRows();
  };

  window.cancelBillPreview = function () {
    parsedBillDraft = null;
    document.getElementById("scan-result").classList.add("hidden");
    document.getElementById("dropzone").classList.remove("hidden");
  };

  window.confirmBillImport = function () {
    if (!parsedBillDraft) return;
    const storeName = document.getElementById("res-store").value.trim() || "Local Store";
    const billDate = document.getElementById("res-date").value || new Date().toISOString().slice(0, 10);
    const totalAmt = parseFloat(document.getElementById("res-total").value) || 0;
    const cleanItems = (parsedBillDraft.items || []).filter((x) => x.name && x.name.trim());
    if (cleanItems.length === 0) return alert("Add at least one valid item before importing.");

    const out = PantryStore.importBillItems(storeName, billDate, totalAmt, cleanItems);
    cleanItems.forEach((it) => {
      if (it.price_paid > 0) {
        const up = it.quantity > 0 ? Math.round((it.price_paid / it.quantity) * 100) / 100 : it.price_paid;
        PantryAnalytics.track("price_recorded", {
          item_name: it.name,
          category: it.category,
          brand: it.brand || "",
          store_name: storeName,
          price_paid: it.price_paid,
          unit_price: up,
          unit: it.unit
        });
      }
    });

    alert(`Imported! ${out.updated.length} restocked, ${out.created.length} newly added.`);
    cancelBillPreview();
    renderAll();
    switchTab("pantry");
    scheduleBackgroundSync();
  };

  // ----------------- PRICE RADAR -----------------
  window.renderPriceRadar = function () {
    const q = (document.getElementById("radar-search") && document.getElementById("radar-search").value) || "";
    const groups = PantryStore.getPriceRadar(q);
    const container = document.getElementById("radar-container");
    if (!container) return;

    if (groups.length === 0) {
      container.innerHTML = `<p class="text-xs text-slate-400 py-8 text-center">No price history recorded yet. Scan or paste a grocery bill to compare store prices!</p>`;
      return;
    }

    container.innerHTML = groups.map((g) => {
      const savingsBadge = g.savings_percent > 0
        ? `<span class="bg-emerald-100 text-emerald-800 text-[10px] font-bold px-2 py-0.5 rounded-full">Save up to ${escapeHtml(g.savings_percent)}%</span>`
        : "";
      const cards = g.records.map((r) => {
        const isLowest = Number(r.unit_price) === Number(g.lowest_price) && g.lowest_price > 0;
        return `
          <div class="p-2.5 rounded-xl border ${isLowest ? "border-brand-500 bg-brand-50/50 shadow-sm" : "border-slate-200 bg-white"} text-xs">
            <div class="flex items-center justify-between text-[11px] gap-1">
              <span class="font-bold text-slate-700 truncate">${escapeHtml(r.store_name)}</span>
              ${isLowest ? '<span class="text-[9px] font-extrabold text-brand-700 bg-brand-200/60 px-1 rounded shrink-0">CHEAPEST</span>' : ""}
            </div>
            ${r.brand ? `<p class="text-[10px] font-semibold text-slate-500 truncate">${escapeHtml(r.brand)}</p>` : ""}
            <p class="text-base font-extrabold ${isLowest ? "text-brand-700" : "text-slate-900"} mt-0.5">₹${escapeHtml(r.unit_price)}<span class="text-[10px] font-semibold text-slate-500">/${escapeHtml(r.unit)}</span></p>
            <p class="text-[10px] text-slate-400">Paid ₹${escapeHtml(r.price_paid)} • ${escapeHtml(r.bill_date)}</p>
          </div>
        `;
      }).join("");

      return `
        <div class="border border-slate-200 rounded-2xl p-4 bg-slate-50/50 space-y-3">
          <div class="flex items-start justify-between">
            <div>
              <h4 class="font-bold text-slate-900 text-sm">${escapeHtml(g.item_name)}</h4>
              <p class="text-xs text-slate-500">Brand: ${escapeHtml(g.brand || "Staple")}</p>
            </div>
            ${savingsBadge}
          </div>
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">${cards}</div>
        </div>
      `;
    }).join("");
  };

  // ----------------- FAMILY, ACTIVITY, FEEDBACK & PRIVACY -----------------
  function renderFamilySection() {
    const data = PantryStore.load();
    if (!data) return;
    const isAdm = PantryStore.isAdmin();
    const curMember = PantryStore.getCurrentMember();

    document.getElementById("family-meta-subtitle").textContent =
      `${data.family.name} • ${data.family.city || "India"} • Household size: ${data.family.household_size || "-"} (${data.family.diet_type || "Veg"})`;

    document.getElementById("admin-add-member-wrap").classList.toggle("hidden", !isAdm);
    document.getElementById("non-admin-notice").classList.toggle("hidden", isAdm);

    const toggle = document.getElementById("toggle-insights");
    if (toggle) toggle.checked = Boolean(data.settings && data.settings.share_anonymous_insights !== false);

    const listEl = document.getElementById("family-members-list");
    listEl.innerHTML = (data.members || []).map((m) => {
      const isCurrent = curMember && String(curMember.id) === String(m.id);
      const roleTag = m.role === "admin"
        ? `<span class="bg-brand-100 text-brand-800 text-[10px] font-extrabold px-2 py-0.5 rounded-full">Admin</span>`
        : `<span class="bg-slate-100 text-slate-700 text-[10px] font-bold px-2 py-0.5 rounded-full">${escapeHtml(m.relation || "Member")}</span>`;

      const safeId = escapeAttr(m.id);
      const removeBtn = isAdm && m.role !== "admin"
        ? `<button type="button" onclick="removeFamilyMember('${safeId}')" class="text-[11px] text-rose-600 hover:underline font-bold">Remove</button>`
        : "";
      const switchBtn = !isCurrent
        ? `<button type="button" onclick="switchActiveDeviceMember('${safeId}')" class="text-[11px] text-brand-700 hover:underline font-bold">Use as Active</button>`
        : `<span class="text-[10px] text-emerald-700 font-bold">Active on this device</span>`;

      return `
        <div class="p-3.5 rounded-xl border ${isCurrent ? "border-brand-300 bg-brand-50/30" : "border-slate-200 bg-slate-50/50"} flex flex-col justify-between space-y-2">
          <div class="flex items-start justify-between gap-2">
            <div>
              <p class="font-bold text-slate-900 text-sm">${escapeHtml(m.name)}</p>
              <p class="text-[11px] text-slate-500">${escapeHtml(m.email || m.mobile || "Local Member")}</p>
            </div>
            ${roleTag}
          </div>
          <div class="flex items-center justify-between pt-2 border-t border-slate-200/60">
            ${switchBtn}
            ${removeBtn}
          </div>
        </div>
      `;
    }).join("");
  }

  window.switchActiveDeviceMember = function (memberId) {
    const data = PantryStore.load();
    const m = data && data.members.find((x) => String(x.id) === String(memberId));
    if (!m) return;
    PantryStore.setSession({
      member_id: m.id,
      email: m.email,
      name: m.name,
      role: m.role,
      logged_in_at: new Date().toISOString()
    });
    renderAll();
  };

  window.openAddMemberModal = function () {
    if (!PantryStore.isAdmin()) return alert("Only the Family Admin can add family members.");
    document.getElementById("mem-name").value = "";
    document.getElementById("mem-age").value = "";
    document.getElementById("mem-mobile").value = "";
    document.getElementById("mem-email").value = "";
    document.getElementById("modal-add-member").classList.remove("hidden");
  };
  window.closeAddMemberModal = function () {
    document.getElementById("modal-add-member").classList.add("hidden");
  };

  window.submitNewMember = async function () {
    const name = document.getElementById("mem-name").value.trim();
    const email = document.getElementById("mem-email").value.trim();
    if (!name) return alert("Enter member name.");

    let member = null;
    try {
      member = PantryStore.addMember({
        name: name,
        relation: document.getElementById("mem-relation").value,
        gender: document.getElementById("mem-gender").value,
        age: document.getElementById("mem-age").value,
        mobile: document.getElementById("mem-mobile").value.trim(),
        email: email
      });
    } catch (e) {
      return alert(e.message);
    }

    if (email && DriveSync.isConfigured() && DriveSync.isSignedIn()) {
      try {
        const shareRes = await DriveSync.shareFileWithEmail(email);
        if (shareRes && shareRes.permissionId) {
          PantryStore.updateMemberPermission(member.id, shareRes.permissionId);
        }
        if (confirm(`${member.name} added & invited via Google Drive (${email})!\n\nOpen WhatsApp now to send them the SmartPantry app link?`)) {
          window.shareInviteWhatsApp(member.name);
        }
      } catch (err) {
        alert(`${member.name} added locally, but Drive share failed: ${err.message}`);
      }
    } else {
      if (confirm(`${member.name} added to your family account!\n\nOpen WhatsApp now to send them the SmartPantry app link?`)) {
        window.shareInviteWhatsApp(member.name);
      }
    }

    closeAddMemberModal();
    renderFamilySection();
    renderActivityLog();
    scheduleBackgroundSync();
  };

  window.shareInviteWhatsApp = function (memberName) {
    const data = PantryStore.load();
    const famName = (data && data.family && data.family.name) || "our family";
    const greeting = memberName ? `Hi ${memberName},` : "Hi,";
    const msg =
      `${greeting} I added you to *${famName}* on *SmartPantry*!\n\n` +
      `1. Open this link: ${APP_PUBLIC_URL}\n` +
      `2. Tap *Join Shared Family* -> Sign in with Google (tick the Google Drive box) -> pick *SmartPantry_Family.json* once.\n\n` +
      `Tip: In Chrome tap *⋮ -> Install app / Add to Home screen* to use it like a phone app.`;
    const waUrl = `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(waUrl, "_blank", "noopener,noreferrer");
  };

  window.copyAppInviteLink = async function () {
    const btn = document.getElementById("btn-copy-app-link");
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(APP_PUBLIC_URL);
      } else {
        const tmp = document.createElement("textarea");
        tmp.value = APP_PUBLIC_URL;
        document.body.appendChild(tmp);
        tmp.select();
        document.execCommand("copy");
        document.body.removeChild(tmp);
      }
      if (btn) {
        btn.textContent = "✅ Copied!";
        setTimeout(() => { btn.textContent = "📋 Copy Link"; }, 2000);
      }
    } catch (e) {
      prompt("Copy this SmartPantry link:", APP_PUBLIC_URL);
    }
  };

  window.removeFamilyMember = async function (memberId) {
    if (!PantryStore.isAdmin()) return alert("Only the Family Admin can remove members.");
    const data = PantryStore.load();
    const target = data && data.members.find((m) => String(m.id) === String(memberId));
    if (!target) return;
    if (!confirm(`Remove ${target.name} from your family pantry?`)) return;

    try {
      const removed = PantryStore.removeMember(memberId);
      if (removed && removed.drive_permission_id && DriveSync.isConfigured() && DriveSync.isSignedIn()) {
        await DriveSync.revokeFilePermission(removed.drive_permission_id);
      }
      renderFamilySection();
      renderActivityLog();
      scheduleBackgroundSync();
    } catch (e) {
      alert(e.message);
    }
  };

  function renderActivityLog() {
    const data = PantryStore.load();
    const logs = (data && data.activity_log) || [];
    const container = document.getElementById("activity-list");
    if (!container) return;

    if (logs.length === 0) {
      container.innerHTML = `<p class="text-xs text-slate-400 py-4 text-center">No activity recorded yet.</p>`;
      return;
    }

    container.innerHTML = logs.map((l) => `
      <div class="flex items-start space-x-3 p-3 bg-slate-50 rounded-xl border border-slate-100 text-xs">
        <span class="text-base">📝</span>
        <div class="flex-1">
          <p class="font-semibold text-slate-800">${escapeHtml(l.description)}</p>
          <span class="text-[10px] text-slate-400">${escapeHtml(l.created_at)}</span>
        </div>
      </div>
    `).join("");
  }

  window.handleConnectDriveClick = async function () {
    if (!DriveSync.isConfigured()) {
      alert("Add your free GOOGLE_CLIENT_ID in docs/config.js (see MAINTAINER_GUIDE.md) to enable Google Drive Sync.");
      return;
    }
    try {
      await DriveSync.signInWithGoogle();
      const res = await DriveSync.syncNow({ silent: false });
      if (res && res.ok) renderAll();
      alert("Connected & synced with Google Drive!");
    } catch (e) {
      alert("Google Drive connect failed: " + e.message);
    }
  };

  window.handleJoinFamilyFromSettings = async function () {
    if (!confirm("Joining a shared family file will switch this device to the Admin's shared Google Drive pantry. Continue?")) return;
    await window.handleOnboardingJoinFamily();
  };

  window.downloadV2Backup = function () {
    const json = PantryStore.exportBackupJSON();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `smartpantry_family_backup_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  window.handleImportBackup = function (event) {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const res = PantryStore.importBackupJSON(ev.target.result);
        renderAll();
        scheduleBackgroundSync();
        alert(res.mode === "v1_migrated"
          ? "SmartPantry v1 backup imported cleanly into your family account!"
          : "Family backup restored successfully!");
      } catch (err) {
        alert("Backup import error: " + err.message);
      }
      event.target.value = "";
    };
    reader.readAsText(file);
  };

  window.submitAppIdeaFeedback = async function () {
    const cat = document.getElementById("fb-category").value;
    const rating = parseInt(document.getElementById("fb-rating").value, 10) || 5;
    const text = document.getElementById("fb-text").value.trim();
    if (!text) return alert("Please type a short suggestion or daily problem we can solve next!");

    const payload = await PantryAnalytics.track("feedback_submitted", {
      feedback_category: cat,
      feedback_text: text,
      rating: rating
    });

    document.getElementById("fb-text").value = "";
    alert(payload
      ? "Thank you! Your anonymous idea has been queued to guide future helpful family apps."
      : "Anonymous insights sharing is currently turned off in Privacy settings, so nothing was sent.");
  };

  window.toggleInsightsConsent = function () {
    const checked = document.getElementById("toggle-insights").checked;
    PantryStore.updateSettings({ share_anonymous_insights: checked });
    if (!checked) {
      PantryAnalytics.clearQueue();
    }
    scheduleBackgroundSync();
  };

  window.handleDeleteAccount = async function () {
    const isAdm = PantryStore.isAdmin();
    const msg = isAdm
      ? "Permanently delete this family pantry from this device (and Google Drive if connected)? This cannot be undone."
      : "Disconnect and remove SmartPantry data from this device?";
    if (!confirm(msg)) return;

    if (isAdm && DriveSync.isConfigured() && DriveSync.isSignedIn()) {
      await DriveSync.deleteDriveFile();
    }
    PantryStore.deleteAllLocalData();
    PantryAnalytics.clearQueue();
    location.reload();
  };
})();
