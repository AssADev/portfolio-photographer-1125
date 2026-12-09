/**
 * What the pointer sows, in the garden as on the pond : each flower (each plant) lives a while, then closes back (into
 * the grass, into the water) ; once closing, it holds its place no more. The ground full, the oldest closes sooner :
 * none ever vanishes at once
 */
export const SOWN = {
	/** How long one lives, from its opening to the end of its closing (s) */
	life: [26, 38] as const,
	/** How long its closing lasts, at the end of its life (s) */
	closing: 2.2
};
