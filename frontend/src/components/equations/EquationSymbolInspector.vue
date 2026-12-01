<script setup lang="ts">
import { ArrowDownRightIcon, ChevronRightIcon, XIcon } from "@lucide/vue";
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useId, watch } from "vue";

import { usePanelNavigation } from "@/components/layout/panelNavigation";
import TypeMark from "@/components/misc/TypeMark.vue";
import UnitsView from "@/components/misc/UnitsView.vue";
import { equationDependencies, equationSymbol, symbolFacts } from "@/report/equation-symbols";
import type { EquationOf, ReportIndex } from "@/report/index";
import { initialExpressionLatex, initialValueFor } from "@/report/initial-values";
import { useInspectionNavigation } from "@/report/inspection-navigation";
import { elementLabel } from "@/report/label";
import { renderLatex } from "@/report/latex";

const props = defineProps<{ host: HTMLElement | null; index: ReportIndex | null }>();
const emit = defineEmits<{ select: [pk: string] }>();
const navigate = useInspectionNavigation();
const navigation = usePanelNavigation();
const zoom = computed(() => navigation?.zoom?.value ?? 1);
const gap = 5;
const id = `equation-symbol-${useId()}`;
const card = ref<HTMLElement | null>(null);
const anchor = shallowRef<HTMLElement | null>(null);
const path = ref<string[]>([]);
const trace = ref(false);
const pk = computed(() => path.value.at(-1));
const element = computed(() => (pk.value ? props.index?.get(pk.value) : undefined));
const facts = computed(() => (element.value ? symbolFacts(element.value) : []));
const initial = computed(() => initialValueFor(props.index?.odeSystem ?? null, pk.value));
const initialLabel = computed(() => {
  if (initial.value?.kind === "literal") return "Declared initial value";
  if (initial.value?.kind === "expression") {
    return initial.value.equation.origin === "initial_assignment"
      ? "Initial assignment"
      : "Initial value conversion";
  }
  return "Initial value";
});
const initialHtml = computed(() => {
  if (initial.value?.kind !== "expression") return null;
  const latex = initialExpressionLatex(initial.value.equation, 2000);
  return latex ? renderLatex(latex) : null;
});
const definitions = computed(() =>
  pk.value && props.index ? props.index.equationsOf(pk.value) : [],
);
const dependencies = computed(() =>
  trace.value && pk.value && props.index ? equationDependencies(props.index, pk.value) : null,
);
let dismissTimer: ReturnType<typeof setTimeout> | undefined;
let ignoreFocus = false;
let pointerInside = false;

function clearDismiss(): void {
  clearTimeout(dismissTimer);
}

function close(restoreFocus = false): void {
  clearDismiss();
  const previous = anchor.value;
  previous?.removeAttribute("aria-expanded");
  previous?.removeAttribute("aria-controls");
  anchor.value = null;
  path.value = [];
  trace.value = false;
  pointerInside = false;
  if (restoreFocus && previous?.isConnected) {
    ignoreFocus = true;
    previous.focus({ preventScroll: true });
    ignoreFocus = false;
  }
}

function activeDocument(): Document {
  return anchor.value?.ownerDocument ?? props.host?.ownerDocument ?? document;
}

function dismissSoon(): void {
  clearDismiss();
  dismissTimer = setTimeout(() => {
    if (
      !pointerInside &&
      !anchor.value?.contains(activeDocument().activeElement) &&
      !card.value?.contains(activeDocument().activeElement)
    )
      close();
  }, 150);
}

function inspectionAnchor(target: EventTarget | null): HTMLElement | null {
  return (
    equationSymbol(target) ??
    ((target as Element | null)?.nodeType === 1
      ? (target as Element).closest<HTMLElement>("[data-initial-symbol]")
      : null)
  );
}

function show(symbol: HTMLElement): void {
  const key = symbol.dataset.initialSymbol ?? symbol.dataset.pk;
  if (!key || !props.index?.has(key)) return;
  clearDismiss();
  if (anchor.value === symbol) return;
  close();
  anchor.value = symbol;
  symbol.setAttribute("aria-expanded", "true");
  symbol.setAttribute("aria-controls", id);
  path.value = [key];
}

function place(): void {
  const target = anchor.value;
  const popup = card.value;
  if (!target || !popup) return;
  if (!target.isConnected || !target.getClientRects().length) {
    close();
    return;
  }
  const box = target.getBoundingClientRect();
  const { width, height } = popup.getBoundingClientRect();
  const { innerWidth, innerHeight } = activeDocument().defaultView ?? window;
  const x = Math.max(gap, Math.min(box.left, innerWidth - width - gap));
  const below = box.bottom + gap;
  const y = below + height <= innerHeight - gap ? below : Math.max(gap, box.top - height - gap);
  // A fixed top-layer popover inherits the panel zoom, including its position.
  popup.style.left = `${x / zoom.value}px`;
  popup.style.top = `${y / zoom.value}px`;
}

