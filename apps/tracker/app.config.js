/**
 * Adds Firebase (needed for push on Android) when google-services.json is present, so builds without it still work.
 * Get it from the Firebase console (project "veetrax", Android app com.sasvata.veetrax.tracker) and place it next to
 * app.json; the build script copies it from C:\Build\tracker-google-services.json. It is git-ignored.
 */
const fs = require('fs');
const path = require('path');

module.exports = ({ config }) => {
  const file = process.env.GOOGLE_SERVICES_JSON || './google-services.json';
  if (fs.existsSync(path.resolve(__dirname, file))) config.android = { ...config.android, googleServicesFile: file };
  return config;
};
