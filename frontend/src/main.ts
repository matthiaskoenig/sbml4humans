import { watchApplicationFiles } from "@/deployment";
import { startupError } from "@/startup";
import { toAppError } from "@/errors";
import { embeddedFile } from "@/parsing/embedded";
import { createPinia } from "pinia";
import { createApp } from "vue";

import App from "@/App.vue";
import { vTooltip } from "@/directives/tooltip";
import { rememberedModelUrl } from "@/report/sourceUrl";
import { router } from "@/router";
import "@/assets/main.css";

watchApplicationFiles();
const app = createApp(App);
rememberedModelUrl(); // Discard sensitive cached addresses.
app.use(createPinia());
app.use(router);
app.directive("tooltip", vTooltip);

app.mount("#app");

/** Consume the inert payload once, then release its base64 text before parsing. */
async function openEmbedded(element: HTMLElement): Promise<void> {
  let payload = element.textContent!;
  element.textContent = "";
  element.remove();
  try {
    const file = await embeddedFile(payload);
    payload = "";
    const { useReportStore } = await import("@/stores/report");
    await router.isReady();
    await useReportStore().loadFile(file);
    await router.replace({ name: "report", query: router.currentRoute.value.query });
  } catch (error) {
    startupError.value = toAppError(error);
  }
}
const embedded = document.getElementById("sbml4humans-source");
if (embedded?.textContent && !embedded.textContent.startsWith("__")) void openEmbedded(embedded);
