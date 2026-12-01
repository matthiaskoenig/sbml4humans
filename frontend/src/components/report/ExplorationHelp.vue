<script setup lang="ts">
import { CircleHelpIcon, XIcon } from "@lucide/vue";
import { onBeforeUnmount, onMounted, ref, useId } from "vue";

import { useReadability } from "@/readability";
import { conceptEntry } from "@/report/glossary";

const dialog = ref<HTMLDialogElement | null>(null);
const titleId = useId();
const { textScale, setTextScale } = useReadability();
const neighborhood = conceptEntry("networkNeighborhood");
const hierarchy = conceptEntry("networkHierarchy");
const equationInspection = conceptEntry("equationInspection");
let previousFocus: HTMLElement | null = null;

function open(): void {
  if (!dialog.value || dialog.value.open) return;
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  dialog.value.showModal();
}

function close(): void {
  dialog.value?.close();
}

function restoreFocus(): void {
  if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  previousFocus = null;
}

function onKeydown(event: KeyboardEvent): void {
  const target = event.target instanceof Element ? event.target : null;
  if (
    event.defaultPrevented ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.key !== "?" ||
    target?.closest(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]',
    )
  )
    return;
  event.preventDefault();
  if (dialog.value?.open) close();
  else open();
}

function backdrop(event: MouseEvent): void {
  if (event.target !== dialog.value || !dialog.value) return;
  const bounds = dialog.value.getBoundingClientRect();
  if (
    event.clientX < bounds.left ||
    event.clientX > bounds.right ||
    event.clientY < bounds.top ||
    event.clientY > bounds.bottom
  )
    close();
}

onMounted(() => document.addEventListener("keydown", onKeydown));
onBeforeUnmount(() => document.removeEventListener("keydown", onKeydown));
</script>

