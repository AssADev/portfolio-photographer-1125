<template>
	<svg class="rings-on-paper" viewBox="0 0 200 200" aria-hidden="true">
		<circle v-for="ring in [30, 60, 92, 126, 162]" :key="ring" cx="160" cy="40" :r="ring" />
	</svg>
</template>

<script setup lang="ts">
/** The rings of the water, drawn on a label's paper, in its upper corner */
</script>

<style lang="scss" scoped>
.rings-on-paper {
	position: absolute;
	top: 0;
	right: 0;
	width: 220px;
	height: 220px;
	pointer-events: none;
	fill: none;
	stroke: rgba($ink, 0.08);
}
</style>
