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
    // Leave Express out of the server bundle: Meteor loads it from node_modules at
    // run time, as it did before Rspack. Bundled, its view loader
    // (`require(mod)` for template engines, which the /api app never uses) gave
    // "Critical dependency: the request of a dependency is an expression".
    ...(Meteor.isServer && Meteor.compileWithMeteor(['express'])),
    // The dev server's overlay shows every uncaught error and unhandled promise
    // rejection as a full-screen "ERROR" box. Without Rspack these went only to
    // the browser console, and the app has several such errors that predate
    // Rspack (e.g. sparqlForm's dssClientCompleter in a project without a
    // schema), so keep them in the console. Build errors still show.
    // List all three options: the Rspack CLI's default overlay ({ errors: true,
    // warnings: false }) applies only when no overlay is set, and the dev server's
    // own default for an overlay object shows warnings too (the build warnings,
    // e.g. the missing collections, are printed in the terminal anyway).
    ...(Meteor.isClient && Meteor.isDevelopment && {
      devServer: {
        client: { overlay: { errors: true, warnings: false, runtimeErrors: false } },
      },
    }),
  };
});
