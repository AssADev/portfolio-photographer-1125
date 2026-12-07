import type { Component } from 'vue';

export const ICONS: Record<string, Component> = Object.fromEntries(
	Object.entries(
		import.meta.glob<Component>('../assets/svg/icons/*.svg', {
			query: 'component',
			eager: true,
			import: 'default'
		})
	).map(([path, svg]) => [path.split('/').pop()!.split('.').shift()!, svg])
);
