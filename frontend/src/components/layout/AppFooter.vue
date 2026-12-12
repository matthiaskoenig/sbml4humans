<script setup lang="ts">
import { computed } from "vue";

import { APP_COMMIT, APP_VERSION, SBML4HUMANS_CORE_VERSION, SBMLSIM_CORE_VERSION } from "@/build";
import { commitUrl, releaseUrl, REPOSITORY_URL } from "@/repository";
import { DOCS_URL } from "@/docs";

/** The report page is a full height workspace and puts the footer under its split, where the
 * padding which lifts the footer off the content of a scrolling page would take height from the
 * tables and the inspector. The dense footer carries the same text in the same order. */
const props = withDefaults(defineProps<{ dense?: boolean; compact?: boolean }>(), {
  dense: false,
  compact: false,
});

/** The concept DOI of the archive on Zenodo, which always resolves to the newest release. */
const DOI_URL = "https://doi.org/10.5281/zenodo.22827237";

/** The libraries of the lab the application is built with, as the footer of every web app of
 * the lab names them: each linked to its documentation (sbml4humans-core has none, so its
 * repository), and the release the build carries, linked to its notes. sbml4humans-core tags
 * its releases without the `v` of sbmlsim-core. */
const LIBRARIES = [
  {
    name: "sbml4humans-core",
    url: "https://github.com/matthiaskoenig/sbml4humans-core",
    version: SBML4HUMANS_CORE_VERSION,
    release: `https://github.com/matthiaskoenig/sbml4humans-core/releases/tag/${SBML4HUMANS_CORE_VERSION}`,
  },
  {
    name: "sbmlsim-core",
    url: "https://matthiaskoenig.github.io/sbmlsim-core/",
    version: SBMLSIM_CORE_VERSION,
    release: `https://github.com/matthiaskoenig/sbmlsim-core/releases/tag/v${SBMLSIM_CORE_VERSION}`,
  },
];

const privacyUrl = `${REPOSITORY_URL}/blob/${APP_COMMIT || APP_VERSION}/frontend/privacy_notice.md`;

/** The commit in the short form git itself prints. */
const shortCommit = computed(() => APP_COMMIT.slice(0, 7));
const commit = computed(() => commitUrl(APP_COMMIT));
const release = computed(() => releaseUrl(APP_VERSION));
</script>

<template>
  <!-- `mt-auto` puts the footer at the bottom of a short page, the padding keeps it clear of the
       content of a page which fills the window, e.g. the grid of the examples; the dense footer
       of the report page sits right under the split, which has taken the height it needs -->
  <footer
    class="text-xs text-gray-500"
    :class="props.dense ? 'shrink-0 bg-white px-4' : 'mt-auto pt-8'"
    data-testid="app-footer"
  >
    <div
      v-if="compact"
      class="flex h-7 items-center justify-between gap-3 border-t border-gray-200"
      data-testid="workspace-footer"
    >
      <span class="truncate"
        >SBML4Humans
        <a :href="release" class="text-link" data-testid="footer-release">{{
          APP_VERSION
        }}</a><template v-if="APP_COMMIT">
          ·
          <a :href="commit" class="text-link" data-testid="footer-commit">{{
            shortCommit
          }}</a></template
        >
        · built with
        <template v-for="(library, index) in LIBRARIES" :key="library.name"
          >{{ index > 0 ? ", " : ""
          }}<a
            :href="library.url"
            class="hover:text-link"
            :data-testid="`footer-${library.name}`"
            >{{ library.name }}</a
          >{{ " "
          }}<a
            :href="library.release"
            class="text-link"
            :data-testid="`footer-${library.name}-release`"
            >{{ library.version }}</a
          ></template
        ></span
      >
      <span class="truncate"
        >© Matthias König · <a :href="REPOSITORY_URL" class="hover:text-link">GitHub</a> ·
        <a :href="DOI_URL" class="hover:text-link">Cite</a></span
      >
    </div>
    <div v-else class="border-t border-gray-200" :class="props.dense ? 'py-2' : 'pt-6'">
      <p>
        SBML4Humans
        <a :href="release" class="text-link hover:underline" data-testid="footer-release">{{
          APP_VERSION
        }}</a><template v-if="APP_COMMIT">
          (<a :href="commit" class="text-link hover:underline" data-testid="footer-commit">{{
            shortCommit
          }}</a
          >)</template
        >, built with
        <template v-for="(library, index) in LIBRARIES" :key="library.name"
          >{{ index > 0 ? " and " : ""
          }}<a
            :href="library.url"
            class="text-link hover:underline"
            :data-testid="`footer-${library.name}`"
            >{{ library.name }}</a
          >{{ " "
          }}<a
            :href="library.release"
            class="text-link hover:underline"
            :data-testid="`footer-${library.name}-release`"
            >{{ library.version }}</a
          ></template
        >, is developed on
        <a :href="REPOSITORY_URL" class="text-link hover:underline" data-testid="footer-github"
          >GitHub</a
        >
        (MIT) in the
        <a
          href="https://livermetabolism.com"
          class="text-link hover:underline"
          data-testid="footer-lab"
          >lab of Matthias König</a
        >. If you use it in your work, cite
        <a :href="DOI_URL" class="text-link hover:underline" data-testid="footer-doi"
          >the Zenodo DOI</a
        >, the
        <a :href="DOCS_URL" class="text-link hover:underline" data-testid="footer-docs"
          >documentation</a
        >
        shows
        <a
          :href="`${DOCS_URL}#how-to-cite`"
          class="text-link hover:underline"
          data-testid="footer-cite"
          >how to cite</a
        >
        it. Funded by
        <a href="https://summerofcode.withgoogle.com/" class="text-link hover:underline"
          >Google Summer of Code 2021</a
        >
        and the German Research Foundation (DFG).
        <a :href="privacyUrl" class="text-link hover:underline" data-testid="footer-privacy"
          >Privacy notice</a
        >.
      </p>
      <p class="mt-1">&copy; 2021-2026 Matthias König</p>
    </div>
  </footer>
</template>
