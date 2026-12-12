/** The version of the application, the `version` of `frontend/package.json`, injected by the
 * `define` of `vite.config.ts`. */
export const APP_VERSION: string = __APP_VERSION__;

/** The commit the application was built from, injected by the `define` of `vite.config.ts` from
 * `VITE_COMMIT` or from the head of the repository. It is empty when the build knows neither,
 * for example in a container which copies the sources without the repository. */
export const APP_COMMIT: string = __APP_COMMIT__;

/** The release of sbmlsim-core, which simulates the models, as installed from npm, injected by
 * the `define` of `vite.config.ts`. */
export const SBMLSIM_CORE_VERSION: string = __SBMLSIM_CORE_VERSION__;

/** The release of sbml4humans-core, which reads the SBML and builds the report, as vendored in
 * `vendor/sbml4humans-core` (or previewed), injected by the `define` of `vite.config.ts`. */
export const SBML4HUMANS_CORE_VERSION: string = __SBML4HUMANS_CORE_VERSION__;
