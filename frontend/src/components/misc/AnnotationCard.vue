<script lang="ts">
/** Where the resolve of the resource of an annotation card stands. */
export type AnnotationCardState = "idle" | "loading" | "resolved" | "failed";
</script>

<script setup lang="ts">
import { ChevronRightIcon } from "@lucide/vue";
import { computed, ref, useId } from "vue";

import { annotationStructureUrl } from "@/api/client";
import HelpLabel from "@/components/help/HelpLabel.vue";
import AnnotationSynonyms from "@/components/misc/AnnotationSynonyms.vue";
import { annotationDescription } from "@/report/annotations";
import { conceptEntry } from "@/report/glossary";
import { webHref } from "@/report/text";
import type { AnnotationResource } from "@/types/annotation";

/** One resource of an annotation, shown the way cy3sbml shows it: the qualifier, the collection
 * and the identifier as badges, the term of the ontology with its synonyms, its description and
 * its cross references, the chemistry of a ChEBI compound or the protein of UniProt, and the
 * providers which show the entry. Before the resource is resolved, and when it cannot be, the card
 * keeps its head, so that the identifier is always a link. */
const props = withDefaults(
  defineProps<{
    resource: string;
    qualifier: string;
    info?: AnnotationResource | null;
    state: AnnotationCardState;
    compact?: boolean;
    showQualifier?: boolean;
  }>(),
  { info: null, showQualifier: true },
);

const structureFailed = ref(false);
const metadataId = useId();
const metadataOpen = ref(false);
const metadataVisited = ref(false);

const synonyms = computed(() => props.info?.ontology?.synonyms ?? []);
const xrefs = computed(() => props.info?.ontology?.xrefs ?? []);
const providers = computed(() => props.info?.providers ?? []);
const fallbackHref = computed(() => {
  const direct = webHref(props.resource);
  if (direct) return direct;
  const urn = /^urn:miriam:([\w.-]+):(.+)$/i.exec(props.resource);
  return urn ? `https://identifiers.org/${urn[1]}:${encodeURIComponent(urn[2]!)}` : null;
});
const identifierHref = computed(() => webHref(props.info?.url) ?? fallbackHref.value);
const identifier = computed(() => props.info?.identifier ?? props.resource);
const compactLabel = computed(() => props.info?.ontology?.label || props.info?.uniprot?.name);
const compactDescription = computed(() => annotationDescription(props.info));
const metadataAction = computed(
  () => `${metadataOpen.value ? "Hide" : "Show"} metadata for ${identifier.value}`,
);
const messages = computed(() => [
  ...(props.info?.warnings ?? []),
  ...(props.info?.errors ?? []),
  ...(props.state === "failed" ? ["The resource could not be resolved."] : []),
]);

const chebiRows = computed(() => {
  const chebi = props.info?.chebi;
  if (!chebi) return [];
  return [
    { key: "chebiFormula", value: chebi.formula },
    { key: "chebiCharge", value: chebi.charge },
    { key: "chebiMass", value: chebi.mass },
  ].filter((row) => row.value !== null && row.value !== undefined);
});
const uniprotRows = computed(() => {
  const protein = props.info?.uniprot;
  if (!protein) return [];
  return [
    { key: "uniprotName", value: [protein.name, protein.entry].filter(Boolean).join(" ") },
    { key: "uniprotOrganism", value: protein.organism },
    { key: "uniprotGenes", value: (protein.genes ?? []).join(", ") },
    { key: "uniprotLength", value: protein.length },
    { key: "uniprotFunction", value: protein.function },
  ].filter(
    (row) =>
      row.value !== null &&
      row.value !== undefined &&
      row.value !== "" &&
      (!props.compact || row.key !== "uniprotFunction"),
  );
});
const hasMetadata = computed(() =>
  Boolean(
    props.info?.ontology?.ontology ||
    props.info?.ontology?.iri ||
    (!props.compact && props.info?.ontology?.description) ||
    chebiRows.value.length ||
    props.info?.chebi?.structure ||
    uniprotRows.value.length ||
    xrefs.value.length ||
    providers.value.length,
  ),
);

function toggleMetadata(): void {
  metadataOpen.value = !metadataOpen.value;
  if (metadataOpen.value) metadataVisited.value = true;
}

function label(key: string): string {
  return conceptEntry(key)?.label ?? key;
}
function summary(key: string): string | undefined {
  return conceptEntry(key)?.summary;
}
</script>

