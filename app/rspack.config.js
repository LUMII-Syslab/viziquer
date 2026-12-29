const { defineConfig } = require('@meteorjs/rspack');

/**
 * Rspack configuration for Meteor projects.
 *
 * Provides typed flags on the `Meteor` object, such as:
 * - `Meteor.isClient` / `Meteor.isServer`
 * - `Meteor.isDevelopment` / `Meteor.isProduction`
 * - …and other flags available
 *
 * Use these flags to adjust your build settings based on environment.
 */
module.exports = defineConfig(Meteor => {
  return {
    module: {
      rules: [
        // `import text from './file.css?raw'` gives the file's contents as a
        // string (complexTable.js builds a shadow-DOM stylesheet from it).
        // Keep the `test`: a rule without one is merged into the JS rules.
        { test: /\.css$/i, resourceQuery: /raw/, type: 'asset/source' },
      ],
    },
  };
});
