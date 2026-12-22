import { atom } from 'nanostores';

/** The sound is wanted : never at first, then as it was left (`src/sound/sound.ts`) */
export const $sound = atom(false);
