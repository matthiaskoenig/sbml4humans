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
