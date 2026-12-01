import { shallowRef } from "vue";

/** A stale tab keeps its model until the reader explicitly reloads application files. */
export const applicationFilesFailed = shallowRef(false);
export function watchApplicationFiles(): void {
  window.addEventListener("vite:preloadError", () => {
    applicationFilesFailed.value = true;
  });
}
export function reloadApplication(): void {
  window.location.reload();
}
