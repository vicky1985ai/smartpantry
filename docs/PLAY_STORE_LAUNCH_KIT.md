# SmartPantry — Google Play Store Launch Kit

Everything you need to upload, verify, test, and publish **SmartPantry (`in.smartpantry.app`, v2.0.0, Target API 36)** on the **Google Play Console** with **₹0/month server cost**.

---

## 1. Ready-to-Upload Files on Your Laptop

| Play Console Field | Local File Path | Notes |
| :--- | :--- | :--- |
| **App Bundle (`.aab`)** *(Upload to Play Console)* | `D:\grocery app\android-twa\playstore-kit\SmartPantry-v2.0.0-playstore.aab` | Signed release bundle (`targetSdk = 36`, Android 16 ready) |
| **Test Installer (`.apk`)** *(Install directly on your phone)* | `D:\grocery app\android-twa\playstore-kit\SmartPantry-v2.0.0-test.apk` | Sideloadable APK for quick personal verification |
| **App Icon (512×512 PNG)** | `D:\grocery app\docs\icons\icon-512.png` | Official **Smart Shelf** icon |
| **Feature Graphic (1024×500 PNG)** | `D:\grocery app\docs\brand\playstore-feature-graphic-1024x500.png` | Mandatory Play Store listing banner |
| **Digital Asset Links (`assetlinks.json`)** | `D:\grocery app\android-twa\playstore-kit\assetlinks.json` | Removes browser bar for true full-screen mode |
| **Privacy Policy URL** | `https://vicky1985ai.github.io/smartpantry/privacy.html` | Live HTTPS URL (HTTP 200 verified) |
| **Terms of Service URL** | `https://vicky1985ai.github.io/smartpantry/terms.html` | Live HTTPS URL (HTTP 200 verified) |
| **Trademark Specimens (IP India)** | `D:\grocery app\docs\brand\trademark-specimen-color.png` & `trademark-specimen-bw.png` | 1024×1024 Class 9 / Class 42 ready |

> **CRITICAL — Back Up Your Upload Key Right Now (1 Minute):**  
> Copy the entire folder **`D:\grocery app\android-twa\keystore\`** (contains `smartpantry-upload.jks` and `signing.properties`) to your **private Google Drive** or a **USB drive**.  
> It is intentionally **excluded from GitHub** for security. You need this key to ship future SmartPantry updates on Google Play.

---

## 2. Copy-Paste Google Play Store Listing

- **App Name** *(30 char max)*:  
  `SmartPantry - Family Grocery`
- **Short Description** *(80 char max)*:  
  `Private family pantry, shopping list, 24h order sync & price radar. Free!`
- **Category:** `Lifestyle` *(or `Food & Drink` / `Shopping`)*
- **Support Email:** `vicky1985ai@gmail.com`
- **Website:** `https://vicky1985ai.github.io/smartpantry/`
- **Price:** `Free` (No Ads, No In-App Purchases)
- **Full Description** *(ready to paste)*:
  ```text
  SmartPantry helps Indian families track groceries, household essentials, stationery, medicines, and monthly budgets — together in real time, with 100% privacy.

  WHY FAMILIES LOVE SMARTPANTRY
  • Private Google Drive Storage: Your family pantry, bills, and profile stay inside YOUR own Google Drive (SmartPantry_Family.json) — never stored on our servers.
  • One Account Per Family (Admin Control): Only the Family Admin can add or remove members via Gmail. Invite your spouse or parents in 1 tap on WhatsApp!
  • Smart +1 / -1 Stock Control & Custom Categories: Track kitchen items, Fridge, Freezer, Pooja Room, Medicine Box, Stationery, or create your own categories & locations.
  • Starred Staples vs. Selective Shopping List: Star favorite brands so they auto-appear on your shopping list when low/empty. Non-starred items wait in the "Empty & Low Picker" for you to choose.
  • 24h Order Sync (Zero Duplicates): Upload PDF invoices, screenshots, or tap Share -> SmartPantry from Zepto, Swiggy Instamart, Blinkit, Amazon, Flipkart, JioMart, BigBasket, DMart & local bills. Order ID + fingerprint locking guarantees no order is ever added twice.
  • Free Offline On-Device OCR & PDF Reading: Your receipt images never leave your phone.
  • Price Radar: Automatically compares prices across stores to show where you saved most.
  • Instant In-App Account Deletion: Full control over your family data anytime.
  ```

---

## 3. Checkbox-by-Checkbox Google Play "Data Safety" Answers

