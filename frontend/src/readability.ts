import { ref, watch } from "vue";

import { readStorage, writeStorage } from "@/storage";

export const TEXT_SCALES = [100, 110, 125] as const;
export type TextScale = (typeof TEXT_SCALES)[number];

function validScale(value: number): value is TextScale {
  return TEXT_SCALES.some((scale) => scale === value);
}

const saved = Number(readStorage("sbml4humans.text-scale"));
const textScale = ref<TextScale>(validScale(saved) ? saved : 100);

watch(
  textScale,
  (value) => {
    // Percentages preserve the reader's browser font preference as the starting size.
    document.documentElement.style.fontSize = `${value}%`;
    document.documentElement.dataset.textScale = String(value);
    writeStorage("sbml4humans.text-scale", String(value));
  },
  { immediate: true, flush: "sync" },
);

/** A shared, bounded text preference for controls, tables, math and generated code. */
export function useReadability() {
  return {
    textScale,
    setTextScale: (value: number): void => {
      if (validScale(value)) textScale.value = value;
    },
  };
}
