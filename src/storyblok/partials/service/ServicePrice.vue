<script setup lang="ts">
/** A price, its « € » small beside it (before or after it : the language's way) */
defineProps<{ price: string }>();
</script>

<template>
	<template v-for="(part, index) in price.split(/(€)/).filter(Boolean)" :key="index"
		><small v-if="part === '€'" class="service-price-sign">€</small><template v-else>{{ part }}</template></template
	>
</template>

<style lang="scss" scoped>
.service-price-sign {
	margin-inline: 0.06em;
	font-size: 0.5em;
	line-height: 0;

	// (an empty one is left before it as its line is told apart : its margins moved it aside)
	&:empty {
		display: none;
	}
}
</style>
