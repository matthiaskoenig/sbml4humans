/// <reference types="vite/client" />

/** The constants the `define` of `vite.config.ts` injects, see `src/build.ts`. */
declare const __APP_VERSION__: string;
declare const __APP_COMMIT__: string;
declare const __SBMLSIM_CORE_VERSION__: string;
declare const __SBML4HUMANS_CORE_VERSION__: string;

/** Present only in a generated standalone report. */
// eslint-disable-next-line no-var
declare var __SBML4HUMANS_READ_WASM__:
  ((url: string) => Promise<Uint8Array<ArrayBuffer>>) | undefined;

/** This glossary must remain a separately emitted JSON asset at every size. */
declare module "*?url&no-inline" {
  const url: string;
  export default url;
}
