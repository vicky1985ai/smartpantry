/**
 * SmartPantry v2 Local-First Family Store
 *
 * Pure JavaScript data engine (no backend server required).
 * Stores family data in localStorage (or an injected adapter for testing)
 * and merges deterministically with a single JSON file in the Admin's Google Drive.
 */
(function (root) {
  const DATA_KEY = "smartpantry_v2_data";
  const SESSION_KEY = "smartpantry_v2_session";
  const DRIVE_META_KEY = "smartpantry_v2_drive_meta";
  const PROMPT_DISMISSED_KEY = "smartpantry_v2_order_prompt_at";
  const DAY_MS = 24 * 60 * 60 * 1000;

  const DEFAULT_CATEGORIES = [
    { id: "cat_grains", name: "Grains & Dals", icon: "🌾" },
    { id: "cat_oils", name: "Cooking Oils & Ghee", icon: "🛢️" },
    { id: "cat_spices", name: "Spices & Masalas", icon: "🌶️" },
    { id: "cat_dairy", name: "Dairy & Eggs", icon: "🥛" },
    { id: "cat_produce", name: "Vegetables & Fruits", icon: "🥦" },
    { id: "cat_snacks", name: "Snacks & Beverages", icon: "☕" },
    { id: "cat_cleaning", name: "Cleaning & Household", icon: "🧼" },
    { id: "cat_personal", name: "Personal Care", icon: "🧴" },
    { id: "cat_stationery", name: "Stationery", icon: "✏️" }
  ];

  const DEFAULT_LOCATIONS = [
    { id: "loc_kitchen", name: "Kitchen Pantry", icon: "🍲" },
    { id: "loc_fridge", name: "Fridge", icon: "❄️" },
    { id: "loc_freezer", name: "Freezer", icon: "🧊" },
    { id: "loc_study", name: "Study / Desk", icon: "📚" },
    { id: "loc_store", name: "Store Room", icon: "📦" },
    { id: "loc_bath", name: "Bathroom / Utility", icon: "🚿" },
    { id: "loc_pooja", name: "Pooja Room", icon: "🪔" },
    { id: "loc_medicine", name: "Medicine Box", icon: "💊" }
  ];

  const ENRICH_RULES = [
    { keys: ["atta", "flour", "besan", "maida", "suji", "rava", "dal", "rice", "basmati", "poha", "oats", "daliya", "rajma", "chole", "chana", "moong", "toor", "masoor", "urad"], cat: "Grains & Dals", unit: "kg", qty: 5, loc: "Kitchen Pantry" },
    { keys: ["oil", "mustard oil", "refined", "sunflower", "olive oil", "ghee", "vanaspati", "butter oil"], cat: "Cooking Oils & Ghee", unit: "L", qty: 1, loc: "Kitchen Pantry" },
    { keys: ["salt", "haldi", "turmeric", "mirch", "chilli", "jeera", "cumin", "dhania", "garam masala", "masala", "pepper", "elaichi", "cardamom", "hing", "mustard seeds", "rai", "saffron"], cat: "Spices & Masalas", unit: "g", qty: 100, loc: "Kitchen Pantry" },
    { keys: ["milk", "dahi", "curd", "yogurt", "paneer", "butter", "cheese", "egg", "eggs", "cream", "lassi", "chaas", "bread", "pav"], cat: "Dairy & Eggs", unit: "L", qty: 1, loc: "Fridge", specialUnit: { egg: "pcs", eggs: "pcs", bread: "pack", paneer: "g", butter: "g" } },
    { keys: ["onion", "potato", "aloo", "pyaz", "tomato", "tamatar", "palak", "spinach", "apple", "banana", "mango", "lemon", "ginger", "garlic", "mirchi", "carrot", "peas", "matar"], cat: "Vegetables & Fruits", unit: "kg", qty: 1, loc: "Fridge" },
    { keys: ["tea", "chai", "coffee", "sugar", "jaggery", "gud", "biscuit", "cookies", "namkeen", "chips", "juice", "chocolate", "noodles", "maggi", "pasta", "ketchup", "sauce", "honey"], cat: "Snacks & Beverages", unit: "pack", qty: 1, loc: "Kitchen Pantry" },
    { keys: ["detergent", "surf", "ariel", "tide", "vim", "dishwash", "harpic", "lizol", "phenyl", "colin", "sponge", "scrubber", "broom", "mop", "garbage bag", "foil", "tissue"], cat: "Cleaning & Household", unit: "L", qty: 1, loc: "Bathroom / Utility" },
    { keys: ["soap", "shampoo", "conditioner", "toothpaste", "colgate", "brush", "facewash", "cream", "lotion", "oil", "deodorant", "sanitizer", "handwash", "razor", "shaving"], cat: "Personal Care", unit: "pcs", qty: 1, loc: "Bathroom / Utility" },
    { keys: ["pen", "pencil", "notebook", "register", "paper", "a4", "eraser", "sharpener", "stapler", "glue", "tape", "marker", "highlighter", "file", "folder"], cat: "Stationery", unit: "pcs", qty: 1, loc: "Study / Desk" },
    { keys: ["paracetamol", "crocin", "dolo", "bandage", "dettol", "savlon", "thermometer", "tablet", "syrup", "medicine", "ors", "eno", "digene", "balm", "vicks"], cat: "Personal Care", unit: "strip", qty: 1, loc: "Medicine Box" },
    { keys: ["agarbatti", "dhoop", "camphor", "kapoor", "diya", "cotton wick", "batti", "kumkum", "chandan", "puja"], cat: "Cleaning & Household", unit: "pack", qty: 1, loc: "Pooja Room" }
  ];

  let memoryFallback = {};
  let storageAdapter = null;
  let idCounter = 0;

  function nowIso() {
    return new Date().toISOString();
  }

  function displayNow() {
    return new Date().toISOString().replace("T", " ").slice(0, 19);
  }

  function makeId(prefix) {
    idCounter += 1;
    const rand = Math.random().toString(36).slice(2, 8);
    return `${prefix}_${Date.now().toString(36)}_${idCounter}_${rand}`;
  }

  function makeAnonId() {
    const part1 = Math.random().toString(36).slice(2, 10);
    const part2 = Math.random().toString(36).slice(2, 6);
    return `fam_${part1}${part2}`;
  }

  function getStorage() {
    if (storageAdapter) return storageAdapter;
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
    return {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(memoryFallback, k) ? memoryFallback[k] : null),
      setItem: (k, v) => { memoryFallback[k] = String(v); },
      removeItem: (k) => { delete memoryFallback[k]; }
    };
  }

  function cloneDefaults(list, timestamp) {
    return list.map((entry) => ({
      id: entry.id,
      name: entry.name,
      icon: entry.icon,
      created_at: timestamp,
      updated_at: timestamp
    }));
  }

  function createEmptyFamilyData(profile) {
    const p = profile || {};
    const ts = nowIso();
    const familyId = makeId("family");
    const adminId = makeId("mem");
    const adminName = (p.name || "Admin").trim();
    const adminEmail = (p.email || "").trim().toLowerCase();

    return {
      schema_version: "2.0",
      updated_at: ts,
      family: {
        id: familyId,
        anon_id: makeAnonId(),
        name: (p.family_name || `${adminName}'s Family`).trim(),
        city: (p.city || "").trim(),
        state: (p.state || "").trim(),
        pincode: (p.pincode || "").trim(),
        household_size: Number(p.household_size) > 0 ? Number(p.household_size) : 2,
        diet_type: (p.diet_type || "Veg").trim(),
        admin_email: adminEmail,
        created_at: ts
      },
      members: [
        {
          id: adminId,
          name: adminName,
          relation: p.relation || "Self (Admin)",
          gender: p.gender || "Prefer not to say",
          age: p.age ? Number(p.age) : null,
          mobile: (p.mobile || "").trim(),
          email: adminEmail,
          role: "admin",
          drive_permission_id: null,
          added_at: ts,
          updated_at: ts,
          active: true
        }
      ],
      categories: cloneDefaults(DEFAULT_CATEGORIES, ts),
      locations: cloneDefaults(DEFAULT_LOCATIONS, ts),
      inventory: [],
      shopping_list: [],
      price_history: [],
      synced_orders: [],
      activity_log: [
        {
          id: makeId("act"),
          user_name: adminName,
          action_type: "family_created",
          description: `${adminName} created '${(p.family_name || adminName + "'s Family").trim()}' pantry account.`,
          created_at: displayNow(),
          updated_at: ts
        }
      ],
      deleted_ids: {
        inventory: {},
        shopping_list: {},
        members: {}
      },
      group_alerts: {},
      settings: {
        share_anonymous_insights: p.share_anonymous_insights !== false,
        consent_accepted_at: ts
      }
    };
  }

  function init(customStorage) {
    storageAdapter = customStorage || null;
    if (!customStorage && typeof window === "undefined") {
      memoryFallback = {};
    }
    return this;
  }

  function load() {
    const raw = getStorage().getItem(DATA_KEY);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed.deleted_ids) parsed.deleted_ids = { inventory: {}, shopping_list: {}, members: {} };
      if (!parsed.settings) parsed.settings = { share_anonymous_insights: true, consent_accepted_at: null };
      if (!parsed.locations || parsed.locations.length === 0) parsed.locations = cloneDefaults(DEFAULT_LOCATIONS, nowIso());
      if (!parsed.categories || parsed.categories.length === 0) parsed.categories = cloneDefaults(DEFAULT_CATEGORIES, nowIso());
      if (!Array.isArray(parsed.synced_orders)) parsed.synced_orders = [];
      if (!parsed.group_alerts || typeof parsed.group_alerts !== "object") parsed.group_alerts = {};
      return parsed;
    } catch (e) {
      return null;
    }
  }

  function save(data) {
    if (!data) return null;
    data.updated_at = nowIso();
    if (Array.isArray(data.activity_log) && data.activity_log.length > 100) {
      data.activity_log = data.activity_log.slice(0, 100);
    }
    getStorage().setItem(DATA_KEY, JSON.stringify(data));
    return data;
  }

  function getSession() {
    const raw = getStorage().getItem(SESSION_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }

  function setSession(sessionObj) {
    getStorage().setItem(SESSION_KEY, JSON.stringify(sessionObj));
    return sessionObj;
  }

  function clearSession() {
    getStorage().removeItem(SESSION_KEY);
  }

  function getDriveMeta() {
    const raw = getStorage().getItem(DRIVE_META_KEY);
    if (!raw) return {};
    try {
      return JSON.parse(raw);
    } catch (e) {
      return {};
    }
  }

  function setDriveMeta(meta) {
    const merged = Object.assign({}, getDriveMeta(), meta || {});
    getStorage().setItem(DRIVE_META_KEY, JSON.stringify(merged));
    return merged;
  }

  function appendActivity(data, userName, actionType, description) {
    if (!Array.isArray(data.activity_log)) data.activity_log = [];
    data.activity_log.unshift({
      id: makeId("act"),
      user_name: userName || "Member",
      action_type: actionType,
      description: description,
      created_at: displayNow(),
      updated_at: nowIso()
    });
    if (data.activity_log.length > 100) {
      data.activity_log = data.activity_log.slice(0, 100);
    }
  }

  function createFamilyAccount(regData) {
    const data = createEmptyFamilyData(regData);
    save(data);
    const admin = data.members[0];
    setSession({
      member_id: admin.id,
      email: admin.email,
      name: admin.name,
      role: "admin",
      login_mode: regData.login_mode || "local",
      logged_in_at: nowIso()
    });
    return { data, member: admin };
  }

  function joinSharedFamily(remoteData, googleUser) {
    if (!remoteData || !remoteData.family) {
      throw new Error("Invalid SmartPantry family file selected.");
    }
    const gEmail = ((googleUser && googleUser.email) || "").trim().toLowerCase();
    const gName = ((googleUser && googleUser.name) || gEmail.split("@")[0] || "Family Member").trim();
    const ts = nowIso();

    let member = (remoteData.members || []).find(
      (m) => m.active !== false && m.email && m.email.toLowerCase() === gEmail
    );

    if (!member) {
      const isAdminEmail = remoteData.family.admin_email && remoteData.family.admin_email.toLowerCase() === gEmail;
      member = {
        id: makeId("mem"),
        name: gName,
        relation: isAdminEmail ? "Self (Admin)" : "Family Member",
        gender: "Prefer not to say",
        age: null,
        mobile: "",
        email: gEmail,
        role: isAdminEmail ? "admin" : "member",
        drive_permission_id: null,
        added_at: ts,
        updated_at: ts,
        active: true
      };
      remoteData.members = remoteData.members || [];
      remoteData.members.push(member);
      appendActivity(remoteData, gName, "member_joined", `${gName} connected to '${remoteData.family.name}' via Google Drive.`);
    }

    save(remoteData);
    setSession({
      member_id: member.id,
      email: member.email,
      name: member.name,
      role: member.role,
      login_mode: "google",
      logged_in_at: ts
    });
    return { data: remoteData, member };
  }

  function getCurrentMember() {
    const data = load();
    if (!data || !Array.isArray(data.members) || data.members.length === 0) return null;
    const sess = getSession();
    if (sess && sess.member_id) {
      const found = data.members.find((m) => String(m.id) === String(sess.member_id) && m.active !== false);
      if (found) return found;
    }
    if (sess && sess.email) {
      const byEmail = data.members.find(
        (m) => m.email && m.email.toLowerCase() === sess.email.toLowerCase() && m.active !== false
      );
      if (byEmail) return byEmail;
    }
    return data.members.find((m) => m.active !== false) || null;
  }

  function getCurrentUserName() {
    const m = getCurrentMember();
    return m ? m.name : "Family Member";
  }

  function isAdmin() {
    const m = getCurrentMember();
    return Boolean(m && m.role === "admin");
  }

  function requireData() {
    const data = load();
    if (!data) throw new Error("No family account initialized.");
    return data;
  }

  function requireAdmin() {
    if (!isAdmin()) {
      throw new Error("Only the Family Admin can add or remove users.");
    }
  }

  function addMember(memberData) {
    requireAdmin();
    const data = requireData();
    const ts = nowIso();
    const name = (memberData.name || "").trim();
    const email = (memberData.email || "").trim().toLowerCase();
    if (!name) throw new Error("Member name is required.");

    if (email) {
      const exists = data.members.find((m) => m.active !== false && m.email && m.email.toLowerCase() === email);
      if (exists) throw new Error("A family member with this Gmail is already added.");
    }

    const member = {
      id: makeId("mem"),
      name: name,
      relation: (memberData.relation || "Family Member").trim(),
      gender: memberData.gender || "Prefer not to say",
      age: memberData.age ? Number(memberData.age) : null,
      mobile: (memberData.mobile || "").trim(),
      email: email,
      role: "member",
      drive_permission_id: memberData.drive_permission_id || null,
      added_at: ts,
      updated_at: ts,
      active: true
    };
    data.members.push(member);
    appendActivity(data, getCurrentUserName(), "member_added", `${getCurrentUserName()} added ${member.name} (${member.relation}) to family.`);
    save(data);
    return member;
  }

  function updateMemberPermission(memberId, permissionId) {
    requireAdmin();
    const data = requireData();
    const m = data.members.find((x) => String(x.id) === String(memberId));
    if (m) {
      m.drive_permission_id = permissionId || null;
      m.updated_at = nowIso();
      save(data);
    }
    return m;
  }

  function removeMember(memberId) {
    requireAdmin();
    const data = requireData();
    const idx = data.members.findIndex((m) => String(m.id) === String(memberId));
    if (idx === -1) throw new Error("Member not found.");
    const target = data.members[idx];
    if (target.role === "admin") {
      throw new Error("Family Admin cannot be removed.");
    }
    data.members.splice(idx, 1);
    data.deleted_ids.members[String(target.id)] = nowIso();
    appendActivity(data, getCurrentUserName(), "member_removed", `${getCurrentUserName()} removed ${target.name} from family.`);
    save(data);
    return target;
  }

  function addCategory(name, icon) {
    const data = requireData();
    const cleanName = (name || "").trim();
    if (!cleanName) throw new Error("Category name cannot be empty.");
    const existing = data.categories.find((c) => c.name.toLowerCase() === cleanName.toLowerCase());
    if (existing) return existing;
    const ts = nowIso();
    const cat = { id: makeId("cat"), name: cleanName, icon: (icon || "📦").trim() || "📦", created_at: ts, updated_at: ts };
    data.categories.push(cat);
    save(data);
    return cat;
  }

  function addLocation(name, icon) {
    const data = requireData();
    const cleanName = (name || "").trim();
    if (!cleanName) throw new Error("Location name cannot be empty.");
    const existing = data.locations.find((l) => l.name.toLowerCase() === cleanName.toLowerCase());
    if (existing) return existing;
    const ts = nowIso();
    const loc = { id: makeId("loc"), name: cleanName, icon: (icon || "📍").trim() || "📍", created_at: ts, updated_at: ts };
    data.locations.push(loc);
    save(data);
    return loc;
  }

  function findCheapestPrice(data, itemName) {
    const term = (itemName || "").trim().toLowerCase();
    if (!term) return { store: null, price: null };
    const matches = (data.price_history || []).filter(
      (p) => p.item_name && (p.item_name.toLowerCase() === term || p.item_name.toLowerCase().includes(term))
    );
    if (matches.length === 0) return { store: null, price: null };
    matches.sort((a, b) => (Number(a.unit_price) || 999999) - (Number(b.unit_price) || 999999));
    return { store: matches[0].store_name, price: matches[0].price_paid };
  }

  function ensureAutoShoppingForStarredItem(data, item, actorLabel) {
    const isStarred = Boolean(item.preferred_brand && item.preferred_brand.trim());
    if (!isStarred || !["low", "out_of_stock"].includes(item.status)) return null;
    const existing = data.shopping_list.find(
      (s) => Number(s.is_bought) === 0 && (String(s.inventory_id) === String(item.id) || s.item_name.toLowerCase() === item.name.toLowerCase())
    );
    if (existing) return existing;
    const cheapest = findCheapestPrice(data, item.name);
    const lStore = cheapest.store || item.last_bought_store || null;
    const lPrice = cheapest.price || item.last_bought_price || null;
    const ts = nowIso();
    const shopEntry = {
      id: makeId("shop"),
      inventory_id: item.id,
      item_name: item.name,
      preferred_brand: item.preferred_brand,
      quantity_needed: item.min_threshold || 1,
      unit: item.unit || "kg",
      category: item.category || "Other",
      store_recommendation: lStore ? `Buy from ${lStore}` : "",
      lowest_price: lPrice,
      lowest_store: lStore,
      is_bought: 0,
      added_by: actorLabel || `${getCurrentUserName()} (⭐ Auto)`,
      created_at: ts,
      updated_at: ts
    };
    data.shopping_list.unshift(shopEntry);
    return shopEntry;
  }

  function addInventoryItem(itemData) {
    const data = requireData();
    const name = (itemData.name || "").trim();
    if (!name) throw new Error("Item name is required.");
    const category = (itemData.category || "Other").trim();
    const location = (itemData.storage_location || "Kitchen Pantry").trim();
    const userName = (itemData.updated_by || getCurrentUserName()).trim();
    const ts = nowIso();

    if (category && !data.categories.find((c) => c.name.toLowerCase() === category.toLowerCase())) {
      data.categories.push({ id: makeId("cat"), name: category, icon: "📦", created_at: ts, updated_at: ts });
    }
    if (location && !data.locations.find((l) => l.name.toLowerCase() === location.toLowerCase())) {
      data.locations.push({ id: makeId("loc"), name: location, icon: "📍", created_at: ts, updated_at: ts });
    }

    const unit = normalizeUnit(itemData.unit || "kg");
    const explicitGroup = String(itemData.item_group || "").trim();
    const norm = normalizeGroceryItem(name, itemData.brand || "");
    const itemGroup = explicitGroup || norm.canonical_name || name;
    const explicitRate = Number(itemData.rate_per_std_unit);
    const stdUnitDefault = unit === "g" ? "kg" : (unit === "ml" ? "L" : unit);
    const stdUnit = normalizeUnit(itemData.std_unit || stdUnitDefault);
    let ratePerStd = Number.isFinite(explicitRate) && explicitRate > 0 ? Math.round(explicitRate * 100) / 100 : null;
    if (!ratePerStd && Number(itemData.last_bought_price) > 0 && Number(itemData.quantity) > 0) {
      ratePerStd = computeStandardUnitPrice(itemData.last_bought_price, itemData.quantity, unit).unit_price;
    }

    const newItem = {
      id: makeId("inv"),
      name: name,
      item_group: itemGroup,
      category: category,
      brand: (itemData.brand || "").trim(),
      preferred_brand: (itemData.preferred_brand || "").trim(),
      brand_reason: (itemData.brand_reason || "").trim(),
      quantity: itemData.quantity !== undefined ? Number(itemData.quantity) : 1.0,
      unit: unit,
      status: itemData.status || "in_stock",
      min_threshold: itemData.min_threshold !== undefined && !isNaN(Number(itemData.min_threshold)) ? Number(itemData.min_threshold) : 1.0,
      storage_location: location,
      rate_per_std_unit: ratePerStd,
      std_unit: stdUnit,
      last_bought_price: itemData.last_bought_price || null,
      last_bought_store: itemData.last_bought_store || null,
      last_bought_date: itemData.last_bought_date || null,
      updated_by: userName,
      updated_at: ts
    };
    data.inventory.push(newItem);
    syncGroupShoppingStatus(data, itemGroup, `${userName} (⭐ Staple)`);
    appendActivity(data, userName, "inventory_add", `Added '${newItem.name}' (${newItem.quantity} ${newItem.unit}) to ${newItem.storage_location}.`);
    save(data);
    return newItem;
  }

  function updateInventoryItem(id, updates) {
    const data = requireData();
    const item = data.inventory.find((x) => String(x.id) === String(id));
    if (!item) throw new Error("Item not found.");
    const ts = nowIso();
    const userName = (updates.updated_by || getCurrentUserName()).trim();

    if (updates.category) {
      const cName = updates.category.trim();
      if (!data.categories.find((c) => c.name.toLowerCase() === cName.toLowerCase())) {
        data.categories.push({ id: makeId("cat"), name: cName, icon: "📦", created_at: ts, updated_at: ts });
      }
      updates.category = cName;
    }
    if (updates.storage_location) {
      const lName = updates.storage_location.trim();
      if (!data.locations.find((l) => l.name.toLowerCase() === lName.toLowerCase())) {
        data.locations.push({ id: makeId("loc"), name: lName, icon: "📍", created_at: ts, updated_at: ts });
      }
      updates.storage_location = lName;
    }

    const editable = [
      "name", "item_group", "category", "brand", "preferred_brand", "brand_reason",
      "quantity", "unit", "status", "min_threshold", "storage_location",
      "rate_per_std_unit", "std_unit",
      "last_bought_price", "last_bought_store", "last_bought_date"
    ];
    editable.forEach((field) => {
      if (updates[field] !== undefined) {
        item[field] = updates[field];
      }
    });
    if (updates.unit) {
      item.unit = normalizeUnit(updates.unit);
      if (!updates.std_unit) {
        item.std_unit = item.unit === "g" ? "kg" : (item.unit === "ml" ? "L" : item.unit);
      }
    }
    if (updates.item_group !== undefined) {
      const gTrim = String(updates.item_group || "").trim();
      item.item_group = gTrim || normalizeGroceryItem(item.name, item.brand || "").canonical_name || item.name;
    }
    item.updated_by = userName;
    item.updated_at = ts;

    // Sync active shopping list entries
    data.shopping_list.forEach((s) => {
      if (Number(s.is_bought) === 0 && String(s.inventory_id) === String(item.id)) {
        if (updates.name) s.item_name = item.name;
        if (updates.preferred_brand !== undefined) s.preferred_brand = item.preferred_brand;
        if (updates.unit) s.unit = item.unit;
        if (updates.category) s.category = item.category;
        s.updated_at = ts;
      }
    });

    syncGroupShoppingStatus(data, getItemGroupName(item), `${userName} (⭐ Auto)`);
    appendActivity(data, userName, "inventory_update", `${userName} updated '${item.name}'.`);
    save(data);
    return item;
  }

  function deleteInventoryItem(id) {
    const data = requireData();
    const idx = data.inventory.findIndex((x) => String(x.id) === String(id));
    if (idx === -1) return false;
    const item = data.inventory[idx];
    const ts = nowIso();
    const userName = getCurrentUserName();

    data.inventory.splice(idx, 1);
    data.deleted_ids.inventory[String(item.id)] = ts;

    data.shopping_list = data.shopping_list.filter((s) => {
      const match = String(s.inventory_id) === String(item.id) || s.item_name.toLowerCase() === item.name.toLowerCase();
      if (match) data.deleted_ids.shopping_list[String(s.id)] = ts;
      return !match;
    });

    appendActivity(data, userName, "inventory_delete", `${userName} deleted '${item.name}' from pantry.`);
    save(data);
    return true;
  }

  function consumeItem(id, action, amount) {
    const data = requireData();
    const item = data.inventory.find((x) => String(x.id) === String(id));
    if (!item) throw new Error("Item not found.");
    const amt = amount !== undefined ? Number(amount) : 1.0;
    const userName = getCurrentUserName();
    const ts = nowIso();
    let newQty = Number(item.quantity) || 0;
    let newStatus = item.status || "in_stock";
    let desc = "";

    if (action === "increment") {
      newQty = Math.round((newQty + amt) * 100) / 100;
      if (newQty > (Number(item.min_threshold) || 0)) newStatus = "in_stock";
      desc = `${userName} increased '${item.name}' by +${amt} ${item.unit} (Now ${newQty} ${item.unit}).`;
    } else if (action === "decrement") {
      newQty = Math.max(0, Math.round((newQty - amt) * 100) / 100);
      if (newQty === 0) newStatus = "out_of_stock";
      else if (newQty <= (Number(item.min_threshold) || 0)) newStatus = "low";
      else newStatus = "in_stock";
      desc = `${userName} used ${amt} ${item.unit} of '${item.name}' (Now ${newQty} ${item.unit}).`;
    } else if (action === "mark_low") {
      newStatus = "low";
      newQty = Math.min(newQty, Number(item.min_threshold) || 1);
      desc = `${userName} marked '${item.name}' as LOW stock.`;
    } else if (action === "mark_out") {
      newStatus = "out_of_stock";
      newQty = 0;
      desc = `${userName} marked '${item.name}' as EMPTY.`;
    } else {
      throw new Error("Invalid consume action.");
    }

    item.quantity = newQty;
    item.status = newStatus;
    item.updated_by = userName;
    item.updated_at = ts;

    syncGroupShoppingStatus(data, getItemGroupName(item), `${userName} (⭐ Auto)`);
    appendActivity(data, userName, "consumed", desc);
    save(data);
    return item;
  }

  function starBrand(id, preferredBrand, brandReason) {
    const data = requireData();
    const item = data.inventory.find((x) => String(x.id) === String(id));
    if (!item) throw new Error("Item not found.");
    const pref = (preferredBrand || "").trim();
    if (!pref || pref.toUpperCase() === "UNSTAR") {
      return unstarBrand(id);
    }
    const ts = nowIso();
    const userName = getCurrentUserName();
    item.preferred_brand = pref;
    item.brand_reason = (brandReason || "").trim();
    item.updated_by = userName;
    item.updated_at = ts;

    data.shopping_list.forEach((s) => {
      if (Number(s.is_bought) === 0 && (String(s.inventory_id) === String(item.id) || s.item_name.toLowerCase() === item.name.toLowerCase())) {
        s.preferred_brand = pref;
        s.updated_at = ts;
      }
    });

    ensureAutoShoppingForStarredItem(data, item, `${userName} (⭐ Starred)`);
    appendActivity(data, userName, "star_brand", `${userName} set preferred brand for '${item.name}' to ⭐ ${pref}.`);
    save(data);
    return { item, action: "starred" };
  }

  function unstarBrand(id) {
    const data = requireData();
    const item = data.inventory.find((x) => String(x.id) === String(id));
    if (!item) throw new Error("Item not found.");
    const ts = nowIso();
    const userName = getCurrentUserName();
    item.preferred_brand = "";
    item.brand_reason = "";
    item.updated_by = userName;
    item.updated_at = ts;

    // Remove auto-added starred shopping entry if unstarred so non-starred items return to Empty & Low picker
    data.shopping_list = data.shopping_list.filter((s) => {
      const isAutoForItem = Number(s.is_bought) === 0 &&
        (String(s.inventory_id) === String(item.id) || s.item_name.toLowerCase() === item.name.toLowerCase()) &&
        (s.added_by || "").includes("⭐");
      if (isAutoForItem) data.deleted_ids.shopping_list[String(s.id)] = ts;
      return !isAutoForItem;
    });

    appendActivity(data, userName, "unstar_brand", `${userName} removed star mark ⭐ from '${item.name}'.`);
    save(data);
    return { item, action: "unstarred" };
  }

  function getEmptyAndLowPickerItems() {
    const data = load();
    if (!data) return [];
    const activeShopNames = new Set(
      data.shopping_list.filter((s) => Number(s.is_bought) === 0).map((s) => s.item_name.toLowerCase())
    );
    const activeShopIds = new Set(
      data.shopping_list.filter((s) => Number(s.is_bought) === 0 && s.inventory_id).map((s) => String(s.inventory_id))
    );
    const groups = buildClubbedGroupsFromData(data);
    return groups
      .filter((g) => {
        if (!["low", "out_of_stock"].includes(g.group_status)) return false;
        const groupInList = activeShopNames.has(g.group_key);
        const anyLotInList = g.lots.some((lt) => activeShopIds.has(String(lt.id)) || activeShopNames.has((lt.name || "").toLowerCase()));
        return !groupInList && !anyLotInList;
      })
      .map((g) => {
        const rep = g.preferred_lot || g.primary_lot;
        return {
          id: rep.id,
          name: g.group_name,
          item_group: g.group_name,
          category: g.category,
          storage_location: g.storage_location,
          quantity: g.total_qty,
          unit: g.display_unit,
          status: g.group_status,
          brand_count: g.lots.length,
          preferred_brand: g.preferred_brand || ""
        };
      })
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === "out_of_stock" ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }

  function getShoppingList() {
    const data = load();
    if (!data) return [];
    return data.shopping_list
      .filter((s) => Number(s.is_bought) === 0)
      .map((s) => {
        const cheapest = findCheapestPrice(data, s.item_name);
        return Object.assign({}, s, {
          lowest_store: cheapest.store || s.lowest_store || null,
          lowest_price: cheapest.price || s.lowest_price || null
        });
      });
  }

  function addShoppingFromInventory(invId) {
    const data = requireData();
    const item = data.inventory.find((x) => String(x.id) === String(invId));
    if (!item) throw new Error("Inventory item not found.");
    const existing = data.shopping_list.find(
      (s) => Number(s.is_bought) === 0 && (String(s.inventory_id) === String(invId) || s.item_name.toLowerCase() === item.name.toLowerCase())
    );
    if (existing) return existing;
    const cheapest = findCheapestPrice(data, item.name);
    const lStore = cheapest.store || item.last_bought_store || null;
    const lPrice = cheapest.price || item.last_bought_price || null;
    const ts = nowIso();
    const userName = getCurrentUserName();
    const entry = {
      id: makeId("shop"),
      inventory_id: item.id,
      item_name: item.name,
      preferred_brand: item.preferred_brand || "",
      quantity_needed: item.min_threshold || 1,
      unit: item.unit || "kg",
      category: item.category || "Other",
      store_recommendation: lStore ? `Buy from ${lStore}` : "",
      lowest_price: lPrice,
      lowest_store: lStore,
      is_bought: 0,
      added_by: userName,
      created_at: ts,
      updated_at: ts
    };
    data.shopping_list.unshift(entry);
    appendActivity(data, userName, "shopping_add", `${userName} added '${item.name}' from pantry to shopping list.`);
    save(data);
    return entry;
  }

  function addCustomShoppingItem(itemData) {
    const data = requireData();
    const name = (itemData.item_name || "").trim();
    if (!name) throw new Error("Item name is required.");
    const cheapest = findCheapestPrice(data, name);
    const ts = nowIso();
    const userName = (itemData.added_by || getCurrentUserName()).trim();
    const entry = {
      id: makeId("shop"),
      inventory_id: itemData.inventory_id || null,
      item_name: name,
      preferred_brand: (itemData.preferred_brand || "").trim(),
      quantity_needed: Number(itemData.quantity_needed) || 1,
      unit: itemData.unit || "pack",
      category: itemData.category || "Other",
      store_recommendation: cheapest.store ? `Buy from ${cheapest.store}` : "",
      lowest_price: cheapest.price || null,
      lowest_store: cheapest.store || null,
      is_bought: 0,
      added_by: userName,
      created_at: ts,
      updated_at: ts
    };
    data.shopping_list.unshift(entry);
    appendActivity(data, userName, "shopping_add", `${userName} added '${name}' to shopping list.`);
    save(data);
    return entry;
  }

  function toggleShoppingBought(shopId) {
    const data = requireData();
    const shopItem = data.shopping_list.find((s) => String(s.id) === String(shopId));
    if (!shopItem) throw new Error("Shopping item not found.");
    const ts = nowIso();
    const userName = getCurrentUserName();
    shopItem.is_bought = 1;
    shopItem.updated_at = ts;

    const matchInv = shopItem.inventory_id
      ? data.inventory.find((x) => String(x.id) === String(shopItem.inventory_id))
      : data.inventory.find((x) => x.name.toLowerCase() === shopItem.item_name.toLowerCase());

    if (matchInv) {
      matchInv.quantity = Math.round(((Number(matchInv.quantity) || 0) + (Number(shopItem.quantity_needed) || 1)) * 100) / 100;
      matchInv.status = "in_stock";
      matchInv.updated_by = userName;
      matchInv.updated_at = ts;
    }

    appendActivity(data, userName, "shopping_bought", `${userName} purchased '${shopItem.item_name}' → restocked in pantry.`);
    save(data);
    return shopItem;
  }

  function deleteShoppingItem(shopId) {
    const data = requireData();
    const idx = data.shopping_list.findIndex((s) => String(s.id) === String(shopId));
    if (idx === -1) return false;
    data.shopping_list.splice(idx, 1);
    data.deleted_ids.shopping_list[String(shopId)] = nowIso();
    save(data);
    return true;
  }

  function fnv1aHex(str, seed) {
    let h = seed >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return ("00000000" + h.toString(16)).slice(-8);
  }

  function computeOrderFingerprint(orderInfo) {
    const o = orderInfo || {};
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

  function findDuplicateSyncedOrder(orderInfo) {
    const data = load();
    if (!data || !Array.isArray(data.synced_orders) || data.synced_orders.length === 0) return null;
    const o = orderInfo || {};
    const orderId = String(o.order_id || "").trim().toUpperCase();
    const fingerprint = o.fingerprint || computeOrderFingerprint(o);

    return data.synced_orders.find((rec) => {
      if (!rec) return false;
      const recId = String(rec.order_id || "").trim().toUpperCase();
      if (orderId && recId && orderId === recId) return true;
      if (fingerprint && rec.fingerprint && fingerprint === rec.fingerprint) return true;
      return false;
    }) || null;
  }

  function getSyncedOrders() {
    const data = load();
    if (!data || !Array.isArray(data.synced_orders)) return [];
    return data.synced_orders.slice().sort((a, b) => String(b.synced_at || "").localeCompare(String(a.synced_at || "")));
  }

  function shouldShowDailyOrderPrompt() {
    const raw = getStorage().getItem(PROMPT_DISMISSED_KEY);
    if (!raw) return true;
    const ts = Number(raw);
    if (!Number.isFinite(ts) || ts <= 0) return true;
    return (Date.now() - ts) >= DAY_MS;
  }

  function markDailyOrderPromptHandled() {
    getStorage().setItem(PROMPT_DISMISSED_KEY, String(Date.now()));
  }

  const BRAND_PATTERNS = [
    { name: "Tata Sampann", regex: /\btata\s*sampann\b/i },
    { name: "Mother Dairy", regex: /\bmother\s*dairy\b|^md\s+/i },
    { name: "Aanchal Dairy", regex: /\baanchal(?:\s*dairy)?\b|^ad\s+(?=(?:paneer|ghee|milk|curd|dahi|butter|lassi|chaas))/i },
    { name: "Brooke Bond", regex: /\bbrooke\s*bond\b/i },
    { name: "Red Label", regex: /\b(?:red\s*label|rdlbl)\b/i },
    { name: "Taj Mahal", regex: /\btaj\s*mahal\b/i },
    { name: "Best Farms", regex: /\bbest\s*farms?\b/i },
    { name: "Good Life", regex: /\b(?:good\s*life|good\s*lf)\b|^gl\s+(?=[a-z])/i },
    { name: "Del Monte", regex: /\b(?:del\s*monte|dlmnt)\b/i },
    { name: "Weikfield", regex: /\b(?:weikfield|wkfld)\b/i },
    { name: "Aashirvaad", regex: /\b(?:aashirvaad|ashud|ashirvad)\b/i },
    { name: "Patanjali", regex: /\b(?:patanjali|ptj)\b/i },
    { name: "Mr Muscle", regex: /\b(?:mr\.?\s*muscle|mr\.?\s*mscle)\b/i },
    { name: "Surf Excel", regex: /\bsurf\s*excel\b/i },
    { name: "India Gate", regex: /\bindia\s*gate\b/i },
    { name: "Organic Tattva", regex: /\borganic\s*tattva\b/i },
    { name: "24 Mantra", regex: /\b24\s*mantra\b/i },
    { name: "BB Royal", regex: /\bbb\s*royal\b/i },
    { name: "BB Popular", regex: /\bbb\s*popular\b/i },
    { name: "Lifegood", regex: /\blifegood\b/i },
    { name: "Tata", regex: /\btata\b/i },
    { name: "Fortune", regex: /\bfortune\b/i },
    { name: "Dhara", regex: /\bdhara\b/i },
    { name: "Saffola", regex: /\bsaffola\b/i },
    { name: "Amul", regex: /\bamul\b/i },
    { name: "Kissan", regex: /\bkissan\b/i },
    { name: "Colgate", regex: /\bcolgate\b|^col\s+(?=[a-z])/i },
    { name: "Odonil", regex: /\b(?:odonil|odnl)\b/i },
    { name: "Wipro", regex: /\bwipro\b/i },
    { name: "Harpic", regex: /\bharpic\b/i },
    { name: "Ariel", regex: /\bariel\b/i },
    { name: "Tide", regex: /\btide\b/i },
    { name: "Vim", regex: /\bvim\b/i },
    { name: "Dettol", regex: /\bdettol\b/i },
    { name: "Savlon", regex: /\bsavlon\b/i },
    { name: "Dabur", regex: /\bdabur\b/i },
    { name: "Himalaya", regex: /\bhimalaya\b/i },
    { name: "Haldiram", regex: /\bhaldiram(?:'s|s)?\b/i },
    { name: "Britannia", regex: /\bbritannia\b/i },
    { name: "Parle", regex: /\bparle\b/i },
    { name: "Maggi", regex: /\bmaggi\b/i },
    { name: "Nestle", regex: /\bnestle\b/i },
    { name: "Daawat", regex: /\bdaawat\b/i },
    { name: "Kohinoor", regex: /\bkohinoor\b/i },
    { name: "MDH", regex: /\bmdh\b/i },
    { name: "Everest", regex: /\beverest\b/i },
    { name: "Catch", regex: /\bcatch\b/i },
    { name: "Fresho", regex: /\bfresho\b/i },
    { name: "Safal", regex: /\bsafal\b/i },
    { name: "Classmate", regex: /\bclassmate\b/i },
    { name: "Cello", regex: /\bcello\b/i },
    { name: "Gala", regex: /\bgala\b/i },
    { name: "Sterling", regex: /\bsterling\b/i },
    { name: "Ulhaas", regex: /\bulhaas\b/i },
    { name: "Gsons", regex: /\bgsons\b/i },
    { name: "Taina", regex: /\btaina\b/i }
  ];

  const CANONICAL_STAPLE_RULES = [
    { regex: /\b(arhar|toor|tur)\b/i, name: "Arhar / Toor Dal", cat: "Grains & Dals", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /(maso|masoor).*(whl|whole|blk|black|sabut)|(sabut|whole|black).*(maso|masoor)/i, name: "Masoor Dal (Whole)", cat: "Grains & Dals", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\b(masoor|maso)\b/i, name: "Masoor Dal", cat: "Grains & Dals", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\b(moong|mung)\b/i, name: "Moong Dal", cat: "Grains & Dals", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\bchana\s*dal\b/i, name: "Chana Dal", cat: "Grains & Dals", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\burad\b/i, name: "Urad Dal", cat: "Grains & Dals", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\brajma\b/i, name: "Rajma", cat: "Grains & Dals", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\b(chole|kabuli\s*chana)\b/i, name: "Kabuli Chana (Chole)", cat: "Grains & Dals", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /(w\s*wht\s*atta|whole\s*wheat\s*atta|wheat\s*flour|\batta\b)/i, name: "Whole Wheat Atta", cat: "Grains & Dals", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\bbasmati\b/i, name: "Basmati Rice", cat: "Grains & Dals", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\bpoha\b/i, name: "Poha", cat: "Grains & Dals", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\b(suji|sooji|rava)\b/i, name: "Suji / Rava", cat: "Grains & Dals", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\bbesan\b/i, name: "Besan", cat: "Grains & Dals", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\b(iod(?:ised|ized)?\s*salt|\bsalt\b|\bnamak\b)/i, name: "Salt", cat: "Spices & Masalas", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\b(sugar|sgr|chini)\b/i, name: "Sugar", cat: "Snacks & Beverages", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\b(jaggery|jgry|gud|gur)\b/i, name: "Jaggery (Gud)", cat: "Snacks & Beverages", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /(mustard\s*oil|kachi\s*ghani|oil\s*kachi|sarson)/i, name: "Mustard Oil", cat: "Cooking Oils & Ghee", unit: "L", loc: "Kitchen Pantry" },
    { regex: /\bghee\b/i, name: "Ghee", cat: "Cooking Oils & Ghee", unit: "L", loc: "Kitchen Pantry" },
    { regex: /\bpaneer\b/i, name: "Paneer", cat: "Dairy & Eggs", unit: "kg", loc: "Fridge" },
    { regex: /\b(curd|dahi|yogurt|nutrifit|nutrifii)\b/i, name: "Curd / Dahi", cat: "Dairy & Eggs", unit: "kg", loc: "Fridge" },
    { regex: /\b(milk|doodh)\b/i, name: "Milk", cat: "Dairy & Eggs", unit: "L", loc: "Fridge" },
    { regex: /\beggs?\b/i, name: "Eggs", cat: "Dairy & Eggs", unit: "pcs", loc: "Fridge" },
    { regex: /\b(leaf\s*tea|tea\s*leaves|\btea\b|\bchai\b)/i, name: "Tea Leaves", cat: "Snacks & Beverages", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\b(tomato\s*kp|tomato\s*ketchup|ketchup)\b/i, name: "Tomato Ketchup", cat: "Snacks & Beverages", unit: "kg", loc: "Fridge" },
    { regex: /\b(mix(?:ed)?\s*jam|fruit\s*jam|\bjam\b)/i, name: "Mixed Fruit Jam", cat: "Snacks & Beverages", unit: "kg", loc: "Fridge" },
    { regex: /\bmacaroni\b/i, name: "Macaroni", cat: "Snacks & Beverages", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\b(w320|w240|cashew|kaju)\b/i, name: "Cashew (Kaju)", cat: "Snacks & Beverages", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\b(peanuts?|moongfali|groundnut)(?=\b|\d)/i, name: "Raw Peanuts", cat: "Snacks & Beverages", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\b(phool\s*makhana|makhana)\b/i, name: "Phool Makhana", cat: "Snacks & Beverages", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\b(green\s*peas|matar)\b/i, name: "Green Peas", cat: "Vegetables & Fruits", unit: "kg", loc: "Fridge" },
    { regex: /\b(garlic|lahsun)\b/i, name: "Garlic", cat: "Vegetables & Fruits", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\b(onion|pyaz)\b/i, name: "Onion", cat: "Vegetables & Fruits", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\b(tomato|tamatar)\b/i, name: "Tomato", cat: "Vegetables & Fruits", unit: "kg", loc: "Fridge" },
    { regex: /\b(potato|aloo)\b/i, name: "Potato", cat: "Vegetables & Fruits", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\b(gooseberry|amla)\b/i, name: "Amla (Gooseberry)", cat: "Vegetables & Fruits", unit: "kg", loc: "Fridge" },
    { regex: /\b(lemon|nimbu)\b/i, name: "Lemon", cat: "Vegetables & Fruits", unit: "kg", loc: "Fridge" },
    { regex: /\b(cucumber|keera|kheera)\b/i, name: "Cucumber", cat: "Vegetables & Fruits", unit: "kg", loc: "Fridge" },
    { regex: /\b(cauliflower|gobhi)\b/i, name: "Cauliflower", cat: "Vegetables & Fruits", unit: "kg", loc: "Fridge" },
    { regex: /\b(ginger|adrak)\b/i, name: "Ginger", cat: "Vegetables & Fruits", unit: "kg", loc: "Fridge" },
    { regex: /\bpapaya\b/i, name: "Papaya", cat: "Vegetables & Fruits", unit: "kg", loc: "Kitchen Pantry" },
    { regex: /\b(toothpaste|dk\s*tp|purple\s*tp|dant\s*kanti)\b/i, name: "Toothpaste", cat: "Personal Care", unit: "pcs", loc: "Bathroom / Utility" },
    { regex: /\b(lav\s*blk|air\s*freshener)\b/i, name: "Air Freshener Block", cat: "Cleaning & Household", unit: "pcs", loc: "Bathroom / Utility" },
    { regex: /\b(dranex|drain\s*clean)\b/i, name: "Drain Cleaner", cat: "Cleaning & Household", unit: "pcs", loc: "Bathroom / Utility" },
    { regex: /\b(harpic|pplsj|toilet\s*clean)\b/i, name: "Toilet / Bathroom Cleaner", cat: "Cleaning & Household", unit: "L", loc: "Bathroom / Utility" },
    { regex: /\b(safe\s*wool|ezee|woollen)\b/i, name: "Woollen Wash Detergent", cat: "Cleaning & Household", unit: "L", loc: "Bathroom / Utility" }
  ];

  function normalizeUnit(u) {
    const raw = String(u || "pcs").trim().toLowerCase();
    if (["kg", "kgs", "kilo", "kilogram", "kilograms"].includes(raw)) return "kg";
    if (["g", "gm", "gms", "gram", "grams"].includes(raw)) return "g";
    if (["l", "ltr", "ltrs", "litre", "litres", "liter", "liters"].includes(raw)) return "L";
    if (["ml", "millilitre", "milliliter"].includes(raw)) return "ml";
    if (["pc", "pcs", "piece", "pieces", "no", "nos", "unit", "units"].includes(raw)) return "pcs";
    if (["dozen", "doz", "dz"].includes(raw)) return "dozen";
    if (["pack", "packs", "pkt", "pkts", "pouch"].includes(raw)) return "pack";
    if (["bottle", "bottles"].includes(raw)) return "bottle";
    if (["box", "boxes"].includes(raw)) return "box";
    if (["roll", "rolls"].includes(raw)) return "roll";
    if (["strip", "strips"].includes(raw)) return "strip";
    if (["bundle", "bundles"].includes(raw)) return "bundle";
    return String(u || "pcs").trim() || "pcs";
  }

  function convertQuantity(qty, fromUnit, toUnit) {
    const val = Number(qty);
    if (!Number.isFinite(val)) return null;
    const f = normalizeUnit(fromUnit);
    const t = normalizeUnit(toUnit);
    if (f === t) return Math.round(val * 1000) / 1000;
    if (f === "g" && t === "kg") return Math.round((val / 1000) * 1000) / 1000;
    if (f === "kg" && t === "g") return Math.round((val * 1000) * 1000) / 1000;
    if (f === "ml" && t === "L") return Math.round((val / 1000) * 1000) / 1000;
    if (f === "L" && t === "ml") return Math.round((val * 1000) * 1000) / 1000;
    if (f === "dozen" && t === "pcs") return Math.round((val * 12) * 1000) / 1000;
    if (f === "pcs" && t === "dozen") return Math.round((val / 12) * 1000) / 1000;
    return null;
  }

  function computeStandardUnitPrice(pricePaid, qty, unit) {
    const p = Number(pricePaid) || 0;
    const q = Number(qty) > 0 ? Number(qty) : 1;
    const u = normalizeUnit(unit);
    if (u === "g") {
      const kg = q / 1000;
      return { unit_price: kg > 0 ? Math.round((p / kg) * 100) / 100 : p, std_unit: "kg" };
    }
    if (u === "ml") {
      const liters = q / 1000;
      return { unit_price: liters > 0 ? Math.round((p / liters) * 100) / 100 : p, std_unit: "L" };
    }
    return { unit_price: Math.round((p / q) * 100) / 100, std_unit: u };
  }

  function normalizeGroceryItem(rawName, explicitBrand) {
    let working = String(rawName || "").trim();
    // Strip leading HSN/item code
    working = working.replace(/^\d{4,8}\s+/, "").trim();

    // Extract brand (explicit brand wins if provided)
    let brand = String(explicitBrand || "").trim();
    let stripped = working;
    for (const bp of BRAND_PATTERNS) {
      if (bp.regex.test(stripped)) {
        if (!brand) brand = bp.name;
        stripped = stripped.replace(bp.regex, " ").replace(/\s+/g, " ").trim();
        break;
      }
    }

    // Check canonical staple rules on both full name and brand-stripped text
    const searchStr = `${working} ${stripped}`;
    for (const rule of CANONICAL_STAPLE_RULES) {
      if (rule.regex.test(searchStr)) {
        return {
          canonical_name: rule.name,
          brand: brand,
          category: rule.cat,
          default_unit: rule.unit,
          storage_location: rule.loc
        };
      }
    }

    // Clean fallback name: remove pack sizes and noisy POS tokens
    let cleaned = stripped
      .replace(/\b\d+\s*x\s*\d+\s*(?:cm|mm|g|ml)?\b/gi, " ")
      .replace(/(?:\b|(?<=[a-zA-Z]))\d+(?:\.\d+)?\s*(?:kg|kgs|gm|gms|g|ltr|litre|litres|l|ml)\b/gi, " ")
      .replace(/\b(?:lse|loose|pre|cbd|pp|new|fresh|pk\s*\d+|cup|pack|pouch|jar|tin|box)\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();

    if (!cleaned) cleaned = working;
    const titleCased = cleaned
      .toLowerCase()
      .replace(/\b[a-z]/g, (c) => c.toUpperCase());

    const enrichedFallback = autoEnrichOffline(titleCased);
    return {
      canonical_name: titleCased,
      brand: brand || enrichedFallback.brand || "",
      category: enrichedFallback.category || "Other",
      default_unit: enrichedFallback.default_unit || "pcs",
      storage_location: enrichedFallback.storage_location || "Kitchen Pantry"
    };
  }

  function findMatchingInventoryItem(data, rawName) {
    if (!data || !Array.isArray(data.inventory)) return null;
    const nm = String(rawName || "").trim();
    if (!nm) return null;
    const lowerNm = nm.toLowerCase();
    const canonNm = normalizeGroceryItem(nm, "").canonical_name.toLowerCase();

    // 1) Exact canonical staple match (merges "Tata Arhar" & "Lifegood Arhar" -> "Arhar / Toor Dal")
    const exactCanon = data.inventory.find((x) => {
      if (!x || !x.name) return false;
      const invCanon = normalizeGroceryItem(x.name, x.brand || "").canonical_name.toLowerCase();
      return invCanon === canonNm;
    });
    if (exactCanon) return exactCanon;

    // 2) Exact raw lowercase match
    const exactRaw = data.inventory.find((x) => x && x.name && x.name.toLowerCase() === lowerNm);
    if (exactRaw) return exactRaw;

    // 3) Safe substring fallback (only if meaningful length >= 4)
    if (canonNm.length >= 4) {
      return data.inventory.find((x) => {
        if (!x || !x.name) return false;
        const xl = x.name.toLowerCase();
        return xl.length >= 4 && (xl.includes(canonNm) || canonNm.includes(xl));
      }) || null;
    }
    return null;
  }

  function getItemGroupName(item) {
    if (!item) return "";
    const explicit = String(item.item_group || "").trim();
    if (explicit) return explicit;
    return normalizeGroceryItem(item.name || "", item.brand || "").canonical_name || String(item.name || "").trim();
  }

  function deriveLotRateInfo(lot, priceHistory) {
    const unit = normalizeUnit(lot.unit || "pcs");
    const defaultStdUnit = unit === "g" ? "kg" : (unit === "ml" ? "L" : unit);
    if (Number(lot.rate_per_std_unit) > 0) {
      return {
        rate: Math.round(Number(lot.rate_per_std_unit) * 100) / 100,
        std_unit: normalizeUnit(lot.std_unit || defaultStdUnit)
      };
    }
    if (Number(lot.last_bought_price) > 0 && Number(lot.quantity) > 0) {
      const std = computeStandardUnitPrice(lot.last_bought_price, lot.quantity, unit);
      return { rate: std.unit_price, std_unit: std.std_unit };
    }
    const gKey = getItemGroupName(lot).toLowerCase();
    const bKey = String(lot.brand || "").trim().toLowerCase();
    const matches = (priceHistory || []).filter((p) => {
      if (!p || !p.item_name || Number(p.unit_price) <= 0) return false;
      const pCanon = normalizeGroceryItem(p.item_name, p.brand || "").canonical_name.toLowerCase();
      if (pCanon !== gKey) return false;
      if (bKey) return String(p.brand || "").trim().toLowerCase() === bKey;
      return true;
    });
    if (matches.length > 0) {
      matches.sort((a, b) => String(b.bill_date || b.created_at || "").localeCompare(String(a.bill_date || a.created_at || "")));
      return {
        rate: Math.round(Number(matches[0].unit_price) * 100) / 100,
        std_unit: normalizeUnit(matches[0].unit || defaultStdUnit)
      };
    }
    return { rate: 0, std_unit: defaultStdUnit };
  }

  function buildClubbedGroupsFromData(data) {
    if (!data || !Array.isArray(data.inventory)) return [];
    const alerts = data.group_alerts || {};
    const prices = data.price_history || [];
    const byKey = {};

    data.inventory.forEach((lot) => {
      if (!lot || !lot.name) return;
      const gName = getItemGroupName(lot);
      const gKey = gName.toLowerCase();
      if (!byKey[gKey]) {
        byKey[gKey] = {
          group_name: gName,
          group_key: gKey,
          lots: []
        };
      }
      byKey[gKey].lots.push(lot);
    });

    return Object.values(byKey).map((g) => {
      const enrichedLots = g.lots.map((lot) => {
        const rateInfo = deriveLotRateInfo(lot, prices);
        const qty = Number(lot.quantity) || 0;
        const unit = normalizeUnit(lot.unit || "pcs");
        let stockValue = 0;
        if (qty > 0 && rateInfo.rate > 0) {
          const qtyInRateUnit = convertQuantity(qty, unit, rateInfo.std_unit);
          stockValue = Math.round(((qtyInRateUnit !== null ? qtyInRateUnit : qty) * rateInfo.rate) * 100) / 100;
        }
        return Object.assign({}, lot, {
          unit: unit,
          quantity: qty,
          rate_per_std_unit: rateInfo.rate,
          std_unit: rateInfo.std_unit,
          stock_value: stockValue
        });
      });

      const activeLots = enrichedLots.filter((l) => l.quantity > 0);
      const finishedLots = enrichedLots.filter((l) => l.quantity <= 0);
      const primaryLot = activeLots[0] || enrichedLots[0];
      const preferredLot = enrichedLots.find((l) => l.preferred_brand && l.preferred_brand.trim()) || null;

      // Determine dimension across lots (weight vs volume vs count)
      const activeOrAll = activeLots.length > 0 ? activeLots : enrichedLots;
      const allWeight = activeOrAll.every((l) => l.unit === "g" || l.unit === "kg");
      const allVolume = activeOrAll.every((l) => l.unit === "ml" || l.unit === "L");

      let totalQty = 0;
      let displayUnit = primaryLot.unit;
      let rateUnit = allWeight ? "kg" : (allVolume ? "L" : primaryLot.std_unit);

      if (allWeight) {
        const totalGrams = activeLots.reduce((acc, l) => acc + (convertQuantity(l.quantity, l.unit, "g") || 0), 0);
        if (totalGrams > 0 && totalGrams < 1000) {
          totalQty = Math.round(totalGrams * 1000) / 1000;
          displayUnit = "g";
        } else {
          totalQty = Math.round((totalGrams / 1000) * 1000) / 1000;
          displayUnit = totalGrams === 0 ? (primaryLot.unit || "kg") : "kg";
        }
      } else if (allVolume) {
        const totalMl = activeLots.reduce((acc, l) => acc + (convertQuantity(l.quantity, l.unit, "ml") || 0), 0);
        if (totalMl > 0 && totalMl < 1000) {
          totalQty = Math.round(totalMl * 1000) / 1000;
          displayUnit = "ml";
        } else {
          totalQty = Math.round((totalMl / 1000) * 1000) / 1000;
          displayUnit = totalMl === 0 ? (primaryLot.unit || "L") : "L";
        }
      } else {
        totalQty = Math.round(activeLots.reduce((acc, l) => {
          const conv = convertQuantity(l.quantity, l.unit, primaryLot.unit);
          return acc + (conv !== null ? conv : l.quantity);
        }, 0) * 1000) / 1000;
        displayUnit = primaryLot.unit;
      }

      // Weighted average rate & total stock value across active lots with valid prices
      let totalStockValue = 0;
      let pricedStdQty = 0;
      let cheapestLot = null;

      activeLots.forEach((l) => {
        if (l.rate_per_std_unit > 0) {
          const qStd = convertQuantity(l.quantity, l.unit, l.std_unit);
          const effectiveQStd = qStd !== null ? qStd : l.quantity;
          if (l.std_unit === rateUnit || enrichedLots.length === 1) {
            totalStockValue += l.stock_value;
            pricedStdQty += effectiveQStd;
            if (enrichedLots.length === 1) rateUnit = l.std_unit;
          }
          if (!cheapestLot || l.rate_per_std_unit < cheapestLot.rate_per_std_unit) {
            cheapestLot = l;
          }
        }
      });

      totalStockValue = Math.round(totalStockValue * 100) / 100;
      const weightedAvgRate = pricedStdQty > 0 ? Math.round((totalStockValue / pricedStdQty) * 100) / 100 : 0;

      // Group alert limit (explicit group_alerts wins, else primary lot's min_threshold)
      const explicitAlert = alerts[g.group_key];
      const alertThreshold = explicitAlert && Number(explicitAlert.threshold) >= 0
        ? Number(explicitAlert.threshold)
        : (Number(primaryLot.min_threshold) >= 0 ? Number(primaryLot.min_threshold) : 1);
      const alertUnit = explicitAlert && explicitAlert.unit
        ? normalizeUnit(explicitAlert.unit)
        : primaryLot.unit;

      let alertInDisplayUnit = convertQuantity(alertThreshold, alertUnit, displayUnit);
      if (alertInDisplayUnit === null) alertInDisplayUnit = alertThreshold;

      let groupStatus = "in_stock";
      if (totalQty <= 0) {
        groupStatus = "out_of_stock";
      } else if (alertThreshold > 0 && totalQty <= alertInDisplayUnit) {
        groupStatus = "low";
      }

      // Preserve manual mark_low override for single-lot items when user explicitly tapped Low
      if (enrichedLots.length === 1 && primaryLot.status === "low" && totalQty > 0) {
        groupStatus = "low";
      }

      return {
        group_name: g.group_name,
        group_key: g.group_key,
        category: primaryLot.category || "Other",
        storage_location: primaryLot.storage_location || "Kitchen Pantry",
        lots: enrichedLots,
        active_lots: activeLots,
        finished_lots: finishedLots,
        primary_lot: primaryLot,
        preferred_lot: preferredLot,
        preferred_brand: preferredLot ? preferredLot.preferred_brand : "",
        brand_reason: preferredLot ? (preferredLot.brand_reason || "") : "",
        total_qty: totalQty,
        display_unit: displayUnit,
        total_display: `${totalQty} ${displayUnit}`,
        total_stock_value: totalStockValue,
        weighted_avg_rate: weightedAvgRate,
        rate_unit: rateUnit,
        cheapest_lot: cheapestLot,
        alert_threshold: alertThreshold,
        alert_unit: alertUnit,
        alert_display: `${alertThreshold} ${alertUnit}`,
        group_status: groupStatus
      };
    }).sort((a, b) => a.group_name.localeCompare(b.group_name));
  }

  function getClubbedPantryGroups() {
    const data = load();
    return buildClubbedGroupsFromData(data);
  }

  function syncGroupShoppingStatus(data, groupName, actorLabel) {
    if (!data || !groupName) return null;
    const gKey = String(groupName).trim().toLowerCase();
    const groups = buildClubbedGroupsFromData(data);
    const group = groups.find((x) => x.group_key === gKey);
    if (!group || !group.preferred_lot) return null;

    if (["low", "out_of_stock"].includes(group.group_status)) {
      const prefLot = group.preferred_lot;
      const existing = data.shopping_list.find(
        (s) => Number(s.is_bought) === 0 &&
          (String(s.inventory_id) === String(prefLot.id) || s.item_name.toLowerCase() === group.group_key || s.item_name.toLowerCase() === (prefLot.name || "").toLowerCase())
      );
      if (existing) return existing;
      const cheapest = findCheapestPrice(data, group.group_name);
      const lStore = cheapest.store || prefLot.last_bought_store || null;
      const lPrice = cheapest.price || prefLot.last_bought_price || null;
      const ts = nowIso();
      const shopEntry = {
        id: makeId("shop"),
        inventory_id: prefLot.id,
        item_name: group.group_name,
        preferred_brand: prefLot.preferred_brand,
        quantity_needed: group.alert_threshold > 0 ? group.alert_threshold : 1,
        unit: group.alert_unit || group.display_unit,
        category: group.category || "Other",
        store_recommendation: lStore ? `Buy from ${lStore}` : "",
        lowest_price: lPrice,
        lowest_store: lStore,
        is_bought: 0,
        added_by: actorLabel || `${getCurrentUserName()} (⭐ Auto)`,
        created_at: ts,
        updated_at: ts
      };
      data.shopping_list.unshift(shopEntry);
      return shopEntry;
    }
    return null;
  }

  function setGroupAlertLimit(groupName, threshold, unit) {
    const data = requireData();
    const cleanName = String(groupName || "").trim();
    if (!cleanName) throw new Error("Group name is required.");
    const gKey = cleanName.toLowerCase();
    const cleanVal = Math.max(0, Number(threshold) || 0);
    const cleanUnit = normalizeUnit(unit || "kg");
    const ts = nowIso();
    const userName = getCurrentUserName();

    if (!data.group_alerts || typeof data.group_alerts !== "object") data.group_alerts = {};
    data.group_alerts[gKey] = {
      group_name: cleanName,
      threshold: cleanVal,
      unit: cleanUnit,
      updated_at: ts
    };

    // Keep single-lot min_threshold aligned for backwards compatibility
    const groupLots = data.inventory.filter((x) => getItemGroupName(x).toLowerCase() === gKey);
    if (groupLots.length === 1) {
      const conv = convertQuantity(cleanVal, cleanUnit, groupLots[0].unit);
      groupLots[0].min_threshold = conv !== null ? conv : cleanVal;
      groupLots[0].updated_at = ts;
    }

    syncGroupShoppingStatus(data, cleanName, `${userName} (⭐ Auto)`);
    appendActivity(data, userName, "alert_updated", `${userName} set low-stock alert for '${cleanName}' to ${cleanVal} ${cleanUnit}.`);
    save(data);
    return data.group_alerts[gKey];
  }

  function findLotInGroup(data, groupName, brandName) {
    if (!data || !Array.isArray(data.inventory)) return null;
    const gKey = String(groupName || "").trim().toLowerCase();
    const bKey = String(brandName || "").trim().toLowerCase();
    return data.inventory.find((x) => {
      if (!x) return false;
      const xg = getItemGroupName(x).toLowerCase();
      const xb = String(x.brand || "").trim().toLowerCase();
      return xg === gKey && xb === bKey;
    }) || null;
  }

  function importBillItems(storeName, billDate, totalAmount, items, orderMeta) {
    const data = requireData();
    if (!Array.isArray(data.synced_orders)) data.synced_orders = [];
    const userName = getCurrentUserName();
    const ts = nowIso();
    const cleanStore = (storeName || "Store").trim();
    const cleanDate = billDate || ts.slice(0, 10);
    const meta = orderMeta || {};
    const orderId = String(meta.order_id || "").trim().toUpperCase();
    const allNamedItems = (items || []).filter((it) => it && it.name && String(it.name).trim());
    const fingerprint = meta.fingerprint || computeOrderFingerprint({
      store_name: cleanStore,
      bill_date: cleanDate,
      total_amount: totalAmount,
      items: allNamedItems
    });

    if (!meta.force) {
      const existing = findDuplicateSyncedOrder({
        store_name: cleanStore,
        bill_date: cleanDate,
        total_amount: totalAmount,
        items: allNamedItems,
        order_id: orderId,
        fingerprint: fingerprint
      });
      if (existing) {
        return { duplicate: true, existing: existing, updated: [], created: [] };
      }
    }

    const selectedItems = allNamedItems.filter((it) => it.selected !== false);
    const updated = [];
    const created = [];

    selectedItems.forEach((it) => {
      const rawName = (it.name || "").trim();
      if (!rawName) return;
      const norm = normalizeGroceryItem(rawName, it.brand || "");
      const canonicalName = norm.canonical_name || rawName;
      const itemBrand = String(it.brand || norm.brand || "").trim();
      const qty = Number(it.quantity) > 0 ? Number(it.quantity) : 1;
      const price = Number(it.price_paid) >= 0 ? Number(it.price_paid) : 0;
      const unit = normalizeUnit(it.unit || norm.default_unit || "pcs");
      const std = computeStandardUnitPrice(price, qty, unit);
      const cat = (it.category || norm.category || "Other").trim();

      data.price_history.push({
        id: makeId("ph"),
        item_name: canonicalName,
        brand: itemBrand,
        store_name: cleanStore,
        quantity: qty,
        unit: std.std_unit,
        raw_quantity: qty,
        raw_unit: unit,
        price_paid: price,
        unit_price: std.unit_price,
        bill_date: cleanDate,
        created_at: ts,
        updated_at: ts
      });

      const inv = findLotInGroup(data, canonicalName, itemBrand);

      if (inv) {
        const invUnit = normalizeUnit(inv.unit || unit);
        const converted = convertQuantity(qty, unit, invUnit);
        const addQty = converted !== null ? converted : qty;
        const oldQty = Math.max(0, Number(inv.quantity) || 0);
        const oldRateInfo = deriveLotRateInfo(inv, data.price_history);
        const newQtyTotal = Math.round((oldQty + addQty) * 1000) / 1000;

        // Weighted average rate on same-brand restock
        if (std.unit_price > 0) {
          if (oldQty > 0 && oldRateInfo.rate > 0 && oldRateInfo.std_unit === std.std_unit) {
            const oldStdQty = convertQuantity(oldQty, invUnit, std.std_unit);
            const newStdQty = convertQuantity(qty, unit, std.std_unit);
            if (oldStdQty !== null && newStdQty !== null && (oldStdQty + newStdQty) > 0) {
              const totalVal = oldStdQty * oldRateInfo.rate + newStdQty * std.unit_price;
              inv.rate_per_std_unit = Math.round((totalVal / (oldStdQty + newStdQty)) * 100) / 100;
            } else {
              inv.rate_per_std_unit = std.unit_price;
            }
          } else {
            inv.rate_per_std_unit = std.unit_price;
          }
          inv.std_unit = std.std_unit;
        }

        inv.item_group = canonicalName;
        inv.quantity = newQtyTotal;
        inv.status = "in_stock";
        if (itemBrand) inv.brand = itemBrand;
        inv.last_bought_price = price;
        inv.last_bought_store = cleanStore;
        inv.last_bought_date = cleanDate;
        inv.updated_by = userName;
        inv.updated_at = ts;
        updated.push(itemBrand ? `${canonicalName} (${itemBrand})` : inv.name);

        data.shopping_list.forEach((s) => {
          const sn = (s.item_name || "").toLowerCase();
          if (Number(s.is_bought) === 0 && (String(s.inventory_id) === String(inv.id) || sn === inv.name.toLowerCase() || sn === canonicalName.toLowerCase())) {
            s.is_bought = 1;
            s.updated_at = ts;
          }
        });
      } else {
        if (!data.categories.find((c) => c.name.toLowerCase() === cat.toLowerCase())) {
          data.categories.push({ id: makeId("cat"), name: cat, icon: "📦", created_at: ts, updated_at: ts });
        }
        const loc = norm.storage_location || "Kitchen Pantry";
        const displayName = (it.raw_text && String(it.raw_text).trim().length >= 3 && String(it.raw_text).trim().length <= 40)
          ? String(it.raw_text).replace(/^\d{4,8}\s+/, "").trim()
          : canonicalName;
        const newInv = {
          id: makeId("inv"),
          name: displayName,
          item_group: canonicalName,
          category: cat,
          brand: itemBrand,
          preferred_brand: "",
          brand_reason: "",
          quantity: qty,
          unit: unit,
          status: "in_stock",
          min_threshold: 1,
          storage_location: loc,
          rate_per_std_unit: std.unit_price > 0 ? std.unit_price : null,
          std_unit: std.std_unit,
          last_bought_price: price,
          last_bought_store: cleanStore,
          last_bought_date: cleanDate,
          updated_by: userName,
          updated_at: ts
        };
        data.inventory.push(newInv);
        created.push(itemBrand ? `${canonicalName} (${itemBrand})` : canonicalName);

        data.shopping_list.forEach((s) => {
          if (Number(s.is_bought) === 0 && (s.item_name || "").toLowerCase() === canonicalName.toLowerCase()) {
            s.is_bought = 1;
            s.updated_at = ts;
          }
        });
      }
    });

    const orderRecord = {
      id: makeId("ord"),
      order_id: orderId,
      fingerprint: fingerprint,
      store_name: cleanStore,
      bill_date: cleanDate,
      total_amount: Number(totalAmount || 0),
      item_count: selectedItems.length,
      synced_by: userName,
      synced_at: ts,
      updated_at: ts
    };
    data.synced_orders.unshift(orderRecord);
    if (data.synced_orders.length > 500) {
      data.synced_orders = data.synced_orders.slice(0, 500);
    }

    const idSuffix = orderId ? ` (#${orderId})` : "";
    appendActivity(
      data,
      userName,
      "bill_uploaded",
      `${userName} synced ${cleanStore}${idSuffix} (₹${Number(totalAmount || 0).toFixed(1)}): ${selectedItems.length} item(s) added/restocked.`
    );
    save(data);
    return { duplicate: false, order_record: orderRecord, updated, created };
  }

  function getPriceRadar(searchQuery) {
    const data = load();
    if (!data) return [];
    const q = (searchQuery || "").trim().toLowerCase();
    const filtered = (data.price_history || []).filter((r) => {
      if (!q) return true;
      return (r.item_name && r.item_name.toLowerCase().includes(q)) || (r.brand && r.brand.toLowerCase().includes(q));
    });

    const grouped = {};
    filtered.forEach((r) => {
      const norm = normalizeGroceryItem(r.item_name || "Unknown", r.brand || "");
      const canonName = norm.canonical_name || r.item_name || "Unknown";
      const key = canonName.toLowerCase();
      const std = computeStandardUnitPrice(r.price_paid, r.raw_quantity || r.quantity || 1, r.raw_unit || r.unit || "kg");
      const effUnitPrice = Number(r.unit_price) > 0 && (r.unit === "kg" || r.unit === "L" || r.unit === "pcs")
        ? Number(r.unit_price)
        : std.unit_price;
      const effUnit = (r.unit === "kg" || r.unit === "L" || r.unit === "pcs") ? r.unit : std.std_unit;

      if (!grouped[key]) {
        grouped[key] = {
          item_name: canonName,
          brand: "",
          brands: [],
          unit: effUnit,
          records: [],
          lowest_price: Infinity,
          lowest_store: null,
          highest_price: 0,
          highest_store: null,
          savings_percent: 0
        };
      }
      const brandLabel = String(r.brand || norm.brand || "").trim();
      if (brandLabel && !grouped[key].brands.includes(brandLabel)) {
        grouped[key].brands.push(brandLabel);
      }
      grouped[key].records.push(Object.assign({}, r, {
        brand: brandLabel,
        unit_price: effUnitPrice,
        unit: effUnit
      }));
      if (effUnitPrice > 0 && effUnitPrice < grouped[key].lowest_price) {
        grouped[key].lowest_price = effUnitPrice;
        grouped[key].lowest_store = r.store_name;
      }
      if (effUnitPrice > grouped[key].highest_price) {
        grouped[key].highest_price = effUnitPrice;
        grouped[key].highest_store = r.store_name;
      }
    });

    return Object.values(grouped)
      .map((g) => {
        g.brand = g.brands.length > 0 ? g.brands.join(", ") : "";
        g.records.sort((a, b) => (Number(a.unit_price) || 999999) - (Number(b.unit_price) || 999999));
        if (g.lowest_price === Infinity) g.lowest_price = 0;
        if (g.highest_price > g.lowest_price && g.lowest_price > 0) {
          g.savings_percent = Math.round(((g.highest_price - g.lowest_price) / g.highest_price) * 1000) / 10;
        }
        return g;
      })
      .sort((a, b) => a.item_name.localeCompare(b.item_name));
  }

  function autoEnrichOffline(query) {
    const q = (query || "").trim();
    const lower = q.toLowerCase();
    const knownBrands = ["Aashirvaad", "Tata Sampann", "Tata", "Amul", "Fortune", "Mother Dairy", "Daawat", "India Gate", "Surf Excel", "Vim", "Maggi", "Brooke Bond", "Classmate", "Cello", "Dettol", "Dabur", "Patanjali", "Saffola"];
    let brand = "";
    for (const b of knownBrands) {
      if (lower.includes(b.toLowerCase())) {
        brand = b;
        break;
      }
    }

    for (const rule of ENRICH_RULES) {
      for (const k of rule.keys) {
        if (lower.includes(k)) {
          const unit = (rule.specialUnit && rule.specialUnit[k]) || rule.unit;
          return {
            name: q.replace(/\b\w/g, (c) => c.toUpperCase()),
            brand: brand,
            category: rule.cat,
            default_quantity: rule.qty,
            default_unit: unit,
            storage_location: rule.loc
          };
        }
      }
    }

    return {
      name: q.replace(/\b\w/g, (c) => c.toUpperCase()),
      brand: brand,
      category: "Grains & Dals",
      default_quantity: 1,
      default_unit: "kg",
      storage_location: "Kitchen Pantry"
    };
  }

  function exportBackupJSON() {
    const data = load();
    return JSON.stringify(data || {}, null, 2);
  }

  function importBackupJSON(jsonObj) {
    const raw = typeof jsonObj === "string" ? JSON.parse(jsonObj) : jsonObj;
    if (!raw || typeof raw !== "object") throw new Error("Invalid JSON backup.");

    // v2 native family JSON
    if (raw.schema_version === "2.0" && raw.family) {
      save(raw);
      if (Array.isArray(raw.members) && raw.members.length > 0) {
        const cur = getCurrentMember() || raw.members[0];
        setSession({ member_id: cur.id, email: cur.email, name: cur.name, role: cur.role, logged_in_at: nowIso() });
      }
      return { mode: "v2", data: raw };
    }

    // v1 Render SQLite/Postgres backup format ({ version: "1.0", inventory, shopping_list, price_history, categories })
    if (Array.isArray(raw.inventory)) {
      let data = load();
      if (!data) {
        data = createEmptyFamilyData({ family_name: "Imported SmartPantry", name: "Admin" });
      }
      const ts = nowIso();
      const idMap = {};

      (raw.categories || []).forEach((c) => {
        if (c.name && !data.categories.find((x) => x.name.toLowerCase() === c.name.toLowerCase())) {
          data.categories.push({ id: makeId("cat"), name: c.name, icon: c.icon || "📦", created_at: ts, updated_at: ts });
        }
      });

      raw.inventory.forEach((it) => {
        const locName = (it.storage_location || "Kitchen Pantry").trim();
        if (!data.locations.find((l) => l.name.toLowerCase() === locName.toLowerCase())) {
          data.locations.push({ id: makeId("loc"), name: locName, icon: "📍", created_at: ts, updated_at: ts });
        }
        const newId = makeId("inv");
        if (it.id !== undefined) idMap[String(it.id)] = newId;
        const existing = data.inventory.find((x) => x.name.toLowerCase() === (it.name || "").toLowerCase());
        if (!existing) {
          data.inventory.push({
            id: newId,
            name: it.name,
            category: it.category || "Other",
            brand: it.brand || "",
            preferred_brand: it.preferred_brand || "",
            brand_reason: it.brand_reason || "",
            quantity: it.quantity !== undefined ? Number(it.quantity) : 1,
            unit: it.unit || "kg",
            status: it.status || "in_stock",
            min_threshold: it.min_threshold !== undefined ? Number(it.min_threshold) : 1,
            storage_location: locName,
            last_bought_price: it.last_bought_price || null,
            last_bought_store: it.last_bought_store || null,
            last_bought_date: it.last_bought_date || null,
            updated_by: it.updated_by || "v1 Import",
            updated_at: ts
          });
        }
      });

      (raw.shopping_list || []).forEach((s) => {
        if (Number(s.is_bought) === 0 && !data.shopping_list.find((x) => x.item_name.toLowerCase() === (s.item_name || "").toLowerCase() && Number(x.is_bought) === 0)) {
          data.shopping_list.push({
            id: makeId("shop"),
            inventory_id: s.inventory_id ? (idMap[String(s.inventory_id)] || null) : null,
            item_name: s.item_name,
            preferred_brand: s.preferred_brand || "",
            quantity_needed: Number(s.quantity_needed) || 1,
            unit: s.unit || "kg",
            category: s.category || "Other",
            store_recommendation: s.store_recommendation || "",
            lowest_price: s.lowest_price || null,
            lowest_store: s.lowest_store || null,
            is_bought: 0,
            added_by: s.added_by || "v1 Import",
            created_at: s.created_at || ts,
            updated_at: ts
          });
        }
      });

      (raw.price_history || []).forEach((p) => {
        data.price_history.push({
          id: makeId("ph"),
          item_name: p.item_name,
          brand: p.brand || "",
          store_name: p.store_name || "Store",
          quantity: Number(p.quantity) || 1,
          unit: p.unit || "kg",
          price_paid: Number(p.price_paid) || 0,
          unit_price: Number(p.unit_price) || 0,
          bill_date: p.bill_date || ts.slice(0, 10),
          created_at: p.created_at || ts,
          updated_at: ts
        });
      });

      appendActivity(data, getCurrentUserName(), "backup_import", `Imported ${raw.inventory.length} items from SmartPantry v1 backup.`);
      save(data);
      return { mode: "v1_migrated", data };
    }

    throw new Error("Unrecognized backup file structure.");
  }

  function mergeTimestampedCollection(localArr, remoteArr, tombstones) {
    const byId = {};
    const dead = tombstones || {};

    [...(remoteArr || []), ...(localArr || [])].forEach((rec) => {
      if (!rec || !rec.id) return;
      const sid = String(rec.id);
      const recTime = rec.updated_at || rec.created_at || "";
      if (dead[sid] && dead[sid] >= recTime) {
        delete byId[sid];
        return;
      }
      if (!byId[sid]) {
        byId[sid] = rec;
      } else {
        const existingTime = byId[sid].updated_at || byId[sid].created_at || "";
        if (recTime > existingTime) {
          byId[sid] = rec;
        }
      }
    });

    return Object.values(byId);
  }

  function mergeUniqueNamedCollection(localArr, remoteArr) {
    const byName = {};
    [...(remoteArr || []), ...(localArr || [])].forEach((rec) => {
      if (!rec || !rec.name) return;
      const key = rec.name.toLowerCase();
      if (!byName[key]) byName[key] = rec;
    });
    return Object.values(byName);
  }

  function mergeFamilyData(local, remote) {
    if (!local) return remote;
    if (!remote) return local;

    const tombstones = {
      inventory: Object.assign({}, (remote.deleted_ids && remote.deleted_ids.inventory) || {}, (local.deleted_ids && local.deleted_ids.inventory) || {}),
      shopping_list: Object.assign({}, (remote.deleted_ids && remote.deleted_ids.shopping_list) || {}, (local.deleted_ids && local.deleted_ids.shopping_list) || {}),
      members: Object.assign({}, (remote.deleted_ids && remote.deleted_ids.members) || {}, (local.deleted_ids && local.deleted_ids.members) || {})
    };

    // Keep whichever tombstone timestamp is newer per id
    ["inventory", "shopping_list", "members"].forEach((bucket) => {
      const rDead = (remote.deleted_ids && remote.deleted_ids[bucket]) || {};
      const lDead = (local.deleted_ids && local.deleted_ids[bucket]) || {};
      Object.keys(rDead).forEach((k) => {
        if (!tombstones[bucket][k] || rDead[k] > tombstones[bucket][k]) {
          tombstones[bucket][k] = rDead[k];
        }
      });
      Object.keys(lDead).forEach((k) => {
        if (!tombstones[bucket][k] || lDead[k] > tombstones[bucket][k]) {
          tombstones[bucket][k] = lDead[k];
        }
      });
    });

    const localNewer = (local.updated_at || "") >= (remote.updated_at || "");
    const activityMerged = mergeTimestampedCollection(local.activity_log, remote.activity_log, {});
    activityMerged.sort((a, b) => (b.updated_at || b.created_at || "").localeCompare(a.updated_at || a.created_at || ""));

    // Deduplicate synced_orders by order_id, fingerprint, or id so cross-device duplicates stay blocked
    const seenOrderKeys = new Set();
    const mergedOrders = [];
    const combinedOrders = [...(local.synced_orders || []), ...(remote.synced_orders || [])]
      .sort((a, b) => String(b.synced_at || b.updated_at || "").localeCompare(String(a.synced_at || a.updated_at || "")));
    combinedOrders.forEach((ord) => {
      if (!ord) return;
      const oid = String(ord.order_id || "").trim().toUpperCase();
      const fp = String(ord.fingerprint || "").trim();
      const idKey = ord.id ? `id:${ord.id}` : "";
      if ((oid && seenOrderKeys.has(`oid:${oid}`)) || (fp && seenOrderKeys.has(`fp:${fp}`)) || (idKey && seenOrderKeys.has(idKey))) {
        return;
      }
      if (oid) seenOrderKeys.add(`oid:${oid}`);
      if (fp) seenOrderKeys.add(`fp:${fp}`);
      if (idKey) seenOrderKeys.add(idKey);
      mergedOrders.push(ord);
    });

    // Merge group_alerts by updated_at timestamp
    const mergedAlerts = Object.assign({}, remote.group_alerts || {}, local.group_alerts || {});
    const rAlerts = remote.group_alerts || {};
    const lAlerts = local.group_alerts || {};
    Object.keys(rAlerts).forEach((k) => {
      if (!lAlerts[k] || String(rAlerts[k].updated_at || "") > String(lAlerts[k].updated_at || "")) {
        mergedAlerts[k] = rAlerts[k];
      }
    });

    return {
      schema_version: "2.0",
      updated_at: nowIso(),
      family: localNewer ? local.family : remote.family,
      members: mergeTimestampedCollection(local.members, remote.members, tombstones.members),
      categories: mergeUniqueNamedCollection(local.categories, remote.categories),
      locations: mergeUniqueNamedCollection(local.locations, remote.locations),
      inventory: mergeTimestampedCollection(local.inventory, remote.inventory, tombstones.inventory),
      shopping_list: mergeTimestampedCollection(local.shopping_list, remote.shopping_list, tombstones.shopping_list),
      price_history: mergeTimestampedCollection(local.price_history, remote.price_history, {}),
      synced_orders: mergedOrders.slice(0, 500),
      activity_log: activityMerged.slice(0, 100),
      deleted_ids: tombstones,
      group_alerts: mergedAlerts,
      settings: localNewer ? local.settings : remote.settings
    };
  }

  function updateSettings(patch) {
    const data = requireData();
    data.settings = Object.assign({}, data.settings || {}, patch || {});
    save(data);
    return data.settings;
  }

  function deleteAllLocalData() {
    const s = getStorage();
    s.removeItem(DATA_KEY);
    s.removeItem(SESSION_KEY);
    s.removeItem(DRIVE_META_KEY);
  }

  const PantryStore = {
    init,
    load,
    save,
    getSession,
    setSession,
    clearSession,
    getDriveMeta,
    setDriveMeta,
    createEmptyFamilyData,
    createFamilyAccount,
    joinSharedFamily,
    getCurrentMember,
    getCurrentUserName,
    isAdmin,
    addMember,
    updateMemberPermission,
    removeMember,
    addCategory,
    addLocation,
    addInventoryItem,
    updateInventoryItem,
    deleteInventoryItem,
    consumeItem,
    starBrand,
    unstarBrand,
    getEmptyAndLowPickerItems,
    getShoppingList,
    addShoppingFromInventory,
    addCustomShoppingItem,
    toggleShoppingBought,
    deleteShoppingItem,
    importBillItems,
    computeOrderFingerprint,
    findDuplicateSyncedOrder,
    getSyncedOrders,
    shouldShowDailyOrderPrompt,
    markDailyOrderPromptHandled,
    getPriceRadar,
    autoEnrichOffline,
    normalizeUnit,
    convertQuantity,
    computeStandardUnitPrice,
    normalizeGroceryItem,
    findMatchingInventoryItem,
    getItemGroupName,
    getClubbedPantryGroups,
    setGroupAlertLimit,
    findLotInGroup,
    exportBackupJSON,
    importBackupJSON,
    mergeFamilyData,
    updateSettings,
    deleteAllLocalData
  };

  if (typeof window !== "undefined") window.PantryStore = PantryStore;
  if (typeof root !== "undefined") root.PantryStore = PantryStore;
  if (typeof module !== "undefined" && module.exports) module.exports = PantryStore;
})(typeof globalThis !== "undefined" ? globalThis : this);
