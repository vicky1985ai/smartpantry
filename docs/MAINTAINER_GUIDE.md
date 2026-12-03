# SmartPantry v2 — Non-Technical Owner & Maintainer Guide

Welcome! **SmartPantry v2** (`docs/`) is a **100% Zero-Server** application:
- **Hosting cost:** ₹0 forever (GitHub Pages)
- **Database cost:** ₹0 forever (Every family uses their own free Google Drive + device storage)
- **OTP / Auth cost:** ₹0 forever (Google Sign-In / Local Mode)
- **Receipt OCR cost:** ₹0 forever (Offline on-device Tesseract.js)
- **Anonymous Founder Insights cost:** ₹0 forever (Google Apps Script → Google Sheet)

Because everything is plain **HTML + Tailwind CSS + JavaScript** in your GitHub repository, you are **never locked in** to Antigravity or any paid developer platform.

---

## Step 1: Turn On Free 24/7 Hosting (GitHub Pages — 1 Minute)

1. Open your GitHub repository: `https://github.com/vicky1985ai/smartpantry`
2. Click **Settings** (top tab) → **Pages** (left sidebar).
3. Under **Build and deployment → Branch**:
   - Select **`main`**
   - Select folder **`/docs`**
   - Click **Save**.
4. Wait ~60 seconds. Your public app URL will go live forever at:
   👉 **`https://vicky1985ai.github.io/smartpantry/`**
   - Privacy Policy URL (for Google Play Console): `https://vicky1985ai.github.io/smartpantry/privacy.html`
   - Terms URL: `https://vicky1985ai.github.io/smartpantry/terms.html`

> **Installing on Android/iPhone right now:** Open the GitHub Pages URL in Chrome (Android) or Safari (iPhone) and tap **"Add to Home Screen"** / **"Install App"**.

---

## Step 2: Enable Free 1-Tap Google Sign-In & Drive Family Sync (5 Minutes)

Until you add these free keys, SmartPantry works 100% offline in **Local Mode**. To let families sync between Husband & Wife's phones using **their own Google Drive**:

1. Go to [Google Cloud Console](https://console.cloud.google.com/) and create a free project named **SmartPantry**.
2. Go to **APIs & Services → Library**, search and **Enable**:
   - **Google Drive API**
   - **Google Picker API**
3. Go to **APIs & Services → OAuth consent screen**:
   - Choose **External** → Enter App Name (`SmartPantry`), Support Email (`vicky1985ai@gmail.com`).
   - Add Scopes: **`.../auth/drive.file`**, **`openid`**, **`email`**, **`profile`**.
   - Publish App (Note: `drive.file` is **non-sensitive**, so no paid security audit is required!).
4. Go to **APIs & Services → Credentials**:
   - Click **Create Credentials → OAuth client ID → Web application**:
     - Under **Authorized JavaScript origins**, add:
       - `https://vicky1985ai.github.io`
       - `http://localhost` *(for local testing)*
     - Copy the generated **Client ID** (`...apps.googleusercontent.com`).
   - Click **Create Credentials → API key**:
     - Copy the **API Key** (for Google Picker). *(Optional: restrict it to Google Picker API + HTTP referrer `https://vicky1985ai.github.io/*`.)*
5. Open **`docs/config.js`** and paste both values:
   ```javascript
   GOOGLE_CLIENT_ID: "YOUR_CLIENT_ID.apps.googleusercontent.com",
   GOOGLE_API_KEY: "YOUR_API_KEY",
   ```
6. Commit & push to `main` — Drive Sync is live for all families!

---

## Step 3: Collect Anonymous Insights in Your Own Google Sheet (3 Minutes, ₹0 Forever)

Want to see what custom categories/locations families create (e.g., *Medicine Box, Stationery, Pooja Room*), what prices & stores appear across cities, and direct *"What app should we build next?"* suggestions?

1. Create a new Google Sheet in your Google Drive named **`SmartPantry Insights`**.
2. Click **Extensions → Apps Script**.
3. Open [`founder-sheet-script.gs`](./founder-sheet-script.gs), copy everything, and paste it into the Apps Script editor. Press **Ctrl + S**.
4. Click **Deploy → New deployment → Web app**:
   - **Execute as:** Me
   - **Who has access:** Anyone
5. Click **Deploy**, authorize permissions, and copy the **Web app URL** (`https://script.google.com/macros/s/.../exec`).
6. Open **`docs/config.js`** and paste it into:
   ```javascript
   ANALYTICS_WEBHOOK_URL: "https://script.google.com/macros/s/.../exec",
   ```
7. Your Google Sheet will automatically grow 4 Excel-ready tabs: **`Demographics`**, **`Custom_Needs`**, **`Market_Prices`**, and **`App_Ideas_Feedback`** — containing **zero personal identities**!

---

## Step 4: Move Your Existing Render v1 Pantry Items in 30 Seconds

1. Open your current Render app (`https://smartpantry-8bby.onrender.com`) → click **Backup** → **Download Backup File (.json)**.
2. Open SmartPantry v2 (`https://vicky1985ai.github.io/smartpantry/`), create your Family Admin account.
3. Go to **Family & More → Backup & Import** and select that downloaded `.json` file.
4. All your pantry items, categories, locations, shopping list, and price history import automatically!

---

## Step 5: Publish on Google Play Store (Once Ready)

Because `docs/` uses relative paths and includes `manifest.json` + `sw.js`, you can package it for Google Play in two easy ways:

1. **Fastest No-Code Way (`PWABuilder` Trusted Web Activity):**
   - Go to [pwabuilder.com](https://www.pwabuilder.com/), paste `https://vicky1985ai.github.io/smartpantry/`, click **Package for Stores → Android → Generate**.
   - Upload the generated `.aab` to your **Google Play Console** (\$25 one-time fee).
   - Host `assetlinks.json` at `docs/.well-known/assetlinks.json` (PWABuilder gives you the exact content).
2. **Full Native Capacitor Way (Optional Offline ML Kit upgrade):**
   - Initialize Capacitor in the repo with `"webDir": "docs"` and run `npx cap add android` → build release `.aab` in Android Studio.
3. **Play Store Launch Checklist:**
   - Complete the **12 testers × 14 consecutive days** closed test (required for new personal Play Console accounts).
   - Paste Privacy Policy URL: `https://vicky1985ai.github.io/smartpantry/privacy.html`.
   - Declare **Data Safety:** Select anonymized App Activity / Analytics only; link the in-app **Delete Family Account & Data** feature.

---

## File Map (For Any Future AI or Student Helper)

| File | What It Does |
| :--- | :--- |
| `docs/config.js` | Single file containing your Client ID, Picker API Key, and Google Sheet Webhook URL |
| `docs/store.js` | Complete family database, Admin access rules, shopping sync, price radar, backup & Drive merge logic |
| `docs/drive-sync.js` | Google Sign-In, `drive.file` upload/download, Google Picker, and Admin permission sharing |
| `docs/analytics.js` | Strict PII-stripping anonymous event tracker + offline retry queue |
| `docs/ocr.js` | Free on-device Tesseract.js receipt OCR & Indian grocery parser |
| `docs/app.js` | UI controller connecting buttons, modals, search filter, and tabs to `PantryStore` |
| `docs/index.html` | Responsive mobile-first UI (Tailwind CSS + Lucide icons) |
| `docs/founder-sheet-script.gs` | Paste-ready Google Apps Script collecting anonymous insights into Google Sheets |
| `docs/privacy.html` & `terms.html` | Google Play Store & India DPDP compliant policies |
