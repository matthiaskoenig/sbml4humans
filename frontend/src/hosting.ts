/** Runtime paths follow the document, so project and custom-domain hosting use one build. */
const PUBLIC_SITE = "https://matthiaskoenig.github.io/sbml4humans/";
export function siteUrl(path: string): string {
  return new URL(path, location.protocol === "file:" ? PUBLIC_SITE : document.baseURI).href;
}
export function staticUrl(path: string): string {
  if (location.protocol !== "file:") return siteUrl(path);
  // Immutable raw URLs do not redirect when the Pages custom domain changes.
  const revision = /^[a-f0-9]{40}$/.test(__APP_COMMIT__) ? __APP_COMMIT__ : "develop";
  return new URL(
    path,
    `https://raw.githubusercontent.com/matthiaskoenig/sbml4humans/${revision}/frontend/public/`,
  ).href;
}
