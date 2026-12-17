const { withAppBuildGradle } = require('expo/config-plugins');

/**
 * Windows stops at 260 characters in a path, and React Native's C++ build goes past
 * that in all but the shortest folders. Expo raises CMake's limit to 1024, which needs
 * Windows' long path setting. This works without it: CMake shortens the names to fit
 * 240, and builds in .gradle in the user's home, as it can't shorten the folder itself.
 */
const BLOCK = `
if (System.getProperty("os.name").startsWith("Windows")) {
  android {
    defaultConfig { externalNativeBuild { cmake { arguments "-DCMAKE_OBJECT_PATH_MAX=240" } } }
    externalNativeBuild { cmake { buildStagingDirectory = new File(gradle.gradleUserHomeDir, "ultron") } }
  }
}
`;

module.exports = (config) =>
  withAppBuildGradle(config, (c) => {
    if (!c.modResults.contents.includes('CMAKE_OBJECT_PATH_MAX')) c.modResults.contents += BLOCK;
    return c;
  });
