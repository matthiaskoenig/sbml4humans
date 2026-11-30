<script setup lang="ts">
import { computed, ref, watch } from "vue";

import MissingValue from "@/components/misc/MissingValue.vue";
import { hasBlockedNoteImages, sanitizeNotes } from "@/report/notes";

/** The XHTML an element carries, rendered with the markup the report allows: the notes of every
 * element and the message of a constraint, which core §4.10.2 puts under the rules of the notes.
 * `testid` names what is rendered, so a test can tell the two apart. */
const props = withDefaults(defineProps<{ xhtml: string | null | undefined; testid?: string }>(), {
  testid: "xhtml",
});
const showExternal = ref(false);
watch(
  () => props.xhtml,
  () => {
    showExternal.value = false;
  },
  { flush: "sync" },
);
const html = computed(() => (props.xhtml ? sanitizeNotes(props.xhtml, showExternal.value) : ""));
</script>

<template>
  <MissingValue v-if="!html" />
  <template v-else>
    <!-- eslint-disable-next-line vue/no-v-html -->
    <div class="notes-html" :data-testid="testid" v-html="html" />
    <button
      v-if="!showExternal && hasBlockedNoteImages(html)"
      class="mt-1 text-xs text-link hover:underline"
      type="button"
      title="Contact the hosts of the images in these notes"
      data-testid="notes-load-images"
      @click="showExternal = true"
    >
      Load external images
    </button>
  </template>
</template>