function over(event: PointerEvent): void {
  if (event.pointerType === "touch" || card.value?.contains(activeDocument().activeElement)) return;
  const symbol = inspectionAnchor(event.target);
  if (symbol) show(symbol);
}

function out(event: PointerEvent): void {
  if (anchor.value === inspectionAnchor(event.target)) dismissSoon();
}

function focus(event: FocusEvent): void {
  if (ignoreFocus) return;
  const symbol = inspectionAnchor(event.target);
  if (symbol) show(symbol);
}

function enterCard(): void {
  void nextTick(() => card.value?.querySelector<HTMLElement>("button, a")?.focus());
}

function click(event: MouseEvent): void {
  const hint = inspectionAnchor(event.target);
  if (!hint?.dataset.initialSymbol) return;
  show(hint);
  enterCard();
}

function keyboard(event: KeyboardEvent): void {
  const symbol = inspectionAnchor(event.target);
  if (
    event.key === "Escape" &&
    anchor.value &&
    (symbol || card.value?.contains(activeDocument().activeElement))
  ) {
    event.preventDefault();
    event.stopPropagation();
    close(true);
    return;
  }
  const key = symbol?.dataset.initialSymbol ?? symbol?.dataset.pk;
  if (!symbol || !key || !props.index?.has(key)) return;
  if (event.key === "ArrowDown") {
    event.preventDefault();
    show(symbol);
    enterCard();
  } else if (!symbol.dataset.initialSymbol && (event.key === "Enter" || event.key === " ")) {
    event.preventDefault();
    close();
    emit("select", key);
  }
}

function escapeOutside(event: KeyboardEvent): void {
  if (event.key === "Escape") close();
}

function follow(target: string): void {
  const seen = path.value.indexOf(target);
  if (seen >= 0) path.value = path.value.slice(0, seen + 1);
  else path.value = [...path.value.slice(-5), target];
  void nextTick(() =>
    card.value?.querySelector<HTMLElement>("[data-testid=equation-symbol-trace]")?.focus(),
  );
}

function openEquation(row: EquationOf): void {
  const variable = row.equation.variable;
  if (!navigate || !props.index?.has(variable ?? "") || !variable) return;
  const entry = props.index.location;
  close();
  void navigate({
    kind: "equation",
    entry,
    pk: variable,
    field: row.section,
    position: row.position,
  });
}

function selectElement(): void {
  const target = pk.value;
  if (!target) return;
  close();
  emit("select", target);
}

watch(
  () => props.host,
  (host, _, onCleanup) => {
    if (!host) return;
    host.addEventListener("pointerover", over);
    host.addEventListener("pointerout", out);
    host.addEventListener("focusin", focus);
    host.addEventListener("focusout", dismissSoon);
    host.addEventListener("click", click);
    host.addEventListener("keydown", keyboard);
    onCleanup(() => {
      host.removeEventListener("pointerover", over);
      host.removeEventListener("pointerout", out);
      host.removeEventListener("focusin", focus);
      host.removeEventListener("focusout", dismissSoon);
      host.removeEventListener("click", click);
      host.removeEventListener("keydown", keyboard);
      close();
    });
  },
  { immediate: true },
);

watch(
  anchor,
  (target, _, onCleanup) => {
    if (!target || !card.value) return;
    const popup = card.value;
    const doc = target.ownerDocument;
    const view = doc.defaultView ?? window;
    if (popup.showPopover && !popup.matches(":popover-open")) popup.showPopover();
    place();
    const observer =
      typeof view.ResizeObserver === "undefined" ? null : new view.ResizeObserver(place);
    observer?.observe(popup);
    const mutation =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(() => {
            if (!target.isConnected) close();
          });
    if (props.host) mutation?.observe(props.host, { childList: true, subtree: true });
    view.addEventListener("resize", place);
    view.addEventListener("scroll", place, true);
    doc.addEventListener("keydown", escapeOutside);
    onCleanup(() => {
      observer?.disconnect();
      mutation?.disconnect();
      view.removeEventListener("resize", place);
      view.removeEventListener("scroll", place, true);
      doc.removeEventListener("keydown", escapeOutside);
      if (popup.hidePopover && popup.matches(":popover-open")) popup.hidePopover();
    });
  },
  { flush: "post" },
);

watch(zoom, place, { flush: "post" });
watch(
  () => props.index,
  () => close(),
);
onBeforeUnmount(() => close());
</script>

