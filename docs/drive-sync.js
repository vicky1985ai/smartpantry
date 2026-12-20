/**
 * SmartPantry v2 Google Drive Sync Engine (BYO Storage)
 *
 * Uses the non-sensitive `drive.file` scope + Google Picker API so:
 * - Every family owns their own SmartPantry_Family.json file in the Admin's Drive.
 * - Developer pays Rs 0 for databases and holds zero private pantry data.
 * - Fails gracefully in Offline / Unconfigured mode until GOOGLE_CLIENT_ID is set in config.js.
 */
(function (root) {
  let accessToken = null;
  let tokenExpiresAt = 0;
  let currentGoogleUser = null;
  let gisLoaded = false;
  let gapiLoaded = false;
  let statusListener = null;

  function getConfig() {
    return (typeof window !== "undefined" && window.SMARTPANTRY_CONFIG) || {};
  }

  function getStore() {
    return typeof window !== "undefined" ? window.PantryStore : null;
  }

  function emitStatus(state, message) {
    if (typeof statusListener === "function") {
      try {
        statusListener({ state, message, at: new Date().toISOString() });
      } catch (e) {}
    }
  }

  function onStatusChange(fn) {
    statusListener = fn;
  }

  function isConfigured() {
    const cfg = getConfig();
    return Boolean(cfg.GOOGLE_CLIENT_ID && cfg.GOOGLE_CLIENT_ID.trim());
  }

  function isSignedIn() {
    return Boolean(accessToken && Date.now() < tokenExpiresAt - 15000);
  }

  function getGoogleUser() {
    return currentGoogleUser;
  }

  function loadExternalScript(src) {
    return new Promise((resolve, reject) => {
      if (typeof document === "undefined") {
        reject(new Error("Browser DOM unavailable."));
        return;
      }
      const existing = Array.from(document.scripts).find((s) => s.src === src);
      if (existing) {
        resolve();
        return;
      }
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`Failed to load script: ${src}`));
      document.head.appendChild(script);
    });
  }

  async function ensureGis() {
    if (gisLoaded && typeof google !== "undefined" && google.accounts && google.accounts.oauth2) {
      return;
    }
    await loadExternalScript("https://accounts.google.com/gsi/client");
    gisLoaded = true;
  }

  async function ensurePickerApi() {
    if (gapiLoaded && typeof gapi !== "undefined" && gapi.picker) {
      return;
    }
    await loadExternalScript("https://apis.google.com/js/api.js");
    await new Promise((resolve, reject) => {
      gapi.load("picker", {
        callback: resolve,
        onerror: () => reject(new Error("Google Picker failed to load."))
      });
    });
    gapiLoaded = true;
  }

  async function requestAccessToken(promptType) {
    if (!isConfigured()) {
      throw new Error("Google Drive Sync is not configured yet (add GOOGLE_CLIENT_ID in config.js).");
    }
    await ensureGis();
    const cfg = getConfig();

    return new Promise((resolve, reject) => {
      const requiredDriveScope = "https://www.googleapis.com/auth/drive.file";
      const client = google.accounts.oauth2.initTokenClient({
        client_id: cfg.GOOGLE_CLIENT_ID.trim(),
        scope: cfg.DRIVE_SCOPE || `${requiredDriveScope} openid email profile`,
        include_granted_scopes: true,
        callback: (resp) => {
          if (resp.error) {
            reject(new Error(resp.error_description || resp.error));
            return;
          }
          const hasDriveScope = typeof google.accounts.oauth2.hasGrantedAllScopes === "function"
            ? google.accounts.oauth2.hasGrantedAllScopes(resp, requiredDriveScope)
            : String(resp.scope || "").includes(requiredDriveScope);
          if (!hasDriveScope) {
            accessToken = null;
            tokenExpiresAt = 0;
            reject(new Error(
              "Google Drive permission checkbox was not ticked! Please tap 'Sign in with Google' again and CHECK the box 'See, edit, create, and delete only the specific Google Drive files you use with this app', then tap Continue."
            ));
            return;
          }
          accessToken = resp.access_token;
          tokenExpiresAt = Date.now() + (Number(resp.expires_in) || 3500) * 1000;
          resolve(accessToken);
        }
      });
      client.requestAccessToken({ prompt: promptType || "" });
    });
  }

  async function fetchGoogleProfile(token) {
    const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) throw new Error("Unable to fetch Google profile.");
    const info = await res.json();
    currentGoogleUser = {
      email: (info.email || "").toLowerCase(),
      name: info.name || info.given_name || (info.email || "Member").split("@")[0],
      picture: info.picture || ""
    };
    const store = getStore();
    if (store) {
      store.setDriveMeta({ googleEmail: currentGoogleUser.email, googleName: currentGoogleUser.name });
    }
    return currentGoogleUser;
  }

  async function signInWithGoogle() {
    emitStatus("syncing", "Connecting Google Account...");
    try {
      const token = await requestAccessToken("select_account consent");
      const user = await fetchGoogleProfile(token);
      emitStatus("connected", `Signed in as ${user.email}`);
      return user;
    } catch (err) {
      emitStatus("error", err.message || "Google Sign-In failed.");
      throw err;
    }
  }

  async function ensureToken(silentOnly) {
    if (isSignedIn()) return accessToken;
    if (!isConfigured()) return null;
    if (silentOnly) {
      try {
        return await requestAccessToken("");
      } catch (e) {
        return null;
      }
    }
    return await requestAccessToken("");
  }

  async function driveFetchJson(url, options) {
    const token = await ensureToken(false);
    if (!token) throw new Error("Not signed in to Google.");
    const headers = Object.assign({}, (options && options.headers) || {}, {
      Authorization: `Bearer ${token}`
    });
    const res = await fetch(url, Object.assign({}, options || {}, { headers }));
    if (res.status === 204) return null;
    const text = await res.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch (e) {
      parsed = text;
    }
    if (!res.ok) {
      const msg = (parsed && parsed.error && parsed.error.message) || `Drive API error (${res.status})`;
      if (res.status === 403 && /insufficient.*scope/i.test(msg)) {
        accessToken = null;
        tokenExpiresAt = 0;
        throw new Error(
          "Google Drive permission was not granted. Please tap 'Sign in with Google' again and TICK the Google Drive checkbox before clicking Continue."
        );
      }
      throw new Error(msg);
    }
    return parsed;
  }

  async function downloadFileById(fileId) {
    return await driveFetchJson(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`);
  }

  async function uploadUpdatedContent(fileId, dataObj) {
    return await driveFetchJson(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(dataObj)
    });
  }

  async function createDriveFile(fileName, dataObj) {
    const token = await ensureToken(false);
    const boundary = "smartpantry_boundary_" + Date.now();
    const metadata = { name: fileName, mimeType: "application/json" };
    const multipartBody =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify(metadata) +
      `\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify(dataObj) +
      `\r\n--${boundary}--`;

    const res = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": `multipart/related; boundary=${boundary}`
      },
      body: multipartBody
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error("Could not create Drive file: " + errText.slice(0, 160));
    }
    return await res.json();
  }

  async function findOrCreateFamilyFile() {
    const store = getStore();
    const cfg = getConfig();
    const fileName = cfg.DRIVE_FILE_NAME || "SmartPantry_Family.json";
    emitStatus("syncing", "Locating family file in Google Drive...");

    const meta = store ? store.getDriveMeta() : {};
    if (meta.fileId) {
      try {
        const remote = await downloadFileById(meta.fileId);
        return { fileId: meta.fileId, remoteData: remote, created: false };
      } catch (e) {
        // Fall through to search by name
      }
    }

    const q = encodeURIComponent(`name='${fileName.replace(/'/g, "\\'")}' and trashed=false`);
    const search = await driveFetchJson(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)`);
    if (search && Array.isArray(search.files) && search.files.length > 0) {
      const found = search.files[0];
      const remote = await downloadFileById(found.id);
      if (store) store.setDriveMeta({ fileId: found.id, fileName: found.name });
      emitStatus("connected", "Synced with Google Drive");
      return { fileId: found.id, remoteData: remote, created: false };
    }

    const localData = store ? store.load() : null;
    if (!localData) {
      return { fileId: null, remoteData: null, created: false };
    }

    const createdFile = await createDriveFile(fileName, localData);
    if (store) store.setDriveMeta({ fileId: createdFile.id, fileName: createdFile.name, ownerMode: "admin" });
    emitStatus("connected", "Saved new family file to Google Drive");
    return { fileId: createdFile.id, remoteData: localData, created: true };
  }

  async function openSharedFilePicker() {
    const cfg = getConfig();
    if (!isConfigured()) {
      throw new Error("Add GOOGLE_CLIENT_ID in config.js first.");
    }
    if (!cfg.GOOGLE_API_KEY || !cfg.GOOGLE_API_KEY.trim()) {
      throw new Error("Add GOOGLE_API_KEY in config.js to open the shared file picker.");
    }

    const token = await ensureToken(false);
    if (!currentGoogleUser) {
      await fetchGoogleProfile(token);
    }
    await ensurePickerApi();

    return new Promise((resolve, reject) => {
      const sharedView = new google.picker.DocsView(google.picker.ViewId.DOCS)
        .setOwnedByMe(false)
        .setIncludeFolders(true)
        .setQuery("SmartPantry_Family.json");

      const allJsonView = new google.picker.DocsView(google.picker.ViewId.DOCS)
        .setIncludeFolders(true)
        .setMimeTypes("application/json");

      const picker = new google.picker.PickerBuilder()
        .setAppId(cfg.GOOGLE_CLIENT_ID.split("-")[0])
        .setOAuthToken(token)
        .setDeveloperKey(cfg.GOOGLE_API_KEY.trim())
        .setTitle("Select Shared SmartPantry_Family.json")
        .addView(sharedView)
        .addView(allJsonView)
        .setCallback(async (data) => {
          if (data.action === google.picker.Action.PICKED) {
            try {
              const doc = data.docs[0];
              const remote = await downloadFileById(doc.id);
              const store = getStore();
              if (store) {
                store.setDriveMeta({ fileId: doc.id, fileName: doc.name, ownerMode: "shared" });
                store.joinSharedFamily(remote, currentGoogleUser);
              }
              emitStatus("connected", `Joined shared family file (${doc.name})`);
              resolve({ fileId: doc.id, data: remote });
            } catch (err) {
              emitStatus("error", err.message);
              reject(err);
            }
          } else if (data.action === google.picker.Action.CANCEL) {
            reject(new Error("File selection cancelled."));
          }
        })
        .build();

      picker.setVisible(true);
    });
  }

  async function syncNow(opts) {
    const silent = Boolean(opts && opts.silent);
    const store = getStore();
    if (!store) return { ok: false, status: "no_store", message: "Store not loaded" };
    if (!isConfigured()) {
      emitStatus("local", "Local Mode (Add Client ID for Drive Sync)");
      return { ok: false, status: "unconfigured", message: "Google Drive Client ID not configured." };
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      emitStatus("offline", "Offline (saved on device)");
      return { ok: false, status: "offline", message: "Device is offline." };
    }

    const token = await ensureToken(silent);
    if (!token) {
      emitStatus("disconnected", "Sign in to sync Drive");
      return { ok: false, status: "auth_required", message: "Google sign-in needed." };
    }

    emitStatus("syncing", "Syncing with Google Drive...");
    try {
      const local = store.load();
      let meta = store.getDriveMeta();
      let fileId = meta.fileId;
      let remoteData = null;

      if (fileId) {
        remoteData = await downloadFileById(fileId);
      } else {
        const res = await findOrCreateFamilyFile();
        fileId = res.fileId;
        remoteData = res.remoteData;
      }

      if (!fileId) {
        emitStatus("local", "No family file yet");
        return { ok: false, status: "no_file", message: "Create a family account first." };
      }

      const merged = remoteData && remoteData.family
        ? store.mergeFamilyData(local, remoteData)
        : local;

      store.save(merged);
      await uploadUpdatedContent(fileId, merged);

      const syncedAt = new Date().toISOString();
      store.setDriveMeta({ lastSyncedAt: syncedAt });
      emitStatus("connected", "Synced just now");
      return { ok: true, status: "synced", lastSyncedAt: syncedAt, data: merged };
    } catch (err) {
      emitStatus("error", err.message || "Sync failed");
      return { ok: false, status: "error", message: err.message };
    }
  }

  async function shareFileWithEmail(email) {
    const store = getStore();
    if (!store || !store.isAdmin()) {
      throw new Error("Only the Family Admin can share access.");
    }
    if (!isConfigured()) {
      return { localOnly: true, permissionId: null };
    }
    let meta = store.getDriveMeta();
    if (!meta.fileId) {
      const found = await findOrCreateFamilyFile();
      meta.fileId = found.fileId;
    }
    if (!meta.fileId) throw new Error("Drive file not found yet. Sync with Google Drive first.");

    const perm = await driveFetchJson(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(meta.fileId)}/permissions?sendNotificationEmail=true&fields=id`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "user",
          role: "writer",
          emailAddress: email.trim().toLowerCase()
        })
      }
    );
    return { localOnly: false, permissionId: perm && perm.id ? perm.id : null };
  }

  async function revokeFilePermission(permissionId) {
    const store = getStore();
    if (!store || !store.isAdmin()) {
      throw new Error("Only the Family Admin can revoke member access.");
    }
    if (!permissionId || !isConfigured()) return true;
    const meta = store.getDriveMeta();
    if (!meta.fileId) return true;

    await driveFetchJson(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(meta.fileId)}/permissions/${encodeURIComponent(permissionId)}`,
      { method: "DELETE" }
    );
    return true;
  }

  async function deleteDriveFile() {
    const store = getStore();
    if (!store || !store.isAdmin()) {
      throw new Error("Only the Family Admin can delete the family Drive file.");
    }
    const meta = store.getDriveMeta();
    if (isConfigured() && meta.fileId && isSignedIn()) {
      try {
        await driveFetchJson(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(meta.fileId)}`, {
          method: "DELETE"
        });
      } catch (e) {
        // Proceed with local cleanup even if file was already deleted in Drive
      }
    }
    return true;
  }

  const DriveSync = {
    isConfigured,
    isSignedIn,
    getGoogleUser,
    onStatusChange,
    signInWithGoogle,
    findOrCreateFamilyFile,
    openSharedFilePicker,
    syncNow,
    shareFileWithEmail,
    revokeFilePermission,
    deleteDriveFile
  };

  if (typeof window !== "undefined") window.DriveSync = DriveSync;
  if (typeof root !== "undefined") root.DriveSync = DriveSync;
  if (typeof module !== "undefined" && module.exports) module.exports = DriveSync;
})(typeof globalThis !== "undefined" ? globalThis : this);
