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
	/** A fish taking a crumb */
	| 'sip'
	/** The frog : falling in, springing out */
	| 'plop'
	| 'leap'
	| 'plunge'
	/** The turtle : its head coming up, going down again (or the otter, slipping under a pad) */
	| 'surface'
	| 'sink'
	/** A camera's ; a duck, a drake, a duckling calling, one of them dipping its head */
	| 'shutter'
	| 'quack'
	| 'rasp'
	| 'peep'
	| 'dabble'
	/** A rabbit : landing, grazing */
	| 'hop'
	| 'graze'
	/** A hedgehog : its steps, its nose at work (a little one's), rolling up, shaking its spines */
	| 'step'
	| 'sniff'
	| 'snuffle'
	| 'curl'
	| 'bristle'
	/** A robin : its few silver notes, its wings as it leaves */
	| 'robin'
	| 'flutter'
	/** A firework, far off behind the trees, as it bursts */
	| 'firework'
	/** Something found */
	| 'found';

/** The gust that bends the grass now (0..1), and when it was last told (ms) : the wind heard is the one seen */
export const air = { gust: 0.5, at: 0 };

type Player = (name: Cue, x?: number) => void;
let player: Player | null = null;

export const setPlayer = (next: Player | null) => (player = next);

/** Plays it, the sound being on ; `x` : where on screen (CSS px), it is heard from there */
export const cue: Player = (name, x) => player?.(name, x);
