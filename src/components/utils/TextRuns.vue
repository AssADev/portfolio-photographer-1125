<script setup lang="ts">
import type { TextRun } from '#utils/richTextRuns.ts';

/** Words on one line, those set apart in italics */
defineProps<{ runs: TextRun[] }>();
</script>

<template>
	<template v-for="(run, rank) in runs" :key="rank"
		><em v-if="run.em">{{ run.text }}</em
		><template v-else>{{ run.text }}</template></template
	>
</template>
