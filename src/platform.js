/** True inside the Android WebView app (the shell injects window.AndroidBridge; see android/src/.../MainActivity.java). */
export const bridge = window.AndroidBridge && window.AndroidBridge.isApp && window.AndroidBridge.isApp() ? window.AndroidBridge : null;
/** Public address of the game: shared links and snapshot metadata must not carry the app's private https://appassets.drift.local origin. */
export const siteUrl = bridge ? 'https://lordvlad.github.io/drift-sub/' : location.origin + location.pathname;