<template>
  <div
    class="break-words"
    :class="
      compact
        ? 'annotation-compact rounded-sm border border-gray-200 px-1.5 py-0.5 text-[0.8125rem] leading-4'
        : 'rounded-xl bg-gray-50 p-2.5 text-sm'
    "
    data-testid="annotation-card"
  >
    <div
      class="flex flex-wrap"
      :class="compact ? 'items-center gap-x-1.5 gap-y-0.5' : 'items-baseline gap-1'"
    >
      <b
        v-if="compact && compactLabel"
        class="min-w-0 font-semibold"
        data-testid="annotation-label"
        >{{ compactLabel }}</b
      >
      <HelpLabel
        v-if="showQualifier"
        help-key="concepts/annotationQualifier"
        :tooltip="summary('annotationQualifier')"
      >
        <span
          :class="compact ? 'text-xs text-gray-500' : 'badge bg-[#13721c]'"
          data-testid="annotation-qualifier"
          >{{ qualifier }}</span
        >
      </HelpLabel>
      <a
        v-if="info?.collection"
        v-tooltip.bottom="
          compact
            ? (info.collection.name ?? summary('annotationCollection'))
            : summary('annotationCollection')
        "
        :href="webHref(info.collection.homepage) ?? undefined"
        target="_blank"
        rel="noopener noreferrer"
        :class="compact ? 'text-xs text-gray-500 hover:underline' : 'badge bg-gray-900'"
        data-testid="annotation-collection"
        >{{
          compact ? info.collection.prefix : (info.collection.name ?? info.collection.prefix)
        }}</a
      >
      <a
        v-tooltip.bottom="compact ? identifier : summary('annotationIdentifier')"
        :href="identifierHref ?? undefined"
        target="_blank"
        rel="noopener noreferrer"
        class="font-mono"
        :class="
          compact
            ? 'min-w-0 truncate text-xs text-link hover:underline'
            : 'badge bg-amber-600 !break-all !whitespace-normal'
        "
        data-testid="annotation-identifier"
        >{{ identifier }}</a
      >
      <span
        v-if="compact && state === 'loading'"
        class="text-xs text-gray-500"
        data-testid="annotation-loading"
        >resolving</span
      >
      <button
        v-if="compact && hasMetadata"
        v-tooltip.bottom="metadataAction"
        type="button"
        class="ml-auto inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-gray-500 hover:bg-gray-100 hover:text-gray-800"
        :aria-expanded="metadataOpen"
        :aria-controls="metadataId"
        :aria-label="metadataAction"
        data-testid="annotation-metadata-toggle"
        @click="toggleMetadata"
      >
        <ChevronRightIcon
          class="size-3.5"
          :class="{ 'rotate-90': metadataOpen }"
          aria-hidden="true"
        />
      </button>
    </div>
    <p
      v-if="compact && compactDescription"
      class="mt-0.5 text-gray-700 break-words"
      data-testid="annotation-description"
    >
      {{ compactDescription }}
    </p>
    <AnnotationSynonyms v-if="compact" :synonyms="synonyms" compact />
    <p
      v-if="info?.patternMatch === false"
      :class="compact ? 'mt-0.5 text-xs text-amber-900' : 'mt-1 text-amber-700'"
      data-testid="annotation-pattern-warning"
    >
      {{ info.identifier }} does not match the pattern of
      {{ info.collection?.name ?? info.collection?.prefix }}.
    </p>
    <p
      v-for="(message, i) in messages"
      :key="i"
      :class="compact ? 'mt-0.5 text-xs text-amber-900' : 'mt-1 text-amber-700'"
      data-testid="annotation-warning"
    >
      {{ message }}
    </p>
    <p
      v-if="!compact && state === 'loading'"
      class="mt-1 text-xs text-gray-400"
      data-testid="annotation-loading"
    >
      resolving
    </p>

    <div
      :id="compact ? metadataId : undefined"
      :hidden="compact && !metadataOpen"
      :class="{ 'mt-0.5 border-t border-gray-200': compact }"
      :data-testid="compact ? 'annotation-metadata' : undefined"
    >
      <template v-if="!compact || metadataVisited">
        <template v-if="info?.ontology">
          <!-- a flex row, so that an IRI which does not fit next to the label starts its own line at
      the left edge, and breaks only where it is wider than the card -->
          <div class="mt-1 flex flex-wrap items-baseline gap-x-1">
            <a
              v-if="info.ontology.ontology"
              v-tooltip.bottom="summary('annotationOntology')"
              :href="webHref(info.ontology.olsUrl) ?? undefined"
              target="_blank"
              rel="noopener noreferrer"
              class="badge bg-cyan-700"
              data-testid="annotation-ontology"
              >{{ info.ontology.ontology.toUpperCase() }}</a
            >
            <b v-if="!compact" data-testid="annotation-label">{{ info.ontology.label }}</b>
            <a
              v-if="webHref(info.ontology.iri)"
              :href="webHref(info.ontology.iri) ?? undefined"
              target="_blank"
              rel="noopener noreferrer"
              class="max-w-full text-xs break-all text-gray-500 hover:underline"
              data-testid="annotation-iri"
              >{{ info.ontology.iri }}</a
            >
            <span
              v-if="info.ontology.iri && !webHref(info.ontology.iri)"
              class="text-xs break-all text-gray-500"
              data-testid="annotation-iri"
              >{{ info.ontology.iri }}</span
            >
          </div>
          <AnnotationSynonyms v-if="!compact" :synonyms="synonyms" />
          <p
            v-if="!compact && info.ontology.description"
            class="mt-1 text-gray-800"
            data-testid="annotation-description"
          >
            {{ info.ontology.description }}
          </p>
        </template>

        <div
          v-if="info?.chebi"
          class="flex flex-wrap items-start"
          :class="compact ? 'mt-1 gap-2' : 'mt-2 gap-3'"
          data-testid="annotation-chebi"
        >
          <a
            v-if="info.chebi.structure && !structureFailed && info.identifier"
            :href="identifierHref ?? undefined"
            target="_blank"
            rel="noopener noreferrer"
          >
            <img
              :src="annotationStructureUrl(info.identifier)"
              :alt="info.ontology?.label ?? info.identifier"
              class="max-w-full rounded border border-gray-200 bg-white"
              :width="compact ? 96 : 180"
              :height="compact ? 96 : 180"
              loading="lazy"
              data-testid="annotation-structure"
              @error="structureFailed = true"
            />
          </a>
          <table>
            <tbody>
              <tr v-for="row in chebiRows" :key="row.key">
                <td class="pr-3 text-gray-500">
                  <HelpLabel :help-key="`concepts/${row.key}`" :tooltip="summary(row.key)">{{
                    label(row.key)
                  }}</HelpLabel>
                </td>
                <td class="font-mono">{{ row.value }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <table v-if="info?.uniprot" class="mt-1" data-testid="annotation-uniprot">
          <tbody>
            <tr v-for="row in uniprotRows" :key="row.key">
              <td class="pr-3 align-top text-gray-500">
                <HelpLabel :help-key="`concepts/${row.key}`" :tooltip="summary(row.key)">{{
                  label(row.key)
                }}</HelpLabel>
              </td>
              <td>{{ row.value }}</td>
            </tr>
          </tbody>
        </table>

        <div v-if="xrefs.length" class="mt-1">
          <HelpLabel help-key="concepts/annotationXrefs" :tooltip="summary('annotationXrefs')">
            <span class="section-label">{{ label("annotationXrefs") }}</span>
          </HelpLabel>
          <!-- the test id sits on the links only: the HelpLabel is an anchor and stays outside -->
          <span data-testid="annotation-xrefs">
            <template v-for="(xref, i) in xrefs" :key="i">
              <a
                v-if="webHref(xref.url)"
                :href="webHref(xref.url) ?? undefined"
                target="_blank"
                rel="noopener noreferrer"
                class="mr-2 inline-block max-w-full font-mono text-xs text-link hover:underline"
                >{{ xref.label }}</a
              >
              <span v-else class="mr-2 inline-block max-w-full font-mono text-xs">{{
                xref.label
              }}</span>
            </template>
          </span>
        </div>

        <div v-if="providers.length" class="mt-1 text-xs">
          <HelpLabel
            help-key="concepts/annotationProviders"
            :tooltip="summary('annotationProviders')"
          >
            <span class="section-label">{{ label("annotationProviders") }}</span>
          </HelpLabel>
          <!-- the test id sits on the links only: the HelpLabel is an anchor and stays outside -->
          <span data-testid="annotation-providers">
            <template v-for="(provider, i) in providers" :key="i">
              <span v-if="i > 0"> · </span>
              <a
                :href="webHref(provider.url) ?? undefined"
                target="_blank"
                rel="noopener noreferrer"
                class="text-link hover:underline"
                >{{ provider.name }}</a
              >
            </template>
          </span>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
@reference "@/assets/main.css";

.badge {
  @apply inline-block rounded-sm px-1.5 align-[1px] text-[0.6875rem] leading-[1.0625rem] whitespace-nowrap text-white;
}
.section-label {
  @apply mr-1 text-xs font-semibold tracking-wide whitespace-nowrap text-gray-500 uppercase;
}
.annotation-compact .section-label {
  @apply font-medium tracking-normal normal-case;
}
</style>
