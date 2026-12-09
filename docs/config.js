/**
 * SmartPantry v2 Configuration
 *
 * Non-technical setup instructions are in ./MAINTAINER_GUIDE.md.
 * Leaving optional keys empty ("") runs the app immediately in Offline/Local mode.
 */
(function (root) {
  const SMARTPANTRY_CONFIG = {
    APP_NAME: "SmartPantry",
    APP_VERSION: "2.0.0",
    // Paste your free Google Cloud OAuth 2.0 Web Client ID to enable 1-Tap Google Sign-In & Drive Sync:
    GOOGLE_CLIENT_ID: "676243703893-sv08d0124dfvmele4b4vhb722b56ao2t.apps.googleusercontent.com",
    // Paste your free Google Cloud Browser API Key (for Google Picker so family members can join):
    GOOGLE_API_KEY: "AIzaSyDFR7t9qaj4jlRMpNwYJGGAIrAfDFAZfRA",
    // Paste your free Google Apps Script Web App URL (from founder-sheet-script.gs) to collect anonymous insights in Google Sheets:
    ANALYTICS_WEBHOOK_URL: "https://script.google.com/macros/s/AKfycbzLESShe4NKyNZbAqy8fhEXwX8mUnrm-r33D9o6UIo5g1MxaQh_IoAzwFy_DhtLArW6/exec",
    // Optional Firebase Web Config (leave null if using only Google Sheet insights):
    FIREBASE_CONFIG: null,
    DRIVE_FILE_NAME: "SmartPantry_Family.json",
    DRIVE_SCOPE: "https://www.googleapis.com/auth/drive.file openid email profile"
  };

  if (typeof window !== "undefined") {
    window.SMARTPANTRY_CONFIG = SMARTPANTRY_CONFIG;
  }
  if (typeof root !== "undefined") {
    root.SMARTPANTRY_CONFIG = SMARTPANTRY_CONFIG;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = SMARTPANTRY_CONFIG;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
