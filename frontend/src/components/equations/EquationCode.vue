<script setup lang="ts">
import { CheckIcon, CopyIcon, DownloadIcon, ExternalLinkIcon } from "@lucide/vue";
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";

import { type ApiError, type OdeFormat, toApiError } from "@/api/client";
import HelpButton from "@/components/help/HelpButton.vue";
import ErrorState from "@/components/layout/ErrorState.vue";
import { useReadability } from "@/readability";
import { bindCode, type CodeReference } from "@/report/codeBindings";
import { conceptEntry, conceptKey } from "@/report/glossary";
import { highlight } from "@/report/highlight";
import type { ReportIndex } from "@/report/index";
import { useReportView } from "@/report/view";
import { type OdeCode, useReportStore } from "@/stores/report";

/** The code of the differential equations in a format of sbmlsim-core, the ODE system alone: the
 * backend writes it from the source of the report, which the store sends again once per format
 * and entry. Shiki supplies token colors to the source view, a code too long for it
 * is shown as text. Copy and download take the code shown; the help explains the code and links
 * the formats of sbmlsim-core, which writes custom exports. A failure, the code of a model with an
 * unsupported construct for example, is shown in place of the code. */
const props = defineProps<{ format: OdeFormat; location: string; index: ReportIndex }>();
const store = useReportStore();
const view = useReportView();
const concept = computed(() => (props.format === "antimony" ? "antimonyReport" : "odeDownload"));
const entry = computed(() => conceptEntry(concept.value));
const helpKey = computed(() => conceptKey(concept.value));

/** The page of the formats of sbmlsim-core, where its custom exports are described. */
const ODE_FORMATS_URL = "https://matthiaskoenig.github.io/sbmlsim-core/odes/";

const code = ref<OdeCode | null>(null);
const syntax = shallowRef<Awaited<ReturnType<typeof highlight>>>(null);
const error = ref<ApiError | null>(null);
const copied = ref(false);
let copiedTimer: ReturnType<typeof setTimeout> | undefined;

const { textScale } = useReadability();
const rowHeight = computed(() => {
  const scale = textScale.value;
  const rootFont = getComputedStyle(document.documentElement).fontSize;
  return Math.round(rootFont.endsWith("px") ? Number.parseFloat(rootFont) : (16 * scale) / 100);
});
const VIRTUAL_LIMIT = 1500;
const OVERSCAN = 20;
const viewport = ref<HTMLElement | null>(null);
const scrollTop = ref(0);
const viewportHeight = ref(0);
const lines = computed(() => code.value?.text.split("\n") ?? []);
const bound = computed(() => bindCode(lines.value, props.format, props.index.equationModel));
const selected = computed(() => view.state.value.pk);
const width = computed(() => lines.value.reduce((max, line) => Math.max(max, line.length), 0));
const range = computed(() => {
  const length = lines.value.length;
  if (length <= VIRTUAL_LIMIT) return { start: 0, end: length };
  const first = Math.floor(scrollTop.value / rowHeight.value);
  const visible = Math.ceil(viewportHeight.value / rowHeight.value);
  return {
    start: Math.max(first - OVERSCAN, 0),
    end: Math.min(first + visible + OVERSCAN, length),
  };
});
type Token = NonNullable<typeof syntax.value>[number][number];
interface Part {
  text: string;
  pk?: string;
  style?: { "--code-light"?: string; "--code-dark"?: string };
}

/** Merge syntax token boundaries and source references without splitting a clickable symbol. */
function sourceParts(
  text: string,
  tokens: readonly Token[] | undefined,
  references: readonly CodeReference[],
): Part[] {
  const colors = tokens?.map((token) => token.content).join("") === text ? tokens : [];
  const result: Part[] = [];
  let start = 0;
  let tokenPosition = 0;
  let tokenEnd = colors?.[0]?.content.length ?? 0;
  function append(end: number, pk?: string): void {
    while (start < end) {
      while (tokenEnd <= start && colors && tokenPosition + 1 < colors.length) {
        tokenEnd += colors[++tokenPosition]!.content.length;
      }
      const token = colors?.[tokenPosition];
      const stop = pk || tokenEnd <= start ? end : Math.min(end, tokenEnd);
      result.push({
        text: text.slice(start, stop),
        pk,
        style: token && {
          "--code-light": token.variants.light?.color,
          "--code-dark": token.variants.dark?.color,
        },
      });
      start = stop;
    }
  }
  for (const reference of references) {
    append(reference.start);
    append(reference.end, reference.pk);
  }
  append(text.length);
  return result;
}

