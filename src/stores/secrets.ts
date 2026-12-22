import { atom } from 'nanostores';

/** What lies on the screen (CSS px) */
type Box = Readonly<{ left: number; top: number; right: number; bottom: number }>;

/** What the visitor just found (the clover in the lawn, the golden fish), where on screen (CSS px), the prints about */
export type Find = { what: 'clover' | 'fish'; x: number; y: number; prints?: readonly Box[] };
export const $find = atom<Find | null>(null);
