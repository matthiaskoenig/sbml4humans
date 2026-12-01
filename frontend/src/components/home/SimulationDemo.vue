<script setup lang="ts">
import { staticUrl } from "@/hosting";

const video = staticUrl("media/repressilator-simulation.mp4");
const poster = staticUrl("media/repressilator-simulation.webp");
const captions = staticUrl("media/repressilator-simulation.vtt");
</script>

<template>
  <section
    class="min-w-0 overflow-hidden rounded-lg border border-gray-200 bg-gray-50"
    aria-labelledby="simulation-demo-title"
  >
    <div class="px-4 pt-4 pb-3">
      <h2 id="simulation-demo-title" class="text-base font-semibold text-gray-900">
        See a simulation in action
      </h2>
      <p id="simulation-demo-description" class="mt-1 text-sm text-gray-600">
        Change an initial value, compare the response and play it on the network.
      </p>
    </div>
    <video
      class="aspect-[8/5] w-full bg-gray-950"
      :src="video"
      :poster="poster"
      controls
      muted
      playsinline
      preload="none"
      aria-label="Repressilator simulation walkthrough"
      aria-describedby="simulation-demo-description"
      data-testid="simulation-demo"
    >
      <track kind="captions" :src="captions" srclang="en" label="English" default />
      <a :href="video">Watch the Repressilator simulation</a>.
    </video>
    <div class="space-y-2 px-4 py-3 text-xs text-gray-600">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span>Recorded in SBML4Humans. No sound.</span>
        <a :href="video" class="text-link hover:underline">Open video</a>
      </div>
      <details>
        <summary class="cursor-pointer text-link">Walkthrough steps</summary>
        <ol class="mt-2 ml-4 list-decimal space-y-1">
          <li>Open the Repressilator. Its preview runs automatically; set End to 200 minutes.</li>
          <li>
            Select LacI protein (PX). Change its initial amount from 0 to 10; the curves update.
          </li>
          <li>Show the three protein curves, enable network mappings and play the time course.</li>
        </ol>
      </details>
    </div>
  </section>
</template>