<template>
  <button
    v-tooltip.bottom="'Exploration help and text size (?)'"
    type="button"
    class="workspace-icon-button mr-1 size-8"
    aria-label="Exploration help and text size"
    aria-haspopup="dialog"
    data-testid="exploration-help"
    @click="open"
  >
    <CircleHelpIcon class="size-4" aria-hidden="true" />
  </button>
  <dialog
    ref="dialog"
    :aria-labelledby="titleId"
    class="exploration-help-dialog m-auto max-h-[85dvh] w-[min(42rem,calc(100vw-2rem))] overflow-auto rounded border border-gray-300 bg-white p-0 text-gray-900 shadow-xl backdrop:bg-black/60"
    data-testid="exploration-help-dialog"
    @close="restoreFocus"
    @click="backdrop"
  >
    <header
      class="sticky top-0 z-10 flex items-center gap-3 border-b border-gray-200 bg-white px-4 py-2"
    >
      <h2 :id="titleId" class="min-w-0 flex-1 text-sm font-semibold">Explore SBML</h2>
      <button
        type="button"
        class="workspace-icon-button"
        aria-label="Close exploration help"
        data-testid="exploration-help-close"
        autofocus
        @click="close"
      >
        <XIcon class="size-4" aria-hidden="true" />
      </button>
    </header>
    <div class="space-y-4 p-4 text-[0.8125rem] leading-relaxed">
      <p>Select a graph object, table row or equation symbol to inspect it across the workspace.</p>
      <label class="flex flex-wrap items-center gap-3 border-b border-gray-200 pb-3">
        <span class="font-semibold">Text size</span>
        <select
          :value="textScale"
          class="rounded border border-gray-300 bg-white px-2 py-1 text-xs"
          data-testid="exploration-text-scale"
          @change="setTextScale(Number(($event.target as HTMLSelectElement).value))"
        >
          <option :value="100">Compact · 100%</option>
          <option :value="110">Comfortable · 110%</option>
          <option :value="125">Large · 125%</option>
        </select>
        <span class="text-xs text-gray-500">Remembered in this browser.</span>
      </label>
      <dl
        class="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[max-content_minmax(0,1fr)] sm:gap-y-3"
      >
        <dt class="font-semibold">Network</dt>
        <dd>
          Drag a node to adjust its position; drag the background to pan. Selection actions
          {{ neighborhood?.summary }}. Groups {{ hierarchy?.summary }}. Cofactors in Options splits
          currency species into linked visual copies and merges them back. Straight edges keep their
          terminal markers aligned during movement.
        </dd>
        <dt class="font-semibold">Projections</dt>
        <dd>
          Choose a projection in the Network heading. Reveal switches to a projection that contains
          the selected object.
        </dd>
        <dt class="font-semibold">Search</dt>
        <dd>
          Search IDs, names, annotations, values and equations. Enable
          <strong>Filter all views</strong> to filter tables and math and dim unrelated graph
          content. Clear search to restore the full views.
        </dd>
        <dt class="font-semibold">Tables and maps</dt>
        <dd>
          Choose Nodes or Edges in Tables to inspect graph relationships, choose columns or show
          only the selection. The palette button in Network maps these values to colors, node sizes
          and edge widths, with legends and a reset to the SBML style.
        </dd>
        <dt class="font-semibold">Scopes</dt>
        <dd class="space-y-1">
          <p>
            Combine ordinary text with <code>type:species</code>, <code>compartment:cell</code> or
            <code>model:body</code>. Quote names containing spaces, such as
            <code>compartment:"blood plasma"</code>.
          </p>
          <p class="text-xs text-gray-500">
            Scope values use the IDs or names declared by the model.
          </p>
        </dd>
        <dt class="font-semibold">Equations</dt>
        <dd>
          Hover or focus a linked symbol to {{ equationInspection?.summary }}. Equation actions
          expand individual formulas; Options in the header sets the defaults.
        </dd>
        <dt class="font-semibold">Details</dt>
        <dd>
          Read source attributes and described annotations, followed by validation findings. XML
          shows the selected object's source.
        </dd>
        <dt class="font-semibold">Simulation</dt>
        <dd>
          ODE models start with an automatic 0–10 preview. Table inputs change the experiment, while
          source values remain unchanged. Green sync means the curves match the inputs. Press Enter
          after changing Start or End. Play or scrub the curves, and enable network mappings to
          follow their values on the graph. Equations Options can hide live values.
        </dd>
        <dt class="font-semibold">Panels</dt>
        <dd>
          Drag dividers to resize panels. Each heading offers collapse, content zoom and a separate
          window that keeps the same selections and simulation. Closing that window restores the
          panel. Ctrl/Command plus the wheel zooms the panel under the pointer.
        </dd>
      </dl>
      <section class="border-t border-gray-200 pt-3" aria-label="Keyboard shortcuts">
        <h3 class="mb-2 font-semibold">Keyboard</h3>
        <dl class="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-[max-content_minmax(0,1fr)]">
          <dt><kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>K</kbd></dt>
          <dd>Focus search.</dd>
          <dt><kbd>F</kbd></dt>
          <dd>Fit the graph while the graph has focus.</dd>
          <dt><kbd>+</kbd> / <kbd>−</kbd></dt>
          <dd>Zoom the focused graph.</dd>
          <dt>Arrow keys</dt>
          <dd>Pan the focused graph.</dd>
          <dt><kbd>Shift</kbd> + arrows</dt>
          <dd>Move the selected graph object without dragging.</dd>
          <dt><kbd>N</kbd> / <kbd>P</kbd></dt>
          <dd>Browse and center the next or previous graph object.</dd>
          <dt><kbd>Enter</kbd></dt>
          <dd>Inspect the focused graph object.</dd>
          <dt><kbd>Esc</kbd></dt>
          <dd>Close a menu, cancel a node move or return a detached panel to the dashboard.</dd>
          <dt><kbd>?</kbd></dt>
          <dd>Open this help outside text fields.</dd>
        </dl>
      </section>
    </div>
  </dialog>
</template>