1. **Does your app collect or share any required user data types?** → **Yes** *(for optional anonymized analytics)*
2. **Is all user data encrypted in transit?** → **Yes** *(HTTPS only)*
3. **Do you provide a way for users to request that their data is deleted?** → **Yes** *(In-app: Family & More → Delete Family Account & Data; deletes local storage & Drive file)*
4. **Data Types to Check:**
   - **App info and performance → Diagnostics / App interactions:** Collected = Yes, Shared = No, Optional = Yes *(users can toggle off anytime in Privacy settings)*, Purpose = **Analytics / App functionality** *(anonymized, not linked to name/email/mobile)*.
   - **Personal Info (Name, Email, Phone):** **Not collected by developer** *(stored strictly inside the user's own Google Drive via `drive.file` scope)*.
5. **App Access (for Google Reviewers):** Select *"All functionality is available without special access"* *(reviewers can use Local Mode immediately or Sign in with any Google account)*.
6. **Target Audience:** `18+` (or `13+`, *not* primarily aimed at children).
7. **Content Rating (IARC):** Utility / Productivity / Shopping — No violence, no gambling, no user-generated public chat → receives **Everyone / 3+** rating.

---

## 4. Two-Minute Full-Screen Verification (`assetlinks.json` — Removes Browser Bar!)

For the installed Android app to open **100% full-screen with zero Chrome URL bar**, Google requires a tiny file at:
👉 **`https://vicky1985ai.github.io/.well-known/assetlinks.json`**

1. On GitHub, create a **new Public repository** named **exactly**: **`vicky1985ai.github.io`**
2. Enable **GitHub Pages** on it (**Settings → Pages → Branch: `main`, Folder: `/ (root)` → Save**).
3. Upload **both** files from `D:\grocery app\android-twa\playstore-kit\`:
   - Place **`assetlinks.json`** inside a folder named **`.well-known/`** (so path is `.well-known/assetlinks.json`)
   - Place **`.nojekyll`** at the root of the repository (so GitHub Pages serves the dot-folder!)
4. **Crucial Final Step After First Play Console Upload:**
   - In Google Play Console, go to **Test and release → Setup → App integrity → Play app signing**.
   - Copy Google's **App signing key certificate SHA-256 fingerprint**.
   - Add that second SHA-256 fingerprint into the `sha256_cert_fingerprints` list in `.well-known/assetlinks.json` right beside your upload key fingerprint:
     ```text
     Upload Key SHA-256: 00:31:37:9C:58:B0:D2:0B:17:AF:42:5F:6A:6E:B6:A9:E9:4D:4F:A2:CC:BE:8A:5D:31:85:15:74:A8:D8:DB:DE
     ```
5. Verify in Chrome:
   - `https://vicky1985ai.github.io/.well-known/assetlinks.json` → must open cleanly as JSON (`200 OK`).

---

## 5. First-Time Personal Account Rule: 12 Testers × 14 Consecutive Days

Google requires new personal Play Console accounts to run **1 closed test** before unlocking the public **Production** button:

1. Upload `SmartPantry-v2.0.0-playstore.aab` under **Test and release → Testing → Closed testing → Create new release**.
2. Add **15–16 Gmail addresses** *(buffer above 12 in case someone leaves)* — colleagues, family, relatives, or trusted students.
3. Copy the **Join on Android / Web opt-in link** and send this ready WhatsApp message:
   ```text
   Hi! I built a free, private family grocery app called *SmartPantry* (your data stays in your own Google Drive, zero ads).
   Could you please help me complete its Google Play testing?
   1. Tap this official Play Store opt-in link & click "Become a tester": [PASTE LINK]
   2. Install SmartPantry from Play Store and open it once every few days for 14 days.
   3. Share any honest feedback or ideas inside "Family & More -> Suggest App".
   Thank you so much!
   ```
4. Once **12+ unique testers stay opted in for 14 uninterrupted days**, click **Apply for production** in Play Console, submit the short review questionnaire, and go live worldwide!

---

## 6. How to Build Future Updates (When Bumping Version)

When you make future changes to `docs/` web code, **all Play Store users get the update automatically without rebuilding `.aab`!**  
Only when Google Play asks for an annual `targetSdk` bump:
1. Bump `versionCode` (+1) and `versionName` in `android-twa/app/build.gradle.kts`.
2. Run inside `android-twa\`: `.\gradlew.bat bundleRelease`
3. Upload the new `.aab` to Play Console.