<template>
  <div
    :id="id"
    ref="card"
    popover="manual"
    role="region"
    aria-label="Equation symbol"
    class="symbol-card fixed m-0 w-max overflow-auto rounded border border-gray-300 p-2 text-xs text-gray-900 shadow-lg"
    :style="{
      maxWidth: `min(22rem, calc((100vw - ${2 * gap}px) / ${zoom}))`,
      maxHeight: `min(24rem, calc((100dvh - ${2 * gap}px) / ${zoom}))`,
    }"
    data-testid="equation-symbol-inspector"
    @pointerenter="
      pointerInside = true;
      clearDismiss();
    "
    @pointerleave="
      pointerInside = false;
      dismissSoon();
    "
  >
    <template v-if="element && pk">
      <div class="mb-1 flex items-start justify-between gap-2">
        <button
          type="button"
          class="inline-flex min-h-6 items-center gap-1 rounded font-mono text-link hover:underline"
          :aria-label="`Open ${elementLabel(index, pk) ?? pk} in Details`"
          @click="selectElement"
        >
          <TypeMark v-if="element.sbmlType" :type="element.sbmlType" />
          {{ elementLabel(index, pk) }}
        </button>
        <button
          type="button"
          class="inline-grid size-6 place-items-center rounded hover:bg-gray-100"
          aria-label="Close symbol inspection"
          @click="close(true)"
        >
          <XIcon class="size-3.5" aria-hidden="true" />
        </button>
      </div>
      <div
        v-if="initial"
        class="mb-1 rounded bg-gray-50 px-1.5 py-1"
        data-testid="equation-symbol-initial"
      >
        <p class="text-gray-600"><span class="mr-1 font-mono">t₀</span>{{ initialLabel }}</p>
        <p v-if="initial.kind === 'literal'" class="font-mono break-words">{{ initial.value }}</p>
        <p v-else-if="initial.kind === 'missing'" class="text-gray-600">not specified</p>
        <!-- eslint-disable vue/no-v-html -->
        <p v-else-if="initialHtml" class="overflow-x-auto py-0.5" v-html="initialHtml" />
        <!-- eslint-enable vue/no-v-html -->
        <p v-else class="text-gray-600">Expression exceeds the preview limit.</p>
      </div>
      <dl v-if="facts.length" class="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-2 gap-y-0.5">
        <template v-for="{ label, value, latex } in facts" :key="label">
          <dt class="text-gray-600">{{ label }}</dt>
          <dd class="font-mono break-words">
            <UnitsView v-if="latex" :latex="value" :units="value" />
            <template v-else>{{ value }}</template>
          </dd>
        </template>
      </dl>
      <ul
        v-if="definitions.length"
        aria-label="Defining equations"
        class="mt-1 list-inside list-disc"
      >
        <li
          v-for="({ section, position, equation }, occurrence) in definitions.slice(0, 6)"
          :key="`${section}:${position}:${occurrence}`"
        >
          <button
            v-if="navigate"
            type="button"
            class="text-link hover:underline"
            @click="openEquation({ section, position, equation })"
          >
            {{ equation.origin.replaceAll("_", " ") }}
          </button>
          <span v-else>{{ equation.origin.replaceAll("_", " ") }}</span>
        </li>
        <li v-if="definitions.length > 6" class="text-gray-500">
          {{ definitions.length - 6 }} additional definitions
        </li>
      </ul>
      <button
        type="button"
        class="my-1 inline-flex min-h-6 items-center gap-1 rounded text-link hover:underline"
        :aria-expanded="trace"
        data-testid="equation-symbol-trace"
        @click="trace = !trace"
      >
        <ArrowDownRightIcon class="size-3.5" aria-hidden="true" /> Trace dependencies
      </button>
      <div
        v-if="dependencies"
        class="space-y-1 border-t border-gray-200 pt-1"
        data-testid="equation-symbol-path"
      >
        <div
          v-if="path.length > 1"
          class="flex flex-wrap items-center gap-1"
          role="group"
          aria-label="Dependency path"
        >
          <template v-for="(node, i) in path" :key="node">
            <ChevronRightIcon v-if="i" class="size-3" aria-hidden="true" />
            <button
              v-if="node !== pk"
              type="button"
              class="font-mono text-link hover:underline"
              @click="follow(node)"
            >
              {{ elementLabel(index, node) }}
            </button>
            <span v-else class="font-mono">{{ elementLabel(index, node) }}</span>
          </template>
        </div>
        <div
          v-for="{ label, links } in [
            { label: 'Reads', links: dependencies.reads },
            { label: 'Read by', links: dependencies.readers },
          ]"
          :key="label"
        >
          <span class="text-gray-600">{{ label }}</span>
          <ul v-if="links.pks.length" class="flex flex-wrap gap-x-2">
            <li v-for="node in links.pks" :key="node">
              <button
                type="button"
                class="font-mono text-link hover:underline"
                @click="follow(node)"
              >
                {{ elementLabel(index, node) }}
              </button>
            </li>
            <li v-if="links.more" class="text-gray-500">Additional references omitted</li>
          </ul>
          <span v-else class="ml-1 text-gray-500">No linked expressions</span>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.symbol-card {
  inset: 0 auto auto 0;
  background: var(--workspace-panel, var(--color-white));
}
</style>
