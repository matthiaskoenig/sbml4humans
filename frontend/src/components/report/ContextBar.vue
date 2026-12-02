<script setup lang="ts">
import { computed } from "vue";

import type { AppError } from "@/errors";
import type { Model } from "@/api/types";
import SelectInput from "@/components/input/SelectInput.vue";
import SeverityIcon from "@/components/misc/SeverityIcon.vue";
import ValidationSummary from "@/components/report/ValidationSummary.vue";
import type { ReportIndex } from "@/report/index";
import { useReportView } from "@/report/view";
import { useValidationIndex } from "@/report/context";
import type { ValidationState } from "@/stores/report";

const props = defineProps<{
  index: ReportIndex;
  entries: string[];
  entry: string;
  model: Model | null;
  validationState: ValidationState | null;
  validationError: AppError | null;
  workspace?: boolean;
}>();
const emit = defineEmits<{ validate: [] }>();
const view = useReportView();
const validation = useValidationIndex();
function issue(pk: string): "warning" | "error" | null {
  const severity = validation.value?.worstSeverity(pk);
  return severity === "warning" || severity === "error" ? severity : null;
}

const entryOptions = computed(() =>
  props.entries.map((location) => ({ label: location, value: location })),
);
const modelOptions = computed(() =>
  props.index.models.map((model) => ({
    label: `${model.id ?? model.pk}${model.kind === "modelDefinition" ? " (definition)" : ""}`,
    value: model.id ?? "",
  })),
);
const packages = computed(() => props.index.document.packages?.map((pkg) => pkg.prefix) ?? []);
const title = computed(() => props.model?.name?.trim() || props.model?.id || "Model");
</script>

<template>
  <div class="flex min-w-0 flex-1 items-center gap-2 text-sm max-sm:flex-wrap max-sm:gap-y-0">
    <!-- on a phone the name of the model and the validation share the first row, so that neither
    the spinner, the counts nor their absence once the validation found nothing change the height
    of the bar; the selects of an archive or a model take a row of their own -->
    <h1 v-if="model" class="min-w-0 flex-[1_1_12rem] max-sm:order-1 max-sm:basis-0">
      <component
        :is="workspace ? 'button' : 'span'"
        :type="workspace ? 'button' : undefined"
        class="block w-full min-w-0 py-1 text-left"
        :class="{ 'rounded hover:bg-gray-100': workspace }"
        :title="model.id && title !== model.id ? `${title} (${model.id})` : title"
        :aria-label="workspace ? `Inspect ${title}` : undefined"
        :data-testid="workspace ? 'bar-model' : undefined"
        @click="workspace && view.select(model.pk)"
      >
        <span
          class="block truncate text-lg leading-5 font-semibold text-gray-950 max-sm:text-sm"
          data-testid="model-name"
          >{{ title }}</span
        >
        <span
          v-if="model.id && title !== model.id"
          class="block truncate font-mono text-[.625rem] leading-3 text-gray-500 max-sm:hidden"
          data-testid="model-id"
          >{{ model.id }}</span
        >
      </component>
    </h1>
    <!-- an archive of several entries picks the one to report, the single entry of a plain SBML
    file sources use the browser-selected filename and remain private -->
    <div
      v-if="entries.length > 1 || (model && index.models.length > 1)"
      class="flex min-w-0 items-center gap-2 max-sm:order-3 max-sm:basis-full"
    >
      <SelectInput
        v-if="entries.length > 1"
        :model-value="entry"
        :options="entryOptions"
        aria-label="archive entry"
        data-testid="entry-select"
        @update:model-value="(value: string) => view.setEntry(value)"
      />
      <SelectInput
        v-if="model && index.models.length > 1"
        :model-value="model.id ?? ''"
        :options="modelOptions"
        aria-label="model"
        data-testid="model-select"
        @update:model-value="(value: string) => view.setModel(value)"
      />
    </div>
    <!-- a phone leaves the level, the version and the packages to the inspector of the document,
    the row has no room for them next to the selects -->
    <button
      v-if="workspace"
      type="button"
      class="flex shrink-0 items-center gap-1 rounded px-1 py-0.5 text-xs text-gray-500 hover:bg-gray-100"
      aria-label="Inspect SBML document"
      data-testid="bar-document"
      @click="view.select(index.document.pk)"
    >
      <span data-testid="document-info"
        >L{{ index.document.level }}V{{ index.document.version }}</span
      >
      <span v-if="issue(index.document.pk)" class="flex" data-testid="bar-issue-document"
        ><SeverityIcon :severity="issue(index.document.pk)!"
      /></span>
    </button>
    <span v-else class="whitespace-nowrap text-gray-500 max-sm:hidden" data-testid="document-info">
      L{{ index.document.level }}V{{ index.document.version }}
      <span
        v-for="pkg in packages"
        :key="pkg"
        class="ml-1 rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-700"
        >{{ pkg }}</span
      >
    </span>
    <div class="flex shrink-0 items-center empty:hidden max-sm:order-2">
      <ValidationSummary
        :index="index"
        :state="validationState"
        :error="validationError"
        @validate="emit('validate')"
      />
    </div>
  </div>
</template>
