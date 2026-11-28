import { ref, watch } from "vue";

import { readStorage, writeStorage } from "@/storage";

export type Theme = "dark" | "light";

const theme = ref<Theme>(readStorage("sbml4humans.theme") === "light" ? "light" : "dark");

watch(
  theme,
  (value) => {
    document.documentElement.dataset.theme = value;
    document.documentElement.style.colorScheme = value;
    writeStorage("sbml4humans.theme", value);
  },
  { immediate: true },
);

/** One palette for the application and graph, remembered across visits. */
export function useTheme() {
  return { theme, toggleTheme: () => (theme.value = theme.value === "dark" ? "light" : "dark") };
}
