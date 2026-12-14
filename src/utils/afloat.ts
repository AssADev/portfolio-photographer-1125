import type { InjectionKey } from 'vue';

/** Adds to the arrival of what is laid on the water (`BiographyAfloat`) what comes on it, at `at` (s), once it is nearly still */
export type Arrival = (timeline: gsap.core.Timeline, at: number) => void;

/** What lies on it tells it so */
export const ON_ARRIVAL: InjectionKey<(arrival: Arrival) => void> = Symbol('onArrival');
