const { withAppBuildGradle } = require("expo/config-plugins");

// Room (expo-updates, async-storage) pulls androidx.sqlite 2.6.0, whose libsqliteJni.so can crash
// on Android phones with 16 KB memory pages (Play Console warning, 2026-12-31). 2.6.1+ is aligned.
// Remove once `./gradlew :app:dependencyInsight --dependency sqlite-bundled` shows 2.6.1+ without it.
const BLOCK = `
dependencies {
    constraints {
        implementation('androidx.sqlite:sqlite-bundled:2.6.2')
    }
}
`;

module.exports = (config) =>
  withAppBuildGradle(config, (mod) => {
    if (!mod.modResults.contents.includes("androidx.sqlite:sqlite-bundled")) {
      mod.modResults.contents += BLOCK;
    }
    return mod;
  });
