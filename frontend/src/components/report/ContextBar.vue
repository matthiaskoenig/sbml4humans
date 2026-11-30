<script setup lang="ts">
import { computed } from "vue";

import type { ApiError } from "@/api/client";
import type { Model } from "@/api/types";
import SelectInput from "@/components/input/SelectInput.vue";
import TypeMark from "@/components/misc/TypeMark.vue";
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
  validationError: ApiError | null;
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
</script>

<template>
  <div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
    <!-- an archive of several entries picks the one to report, the single entry of a plain SBML
    file is a name the backend gives it and the reader never chose, so it is not shown -->
    <SelectInput
      v-if="entries.length > 1"
      :model-value="entry"
      :options="entryOptions"
      aria-label="archive entry"
      data-testid="entry-select"
      @update:model-value="(value: string) => view.setEntry(value)"
    />
    <button
      v-if="workspace && model"
      type="button"
      class="flex shrink-0 items-center gap-1 rounded px-1 py-0.5 font-mono text-xs text-gray-700 hover:bg-gray-100"
      :aria-label="`Inspect ${model.id ?? 'model'}`"
      data-testid="bar-model"
      @click="view.select(model.pk)"
    >
      <TypeMark v-if="index.models.length > 1" type="Model" />
      <span v-else class="max-w-64 truncate" data-testid="model-name">{{ model.id }}</span>
      <span v-if="issue(model.pk)" class="flex" data-testid="bar-issue-model"
        ><SeverityIcon :severity="issue(model.pk)!"
      /></span>
    </button>
    <SelectInput
      v-if="model && index.models.length > 1"
      :model-value="model.id ?? ''"
      :options="modelOptions"
      aria-label="model"
      data-testid="model-select"
      @update:model-value="(value: string) => view.setModel(value)"
    />
    <!-- a narrow window leaves the name to the type bar, which carries it as well -->
    <span
      v-else-if="!workspace && model"
      class="truncate font-mono text-gray-700 max-md:hidden"
      data-testid="model-name"
      >{{ model.id }}</span
    >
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
    <ValidationSummary
      :index="index"
      :state="validationState"
      :error="validationError"
      @validate="emit('validate')"
    />
  </div>
</template>
