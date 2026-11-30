import { createPinia } from "pinia";
import { createApp } from "vue";
import { createGtag } from "vue-gtag";

import { analyticsEnabled, gtagSettings } from "@/analytics";
import App from "@/App.vue";
import { vTooltip } from "@/directives/tooltip";
import { rememberedModelUrl } from "@/report/sourceUrl";
import { router } from "@/router";
import "@/assets/main.css";

const app = createApp(App);
rememberedModelUrl(); // Clear sensitive URLs left in storage by older versions.
app.use(createPinia());
app.use(router);
app.directive("tooltip", vTooltip);

if (analyticsEnabled(import.meta.env)) {
  app.use(createGtag(gtagSettings(router)));
}

app.mount("#app");

/** Portable reports contain only the explicitly supplied source, never a local server token. */
const embedded = document.getElementById("sbml4humans-source");
if (embedded?.textContent && !embedded.textContent.startsWith("__")) {
  void (async () => {
    const source = JSON.parse(embedded.textContent!) as { name: string; content: string };
    const compressed = Uint8Array.from(atob(source.content), (c) => c.charCodeAt(0));
    const bytes = await new Response(
      new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip")),
    ).arrayBuffer();
    const { useReportStore } = await import("@/stores/report");
    await router.isReady();
    await useReportStore().loadFile(new File([bytes], source.name));
    await router.replace({ name: "report", query: router.currentRoute.value.query });
  })();
}
