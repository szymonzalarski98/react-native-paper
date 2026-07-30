const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// The default resolver.platforms list (`['ios', 'android', 'tvos', 'macos']`) omits `web` even
// though `app.json`'s `web.bundler: "metro"` bundles for it — without `web` here, Metro never
// matches `*.web.ts(x)` platform-extension siblings (e.g.
// `packages/react-native-paper-shape-view/src/RNPaperShapeViewNativeComponent.web.tsx`), so every
// `.web.*` fallback file in this repo is silently ignored on a web build.
config.resolver.platforms = [...config.resolver.platforms, 'web'];

module.exports = config;