const rows = computed(() =>
  lines.value.slice(range.value.start, range.value.end).map((text, offset) => {
    const position = range.value.start + offset;
    return {
      number: position + 1,
      parts: sourceParts(text, syntax.value?.[position], bound.value.lines.get(position) ?? []),
    };
  }),
);
const codeStyle = computed(() => ({
  "--code-row-height": `${rowHeight.value}px`,
  "--code-line-digits": String(lines.value.length).length,
  "--code-source-width": `${width.value}ch`,
  paddingTop: `${range.value.start * rowHeight.value}px`,
  paddingBottom: `${(lines.value.length - range.value.end) * rowHeight.value}px`,
}));

watch(viewport, (element, _, onCleanup) => {
  scrollTop.value = element?.scrollTop ?? 0;
  viewportHeight.value = element?.clientHeight ?? 0;
  if (!element || typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(() => {
    viewportHeight.value = element.clientHeight;
  });
  observer.observe(element);
  onCleanup(() => observer.disconnect());
});

function onScroll(event: Event): void {
  scrollTop.value = (event.currentTarget as HTMLElement).scrollTop;
}

watch(
  rowHeight,
  (height, previous) => {
    const element = viewport.value;
    if (!element) return;
    element.scrollTop = (scrollTop.value * height) / previous;
    scrollTop.value = element.scrollTop;
  },
  { flush: "post" },
);

const selectedStyle = computed(() => {
  const pk = selected.value;
  if (!pk || typeof CSS === "undefined" || !bound.value.first.has(pk)) return "";
  return `.equation-code-source [data-pk="${CSS.escape(pk)}"] { background: var(--color-selected); border-radius: 2px; box-shadow: var(--selection-symbol-shadow); }`;
});

watch(
  [viewport, selected, bound],
  ([element, pk, bindings]) => {
    const target = pk ? bindings.first.get(pk) : undefined;
    if (!element || !pk || target === undefined) return;
    const height = rowHeight.value;
    const first = Math.floor(element.scrollTop / height);
    const end = Math.min(lines.value.length, first + Math.ceil(element.clientHeight / height));
    for (let row = first; row < end; row++) {
      if (bindings.lines.get(row)?.some((reference) => reference.pk === pk)) return;
    }
    element.scrollTop = Math.max(0, target * height - element.clientHeight / 3);
    scrollTop.value = element.scrollTop;
  },
  { flush: "post" },
);

watch(
  () => [props.format, props.location, props.index] as const,
  async ([format, location], _previous, onCleanup) => {
    let stale = false;
    onCleanup(() => {
      stale = true;
    });
    code.value = null;
    syntax.value = null;
    error.value = null;
    try {
      const fetched = await store.odeCode(
        format,
        location,
        props.index.equationModel?.pk !== props.index.mainModel?.pk
          ? props.index.equationModel?.pk
          : undefined,
      );
      if (stale) return;
      code.value = fetched;
      const highlighted = await highlight(fetched.text, format).catch(() => null);
      if (!stale) syntax.value = highlighted;
    } catch (caught) {
      if (!stale) error.value = toApiError(caught);
    }
  },
  { immediate: true },
);

/** The clipboard of the browser, which a page outside a secure context (http on another host
 * than localhost) does not have: the copy button is left out there. */
const canCopy = typeof navigator !== "undefined" && navigator.clipboard !== undefined;

async function copy(): Promise<void> {
  if (!code.value) return;
  try {
    await navigator.clipboard.writeText(code.value.text);
  } catch {
    // the browser refused the clipboard, the download still works
    return;
  }
  copied.value = true;
  clearTimeout(copiedTimer);
  copiedTimer = setTimeout(() => (copied.value = false), 1200);
}

function download(): void {
  if (!code.value) return;
  const url = URL.createObjectURL(new Blob([code.value.text], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = code.value.filename;
  link.click();
  // the browser reads the file once the click is handled
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

onBeforeUnmount(() => clearTimeout(copiedTimer));
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col" data-testid="equations-code">
    <component :is="'style'" v-if="selectedStyle">{{ selectedStyle }}</component>
    <div
      class="workspace-section-header flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-gray-200 bg-gray-50 px-4 py-1.5 text-xs"
    >
      <span class="font-mono text-gray-700" data-testid="equations-code-filename">{{
        code?.filename ?? ""
      }}</span>
      <span v-tooltip.bottom="entry?.summary" class="inline-flex">
        <HelpButton v-if="helpKey" :help-key="helpKey" :label="entry?.label ?? ''" size="sm" />
      </span>
      <span class="ml-auto flex items-center gap-2">
        <a
          v-if="format !== 'antimony'"
          :href="ODE_FORMATS_URL"
          target="_blank"
          rel="noopener"
          class="inline-flex items-center gap-1 text-link hover:underline"
          data-testid="equations-code-sbmlsim-core"
          >Custom exports with sbmlsim-core<ExternalLinkIcon class="size-3" aria-hidden="true"
        /></a>
        <button
          v-if="canCopy"
          type="button"
          class="inline-flex items-center gap-1 rounded border border-gray-300 bg-white px-2 py-0.5 hover:bg-gray-100 disabled:opacity-50"
          :disabled="!code"
          data-testid="equations-code-copy"
          @click="copy"
        >
          <component :is="copied ? CheckIcon : CopyIcon" class="size-3" aria-hidden="true" />
          {{ copied ? "Copied" : "Copy" }}
        </button>
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded border border-gray-300 bg-white px-2 py-0.5 hover:bg-gray-100 disabled:opacity-50"
          :disabled="!code"
          data-testid="equations-code-download"
          @click="download"
        >
          <DownloadIcon class="size-3" aria-hidden="true" />
          Download
        </button>
      </span>
    </div>
    <div v-if="error" data-testid="equations-code-error">
      <p
        v-if="format === 'antimony' && error.status === 422"
        class="px-4 pt-3 text-xs text-gray-600"
      >
        Antimony could not represent this complete model. Check validation findings or choose a
        flattened SBML entry for hierarchical models.
      </p>
      <ErrorState :error="error" />
    </div>
    <p
      v-else-if="!code"
      class="px-4 py-3 text-xs text-gray-500"
      data-testid="equations-code-loading"
    >
      Loading source…
    </p>
    <div
      v-else
      ref="viewport"
      class="equation-code-source min-h-0 min-w-0 flex-1 overflow-auto bg-white text-gray-800"
      role="region"
      aria-label="Generated model source"
      tabindex="0"
      data-testid="equations-code-text"
      @scroll.passive="onScroll"
    >
      <pre
        class="min-w-max font-mono text-[.625rem]"
        :style="codeStyle"
      ><code class="block font-inherit"><span
          v-for="row in rows"
          :key="row.number"
          :data-line="row.number"
          class="equation-code-line"
          data-testid="equation-code-line"
        ><span
            aria-hidden="true"
            :data-line-number="row.number"
            class="equation-code-number sticky left-0 z-10 shrink-0 border-r border-gray-200 bg-gray-50 text-right text-gray-500 select-none"
            data-testid="equation-code-line-number"
          /><span class="equation-code-content"><span
                v-for="(part, k) in row.parts"
                :key="k"
                class="equation-code-token"
                :class="{ 'cursor-pointer hover:underline': part.pk }"
                :data-pk="part.pk"
                :style="part.style"
              >{{ part.text }}</span></span></span></code></pre>
    </div>
  </div>
</template>

<style scoped>
.equation-code-line {
  display: flex;
  height: var(--code-row-height);
  line-height: var(--code-row-height);
}

.equation-code-number {
  width: calc(var(--code-line-digits) * 1ch + 13px);
  padding-right: 5px;
}

.equation-code-number::before {
  content: attr(data-line-number);
}

.equation-code-content {
  box-sizing: content-box;
  min-width: var(--code-source-width);
  padding-inline: 7px;
  white-space: pre;
}

.equation-code-token {
  color: var(--code-light, inherit);
}

:global(:root[data-theme="dark"] .equation-code-token) {
  color: var(--code-dark, inherit);
}
</style>
