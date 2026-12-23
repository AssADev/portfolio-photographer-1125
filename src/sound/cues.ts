/**
 * What the two scenes tell the sound, without knowing whether there is any : nothing here weighs anything, the sound
 * itself is only loaded at the visitor's first gesture (`sound.ts`)
 */

/** A small sound : the interface's (`tap`, `link`, `on`, `off`, a message `sent`), the ground's, the animals' (the others) */
export type Cue =
	| 'tap'
	| 'link'
	| 'on'
	| 'off'
	| 'sent'
	| 'drop'
	| 'snow'
	/** Snow broken off the ice : each piece of it heard, as fast as it is broken */
	| 'dig'
	| 'grass'
	| 'croak'
	/** A midwife toad, by night : one soft bell ; a fish taking a crumb */
	| 'toad'
	| 'sip'
	| 'plop'
	| 'plunge'
	/** A camera's ; a duck, a drake, a duckling calling, one of them dipping its head */
	| 'shutter'
	| 'quack'
	| 'rasp'
	| 'peep'
	| 'dabble'
	/** A robin : its few silver notes, its wings as it leaves */
	| 'robin'
	| 'flutter'
	/** A firework, far off behind the trees, as it bursts */
	| 'firework'
	/** Something found */
	| 'found';

/** The gust that bends the grass now (0..1), and when it was last told (ms) : the wind heard is the one seen */
export const air = { gust: 0.5, at: 0 };

type Player = (name: Cue, x?: number, far?: number) => void;
let player: Player | null = null;

export const setPlayer = (next: Player | null) => (player = next);

/** Plays it, the sound being on ; `x` : where on screen (CSS px), it is heard from there ; `far` (0..1) : how far off */
export const cue: Player = (name, x, far) => player?.(name, x, far);
