<script setup lang="ts">
import { computed } from 'vue';

import { type TextRun, heldRuns } from '#utils/richTextRuns.ts';

/** Words on one line, those set apart in italics */
const { runs } = defineProps<{ runs: TextRun[] }>();

const held = computed(() => heldRuns(runs));
</script>

<template>
	<template v-for="(parts, rank) in held" :key="rank"
		><span v-if="parts.length > 1" class="text-runs-held"
			><template v-for="(part, index) in parts" :key="index"
				><em v-if="part.em">{{ part.text }}</em
				><template v-else>{{ part.text }}</template></template
			></span
		><em v-else-if="parts[0].em">{{ parts[0].text }}</em
		><template v-else>{{ parts[0].text }}</template></template
	>
</template>

<style lang="scss" scoped>
.text-runs-held {
	white-space: nowrap;
}
</style>
