import { eclipse } from '../garden/eclipse';
import type { Season } from '../garden/seasons';
import { sky } from '../garden/sky';
import { type Cue, air } from './cues';

export type Scene = {
	place: 'garden' | 'pond' | null;
	season: Season;
	night: boolean;
	/** A page laid over it : heard from further */ veiled?: boolean;
};

/** What comes, swells, then goes */
type Spell = { at: number; lasts: number; much: number };
type Layer = { gain: GainNode; filter: BiquadFilterNode };
type Voice = { level: number; attack?: number; decay: number; pan?: number; wet?: number };

/** The noise everything breathes from : how long before it comes round again (s), and how long its ends are melted (s) */
const NOISE = 9;
const SEAM = 0.5;
/** How long a firework's sparks crackle (s) */
const CRACKLE = 2.8;
/** How long after it bursts they begin to, in the water as to the ear (s ; `water.ts`, its `crackles`) */
const SPARKLES = 0.6;
/** How long a scene takes to give way to another (s, two thirds of the way) */
const CROSSING = 1.1;
/** How far to a side a sound may be heard (0..1) */
const WIDEST = 0.55;

/** The owl, how long after the night has fallen (s) */
const OWL = [14, 32] as const;

const between = (from: number, to: number) => from + Math.random() * (to - from);
/** How much of it is heard at `time` : none before, none after, round between */
const swellOf = ({ at, lasts, much }: Spell, time: number) => {
	const t = (time - at) / lasts;
	return t > 0 && t < 1 ? much * Math.sin(t ** 0.8 * Math.PI) ** 2 : 0;
};

/** What the page is left to do between two of the sounds made : nothing to wait for, once one is to be heard */
type Rest = () => Promise<void> | void;
type Material = { noise: AudioBuffer; crackles: AudioBuffer[]; echo: AudioBuffer };

/** Pink noise, its end melted into its start : it loops unheard */
const makeNoise = async (context: BaseAudioContext, rest: Rest) => {
	const { sampleRate } = context;
	const length = Math.floor(NOISE * sampleRate);
	const seam = Math.floor(SEAM * sampleRate);
	const buffer = context.createBuffer(2, length, sampleRate);
	for (let channel = 0; channel < 2; channel++) {
		if (channel) await rest();
		const samples = new Float32Array(length + seam);
		let [low, mid, high] = [0, 0, 0];
		for (let i = 0; i < samples.length; i++) {
			const white = Math.random() * 2 - 1;
			low = 0.99765 * low + white * 0.099046;
			mid = 0.963 * mid + white * 0.2965164;
			high = 0.57 * high + white * 1.0526913;
			samples[i] = (low + mid + high + white * 0.1848) * 0.2;
		}
		const data = buffer.getChannelData(channel);
		data.set(samples.subarray(0, length));
		for (let i = 0; i < seam; i++) {
			const turn = ((i / seam) * Math.PI) / 2;
			data[i] = samples[i] * Math.sin(turn) + samples[length + i] * Math.cos(turn);
		}
	}
	return buffer;
};

/** Tiny soft sparks, thick at first, then fewer and fewer (one sound for them all : they cost nothing) */
const makeCrackle = (context: BaseAudioContext) => {
	const { sampleRate } = context;
	const buffer = context.createBuffer(1, Math.floor(CRACKLE * sampleRate), sampleRate);
	const data = buffer.getChannelData(0);
	for (let i = 0; i < 90; i++) {
		const t = Math.random() ** 1.35;
		const from = Math.floor(t * data.length * 0.97);
		const fades = between(0.002, 0.007) * sampleRate;
		const loud = between(0.2, 1) ** 2 * (1 - t * 0.55);
		let smooth = 0;
		for (let j = 0; j < fades * 5 && from + j < data.length; j++) {
			smooth += (Math.random() * 2 - 1 - smooth) * 0.35;
			data[from + j] += smooth * loud * Math.min(1, j / (0.0012 * sampleRate)) * Math.exp(-j / fades);
		}
	}
	return buffer;
};

/** An open place's echo : soft, coming up slowly, long to die, its high notes gone first */
const makeEcho = (context: BaseAudioContext) => {
	const { sampleRate } = context;
	const length = Math.floor(2.8 * sampleRate);
	const buffer = context.createBuffer(2, length, sampleRate);
	for (let channel = 0; channel < 2; channel++) {
		const data = buffer.getChannelData(channel);
		let smooth = 0;
		for (let i = 0; i < length; i++) {
			const along = i / length;
			smooth += (Math.random() * 2 - 1 - smooth) * (0.36 - along * 0.3);
			data[i] = smooth * (1 - along) ** 3.4 * Math.min(1, i / (0.045 * sampleRate));
		}
	}
	return buffer;
};

/** What all its sounds are drawn from, a part at a time : made at once, it held the page for some frames */
export const makeMaterial = async (context: BaseAudioContext, rest: Rest): Promise<Material> => {
	const noise = await makeNoise(context, rest);
	await rest();
	const crackles = Array.from({ length: 4 }, () => makeCrackle(context));
	await rest();
	const echo = makeEcho(context);
	await rest();
	return { noise, crackles, echo };
};

/**
 * What the garden and the pond sound like, very low : no recording, all of it made here (nothing to download, never the
 * same twice). No music, nothing that beeps nor bounces, and nothing that goes on : silence first (a wind or a water
 * that never stops is a white noise, unbearable), and in it round notes, from afar, that swell and die away. The garden
 * : a breath of wind passing now and then, a brook heard for a moment ; dry leaves in autumn, crickets on a summer's
 * night, a muffled air over the snow. The pond : its water lapping once or twice, the brook that feeds it, a drop here
 * and there (frozen, it is silent). Over both from spring to autumn, a bird, the more so at dawn ; once a
 * night, an owl. The frog (never one unseen), the otter, the turtle are heard as they are
 * seen (`croak`, `plop`, `leap`, `plunge`, `surface`), the fireworks as they burst. Over them, the small sounds of what is done on the page.
 */
export class Soundscape {
	private readonly out: GainNode;
	/** The wind and the water, their rumble taken off */
	private readonly bed: BiquadFilterNode;
	private readonly echo: ConvolverNode;
	private readonly noise: AudioBuffer;
	/** Fireworks' sparks, a few rains of them : never the same twice in a row */
	private readonly crackles: AudioBuffer[];
	private rains = 0;
	/** When the last firework rolled (s) */
	private rolled = -Infinity;
	private readonly layers: Record<'breeze' | 'grass' | 'whistle' | 'lapping', Layer>;
	private scene: Scene = { place: null, season: 'spring', night: false };
	private time = 0;
	/** A breath of wind, a lap of the water : since when, how long (s), how much ; between two, nothing */
	private breath: Spell = { at: -Infinity, lasts: 1, much: 0 };
	private lap: Spell = { at: -Infinity, lasts: 1, much: 0 };
	/** How long before the owl calls, once a night (s) ; `Infinity`, it has */
	private owlIn = between(...OWL);
	/** The brook is heard until then (s) */
	private brookUntil = 0;
	/** How long before each comes again (s) */
	private readonly next = {
		breath: 3,
		lap: 2,
		brook: 6,
		bubble: 0,
		drop: 4,
		leaves: 5,
		crickets: 4,
		birds: 5
	};
	/** Where the brook runs (-1, the left, to 1) */
	private readonly brookSide = Math.random() < 0.5 ? -0.32 : 0.32;

	constructor(
		private readonly context: BaseAudioContext,
		{ noise, crackles, echo }: Material
	) {
		this.out = context.createGain();
		this.out.gain.value = 0;
		// (never louder than this, whatever adds up)
		const ceiling = context.createDynamicsCompressor();
		ceiling.threshold.value = -16;
		ceiling.ratio.value = 12;
		// (nothing shrill in it : its highest notes held back)
		const soft = context.createBiquadFilter();
		soft.type = 'highshelf';
		soft.frequency.value = 3800;
		soft.gain.value = -8;
		this.out.connect(soft).connect(ceiling).connect(context.destination);

		this.bed = context.createBiquadFilter();
		this.bed.type = 'highpass';
		this.bed.frequency.value = 130;
		this.bed.connect(this.out);
		this.noise = noise;
		this.crackles = crackles;
		this.echo = context.createConvolver();
		this.echo.buffer = echo;
		this.echo.connect(this.out);

		this.layers = {
			breeze: this.layer('lowpass', 380, 0.3, 0.7, -0.15),
			grass: this.layer('bandpass', 1500, 0.35, 1, 0.2),
			whistle: this.layer('bandpass', 420, 1.6, 0.9, 0.3),
			lapping: this.layer('lowpass', 420, 0.5, 0.6, -0.25)
		};
	}

	/** Comes up, or goes, in `duration` (s) */
	public fade(level: number, duration: number) {
		const { gain } = this.out;
		const now = this.context.currentTime;
		gain.cancelScheduledValues(now);
		gain.setTargetAtTime(level, now, duration / 3);
	}

	public setScene(scene: Scene) {
		this.scene = scene;
	}

	/** Every tenth of a second or so : the wind and the water move, what comes now and then comes */
	public tick(delta: number) {
		this.time += delta;
		const { place, season, veiled } = this.scene;
		// (the sun gone behind the moon, the birds fall silent, the crickets begin)
		const night = this.scene.night || eclipse.dark > 0.5;
		const winter = season === 'winter';
		const t = this.time;
		const told = performance.now() - air.at < 500;
		const gust = told ? air.gust : 0.5 + 0.5 * Math.sin(t * 0.37) * Math.sin(t * 0.23 + 1.3);
		const calm = (night ? 0.7 : 1) * (veiled ? 0.7 : 1);
		const garden = place === 'garden' ? calm : 0;
		const pond = place === 'pond' ? calm : 0;
		const { breeze, grass, whistle, lapping } = this.layers;

		if (this.due('breath', delta, [16, 38])) this.breath = { at: t, lasts: between(4.5, 8), much: between(0.5, 1) };
		const wind = swellOf(this.breath, t) * (garden + pond * 0.35);
		this.move(breeze, wind * (0.03 + gust * 0.025), (winter ? 200 : 240) + wind * 160);
		this.move(grass, winter ? 0 : wind * (0.004 + gust * 0.007), 900 + gust * 350);
		this.move(whistle, winter ? wind * 0.012 : 0, 360 + gust * 90);

		if (pond && !winter && this.due('lap', delta, [6, 16]))
			this.lap = { at: t, lasts: between(1.6, 2.8), much: between(0.4, 1) };
		const lap = swellOf(this.lap, t);
		this.move(lapping, pond * lap * 0.045, 300 + lap * 180, 0.25);

		// (its bubbles alone, never a hiss under them ; under the ice in winter : silent)
		if (place && !winter && this.due('brook', delta, pond ? [14, 32] : [24, 55]))
			this.brookUntil = t + between(3, 6);
		if (t < this.brookUntil && this.due('bubble', delta, [0.12, 0.6])) this.bubbles(garden * 0.6 + pond);

		// (they sing at dawn above all, hardly in autumn, never at night)
		const chorus: [number, number] = season === 'autumn' ? [30, 70] : sky.dawn > 0.3 ? [9, 20] : [18, 45];
		if (place && !winter && !night && this.due('birds', delta, chorus)) this.birds(veiled ? 0.5 : 1);

		// (the night itself, not an eclipse's ; once, then not before the next one)
		if (!this.scene.night) this.owlIn = between(...OWL);
		else if (place && !veiled && (this.owlIn -= delta) < 0) {
			this.owlIn = Infinity;
			this.owl();
		}

		if (place === 'pond' && !winter && this.due('drop', delta, [6, 18])) this.droplets();
		if (place === 'garden' && season === 'autumn' && this.due('leaves', delta, [9, 24])) this.leaves(gust);
		if (
			place === 'garden' &&
			night &&
			(season === 'summer' || season === 'spring') &&
			this.due('crickets', delta, [9, 22])
		)
			this.crickets();
	}

	/** Answers a gesture ; `side` : where it is heard from (-1, the left, to 1) */
	public play(name: Cue, side = 0) {
		const pan = side * WIDEST;
		const now = this.context.currentTime;
		switch (name) {
			case 'tap':
				return this.felt(now, 392, 0.05, pan);
			case 'link':
				return this.felt(now, 330, 0.05, pan);
			case 'on':
				// (two soft knocks, close together : up as it opens, back down as it closes)
				this.felt(now, 294, 0.045, pan);
				return this.felt(now + 0.085, 392, 0.05, pan);
			case 'off':
				this.felt(now, 392, 0.042, pan);
				return this.felt(now + 0.085, 294, 0.045, pan);
			case 'sent':
				this.felt(now, 294, 0.04, pan);
				this.felt(now + 0.11, 392, 0.043, pan);
				return this.felt(now + 0.25, 440, 0.048, pan, 1.8);
			case 'firework':
				return this.firework(now, pan);
			case 'croak':
				return this.croaks(now, pan);
			case 'sip':
				this.drop(now, between(620, 940), 0.008, pan, 0.6);
				return this.grain(now, 'lowpass', 900, 0.6, {
					level: 0.008,
					attack: 0.006,
					decay: 0.03,
					pan,
					wet: 0.4
				});
			case 'plop':
				this.grain(now, 'bandpass', 820, 0.35, { level: 0.036, attack: 0.014, decay: 0.045, pan, wet: 0.12 });
				this.bubble(now + 0.035, between(330, 430), 0.034, pan, 0.06);
				return this.stream(now + 0.03, 0.7, 30, 0.015, pan);
			case 'leap':
				// (the water torn open by its legs, then what it took up with it falling back)
				this.grain(now, 'bandpass', 1050, 0.35, { level: 0.028, attack: 0.03, decay: 0.05, pan, wet: 0.12 });
				this.stream(now + 0.02, 0.2, 9, 0.013, pan);
				return this.stream(now + 0.2, 0.7, 14, 0.011, pan);
			case 'plunge':
				return this.plunge(now, pan);
			case 'surface':
				// (the water sliding off its shell, a few drops falling back)
				this.grain(now, 'bandpass', 760, 0.35, { level: 0.012, attack: 0.15, decay: 0.09, pan, wet: 0.12 });
				return this.stream(now + 0.15, 1.1, 14, 0.008, pan);
			case 'sink':
				// (the water closing over its shell, a gulp, then the air it lets go)
				this.grain(now, 'bandpass', 820, 0.35, { level: 0.024, attack: 0.07, decay: 0.09, pan, wet: 0.12 });
				this.bubble(now + 0.09, between(340, 440), 0.02, pan, 0.06);
				this.bubble(now + 0.21, between(420, 560), 0.014, pan, 0.06);
				return this.stream(now + 0.08, 1.3, 32, 0.012, pan);
			case 'shutter':
				// (its mirror up, its curtain, its mirror down)
				this.touch(now, 0.055, pan);
				this.grain(now + 0.012, 'bandpass', 2600, 0.6, { level: 0.026, attack: 0.002, decay: 0.014, pan });
				this.grain(now + 0.085, 'bandpass', 2100, 0.7, { level: 0.026, attack: 0.002, decay: 0.018, pan });
				return this.touch(now + 0.09, 0.046, pan);
			// (each as its bill opens : `Ducks.ts`, twice a call)
			case 'quack':
				this.quack(now + 0.09, 262, 0.24, 0.013, pan);
				return this.quack(now + 0.46, 240, 0.16, 0.008, pan);
			case 'rasp':
				this.quack(now + 0.09, 176, 0.2, 0.0055, pan, 0.45);
				return this.quack(now + 0.46, 168, 0.15, 0.004, pan, 0.45);
			case 'peep':
				for (const after of [0.05, 0.225]) {
					const own = between(0.93, 1.07);
					this.whistle(now + after, [2150 * own, 2750 * own, 2500 * own], between(0.06, 0.08), {
						level: between(0.004, 0.006),
						pan,
						wet: 0.5
					});
				}
				return;
			case 'robin': {
				// (silvery, unhurried, falling, no two phrases alike)
				let at = now;
				let note = between(3900, 4600);
				for (let i = 0; i < 5 + Math.round(Math.random() * 3); i++) {
					const lasts = between(0.09, 0.22);
					const next = Math.max(2500, note * between(0.78, 1.08));
					const turned = note * between(0.94, 1.1);
					this.whistle(at, [note, turned, next], lasts, { level: 0.0068, pan, wet: 1.6 });
					at += lasts * between(1.05, 1.5);
					note = next;
				}
				return;
			}
			case 'hop':
				// (its fore paws, then its long hind feet : the grass pressed, hardly the ground under it)
				this.brush(now, 0.12, 0.022, pan);
				this.grain(now + 0.05, 'lowpass', 340, 0.3, {
					level: 0.03,
					attack: 0.022,
					decay: 0.045,
					pan,
					wet: 0.1
				});
				return this.brush(now + 0.07, 0.24, 0.03, pan);
			case 'graze':
				// (a few blades pulled, one after the other, taking its time)
				for (let i = 0, at = now + 0.4; i < 4; i++, at += between(0.32, 0.6)) this.brush(at, 0.2, 0.026, pan);
				return;
			case 'step':
				return this.brush(now, 0.5, 0.012, pan);
			case 'sniff':
				return this.snuffles(now, 1, 0.03, pan);
			case 'snuffle':
				return this.snuffles(now, 1.4, 0.016, pan);
			case 'curl':
				// (a huff, its spines drawn up all round it)
				this.grain(now, 'bandpass', 620, 0.6, { level: 0.022, attack: 0.09, decay: 0.09, pan, wet: 0.1 });
				return this.brush(now + 0.1, 0.6, 0.014, pan);
			case 'bristle':
				// (one long shiver, all its spines settling back together)
				return this.brush(now, 0.55, 0.018, pan);
			case 'flutter':
				for (let i = 0; i < 8; i++)
					this.grain(now + i * 0.062, 'bandpass', 820 - i * 40, 0.6, {
						level: 0.016 * (1 - i / 9),
						attack: 0.014,
						decay: 0.014,
						pan,
						wet: 0.35
					});
				return;
			case 'dabble':
				this.grain(now + 0.2, 'bandpass', 950, 0.35, {
					level: 0.009,
					attack: 0.07,
					decay: 0.06,
					pan,
					wet: 0.1
				});
				return this.stream(now + 0.24, 0.8, 24, 0.0065, pan);
			case 'found':
				// (a glass rung with a finger : a fifth, that lingers)
				[587, 880].forEach((note, i) =>
					this.tone(now + i * 0.17, note, note, {
						level: 0.017 - i * 0.005,
						attack: 0.03,
						decay: 0.42,
						pan,
						wet: 1.3
					})
				);
				return;
			case 'drop':
				return this.dip(now, pan);
			case 'dig':
				return this.crunch(now, pan, 1.35, 0.6);
			case 'snow':
				return this.crunch(now, pan);
			case 'grass':
				return this.brush(now, between(0.34, 0.46), 0.014, pan);
		}
	}

	private due(which: keyof Soundscape['next'], delta: number, [least, most]: [number, number]) {
		this.next[which] -= delta;
		if (this.next[which] > 0) return false;
		this.next[which] = between(least, most);
		return true;
	}

	private move({ gain, filter }: Layer, level: number, frequency: number, pace = CROSSING / 2) {
		const now = this.context.currentTime;
		gain.gain.setTargetAtTime(level, now, pace);
		filter.frequency.setTargetAtTime(frequency, now, 0.5);
	}

	/** One or two drops, far off */
	private droplets() {
		const now = this.context.currentTime + 0.02;
		const pan = between(-WIDEST, WIDEST);
		const count = Math.random() < 0.3 ? 2 : 1;
		for (let i = 0; i < count; i++)
			this.drop(now + i * between(0.25, 0.5), between(620, 1150), between(0.005, 0.013), pan, 1.5);
	}

	/** The brook over its stones : a few bubbles, close together, each its own note */
	private bubbles(much: number) {
		const now = this.context.currentTime + 0.02;
		const own = between(420, 900);
		for (let i = 0; i < 1 + Math.floor(Math.random() * 3); i++)
			this.drop(
				now + i * between(0.04, 0.11),
				own * between(0.85, 1.4),
				between(0.003, 0.009) * much,
				this.brookSide + between(-0.18, 0.18),
				0.8
			);
	}

	/** A tawny owl, deep in the trees : one long note, a silence, then its quavering call */
	private owl() {
		const start = this.context.currentTime + 0.02;
		const pan = between(-WIDEST, WIDEST);
		const pitch = between(0.95, 1.04);
		const hoot = (after: number, lasts: number, level: number) =>
			this.whistle(
				start + after,
				[690, 790, 770, 680].map((note) => note * pitch),
				lasts,
				{ level, pan, wet: 2 }
			);
		hoot(0, 0.8, 0.008);
		hoot(3, 0.16, 0.0035);
		for (let i = 0; i < 4; i++) hoot(3.6 + i * 0.15, 0.17, 0.0035 + i * 0.0008);
		hoot(4.22, 1.1, 0.008);
	}

	/**
	 * Heard the instant it bursts (from so far it should come later : it only seemed late), from behind the trees : a muffled roll that swells (never a sharp blow : a gunshot), then its
	 * sparks, a faint rain of them. Several at once : their rolls melt into one, their sparks thin out
	 */
	private firework(seen: number, pan: number) {
		const now = seen;
		const near = between(0.7, 1);
		const roll = near * Math.min(1, 0.3 + (now - this.rolled) * 0.6);
		this.rolled = now;
		this.grain(now, 'lowpass', 210, 0.3, { level: 0.075 * roll, attack: 0.035, decay: 0.26, pan, wet: 0.9 });
		// (a laptop, a phone hear nothing so low : some of it higher, for them)
		this.grain(now, 'bandpass', 430, 0.5, { level: 0.085 * roll, attack: 0.06, decay: 0.2, pan, wet: 1.2 });

		// (as far off as the roll : their edge lost on the way, the trees around them)
		const sparks = this.context.createBufferSource();
		const distance = this.context.createBiquadFilter();
		sparks.buffer = this.crackles[this.rains++ % this.crackles.length];
		sparks.playbackRate.value = between(0.75, 1);
		distance.type = 'lowpass';
		distance.frequency.value = between(1900, 2500);
		distance.Q.value = 0.3;
		sparks.connect(distance).connect(
			this.voice(now + SPARKLES, {
				level: 0.05 * near * (0.5 + roll / near / 2),
				attack: 0.45,
				decay: 0.8,
				pan,
				wet: 0.9
			})
		);
		sparks.start(now + SPARKLES);
	}

	/** The green frog : three rattles, each as its sacs swell (`Frog.ts`) */
	private croaks(start: number, pan: number) {
		const own = between(0.94, 1.06);
		for (let i = 0; i < 3; i++)
			this.throat(start + 0.02 + i * 0.5, between(0.25, 0.29), {
				rate: (open) => (31 + open * 13) * own,
				rough: 0.12,
				notes: (open) => [
					[(560 + open * 70) * own, 75, 1],
					[(1230 + open * 90) * own, 130, 0.6],
					[2150 * own, 260, 0.18]
				],
				voice: { level: 0.034, pan, wet: 0.35 }
			});
	}

	/**
	 * A duck's call, from across the water : it opens at once, holds, falls a little, then its bill shuts on it. All in its
	 * nose (hardly any low note), the second one shorter. `rough` (0..1) : a drake has hardly any voice left
	 */
	private quack(at: number, pitch: number, lasts: number, level: number, pan: number, rough = 0.1) {
		const own = pitch * between(0.96, 1.04);
		this.throat(at, lasts * between(0.94, 1.06), {
			shape: (t) => Math.min(1, t / 0.14) * (t < 0.62 ? 1 : Math.cos(((t - 0.62) / 0.38) * Math.PI * 0.5)),
			rate: (_, t) => own * (0.95 + Math.sin(Math.min(1, t * 2.4) * Math.PI) * 0.07 - t * 0.16),
			rough,
			notes: (open) => [
				[560 + open * 230, 170, 0.5],
				[1180 + open * 260, 210, 1],
				[2380 + open * 160, 330, 0.42]
			],
			voice: { level, pan, wet: 0.9 }
		});
	}

	/**
	 * An animal's voice : no steady note but small puffs of air (`rate` a second), none quite like the last (`rough`, 0..1),
	 * each ringing for an instant in its throat (`notes` : how high, how wide, how much), that opens then closes (0..1..0,
	 * along `shape`)
	 */
	private throat(
		at: number,
		lasts: number,
		{
			shape = (t) => Math.sin(t ** 0.75 * Math.PI),
			rate,
			rough,
			notes,
			voice
		}: {
			shape?: (t: number) => number;
			rate: (open: number, t: number) => number;
			rough: number;
			notes: (open: number) => [note: number, wide: number, much: number][];
			voice: Omit<Voice, 'decay'>;
		}
	) {
		const { sampleRate } = this.context;
		const buffer = this.context.createBuffer(1, Math.floor((lasts + 0.03) * sampleRate), sampleRate);
		const data = buffer.getChannelData(0);
		for (let t = 0; t < lasts;) {
			const open = Math.max(0, shape(t / lasts));
			const puff = open ** 0.7 * between(1 - rough * 0.7, 1);
			const from = Math.floor(t * sampleRate);
			for (const [note, wide, much] of notes(open)) {
				const rings = Math.min(data.length - from, Math.floor((1.6 / wide) * sampleRate));
				const phase = rough * Math.random() * 6;
				for (let i = 0; i < rings; i++) {
					const s = i / sampleRate;
					data[from + i] +=
						puff *
						much *
						Math.min(1, s / 0.0005) *
						Math.exp(-Math.PI * wide * s) *
						Math.sin(Math.PI * 2 * note * s + phase);
				}
			}
			t += between(1 - rough * 0.3, 1 + rough * 0.3) / rate(open, t / lasts);
		}
		// (cut short, its end would click)
		const tail = Math.floor(0.012 * sampleRate);
		for (let i = 0; i < tail; i++) data[data.length - 1 - i] *= i / tail;
		const source = this.context.createBufferSource();
		source.buffer = buffer;
		source.connect(this.voice(at, { ...voice, attack: 0.004, decay: 9 }));
		source.start(at);
	}

	/** One of the garden's birds, far off in the trees around, one phrase then a long silence */
	private birds(much: number) {
		const pan = between(-WIDEST, WIDEST);
		const level = between(0.0035, 0.0065) * much;
		const pitch = between(0.94, 1.05);
		let at = this.context.currentTime + 0.02;
		if (Math.random() < 0.68) {
			// (a blackbird : a few full notes, slow, each bending toward the next ; a whisper at the end, not always)
			let note = between(1650, 2150) * pitch;
			for (let i = 0; i < 3 + Math.floor(Math.random() * 3); i++) {
				const lasts = between(0.16, 0.36);
				const next = Math.max(1450, Math.min(2600, note * between(0.76, 1.28)));
				this.whistle(at, [note, note * between(0.96, 1.07), next], lasts, { level, pan, wet: 1.9 });
				at += lasts * between(1, 1.35);
				note = next * between(0.92, 1.08);
			}
			if (Math.random() < 0.5)
				this.whistle(
					at + 0.05,
					[2900, 3300, 2800, 3200, 2700].map((v) => v * pitch),
					0.3,
					{
						level: level * 0.22,
						pan,
						wet: 2
					}
				);
			return;
		}
		// (a willow warbler : a soft cascade, coming down as it fades)
		const notes = 9 + Math.floor(Math.random() * 4);
		for (let i = 0; i < notes; i++) {
			const t = i / (notes - 1);
			const note = (3700 - t * 1450) * pitch * between(0.98, 1.02);
			const lasts = 0.085 + t * 0.07;
			this.whistle(at, [note * 1.06, note, note * 0.93], lasts, {
				level: level * 0.75 * Math.sin((0.16 + t * 0.78) * Math.PI),
				pan,
				wet: 2
			});
			at += lasts * 1.28;
		}
	}

	/** A few dry leaves turned over by the wind */
	private leaves(gust: number) {
		const start = this.context.currentTime + 0.02;
		const from = between(-WIDEST, WIDEST);
		const count = 5 + Math.round(gust * 8);
		for (let i = 0; i < count; i++)
			this.grain(start + between(0, 0.9), 'bandpass', between(2000, 3800), 0.9, {
				level: between(0.004, 0.012),
				attack: 0.006,
				decay: between(0.015, 0.05),
				pan: from + between(-0.15, 0.15),
				wet: 0.15
			});
	}

	/** One of them, far off : a long even trill that swells, then dies away */
	private crickets() {
		const { context } = this;
		const start = context.currentTime + 0.02;
		const lasts = between(1.6, 3.2);
		const beats = between(24, 31);
		const steps = Math.ceil(lasts * 400);
		const swell = Float32Array.from({ length: steps }, (_, i) => {
			const t = i / (steps - 1);
			return Math.sin(t * Math.PI) ** 1.2 * (0.5 - 0.5 * Math.cos(t * lasts * beats * Math.PI * 2)) ** 1.5;
		});
		const chirp = context.createOscillator();
		const beat = context.createGain();
		chirp.frequency.value = between(3500, 3950);
		beat.gain.value = 0;
		beat.gain.setValueCurveAtTime(swell, start, lasts);
		chirp.connect(beat).connect(
			this.voice(start, {
				level: between(0.0022, 0.0045),
				attack: 0.01,
				decay: 9,
				pan: between(-WIDEST, WIDEST),
				wet: 0.9
			})
		);
		chirp.start(start);
		chirp.stop(start + lasts);
	}

	/** A camera's parts, meeting : short, dull, no note at all */
	private touch(at: number, level: number, pan: number) {
		this.grain(at, 'lowpass', between(820, 980), 0.4, { level, attack: 0.003, decay: 0.009, pan });
		this.grain(at, 'bandpass', between(1900, 2300), 0.7, { level: level * 0.3, attack: 0.002, decay: 0.004, pan });
	}

	/**
	 * The interface's : a bar of soft wood struck by a felt mallet, its hand over it at once. It holds its note (one that
	 * slides is a spaceship's), its wood heard only as it is struck, and nothing in it rustles
	 */
	private felt(at: number, note: number, level: number, pan: number, lasting = 1) {
		const pitch = note * between(0.994, 1.006);
		this.tone(at, pitch, pitch, { level, attack: 0.007, decay: 0.042 * lasting, pan, wet: 0.12 });
		this.tone(at, pitch * 2.01, pitch * 2.01, { level: level * 0.16, attack: 0.006, decay: 0.022, pan });
		this.tone(at, pitch * 3.93, pitch * 3.93, { level: level * 0.07, attack: 0.004, decay: 0.009, pan });
		this.grain(at, 'lowpass', 420, 0.3, { level: level * 0.5, attack: 0.005, decay: 0.012, pan });
	}

	/**
	 * A bird's note : it glides through `notes`, smooth from one to the next, a tremor in it, swells and fades (never a tone
	 * switched on and off), the least of its octave over it
	 */
	private whistle(at: number, notes: number[], lasts: number, { level, pan, wet }: Omit<Voice, 'decay'>) {
		const { context } = this;
		const steps = Math.max(24, Math.ceil(lasts * 260));
		const tremor = between(7, 11);
		const phase = Math.random() * 6;
		const pitch = new Float32Array(steps);
		const loud = new Float32Array(steps);
		for (let i = 0; i < steps; i++) {
			const t = i / (steps - 1);
			const along = Math.min(notes.length - 1.0001, t * (notes.length - 1));
			const k = Math.floor(along);
			const f = along - k;
			const bend = f * f * (3 - 2 * f);
			pitch[i] =
				(notes[k] + (notes[k + 1] - notes[k]) * bend) *
				(1 + 0.006 * Math.sin(t * lasts * tremor * Math.PI * 2 + phase));
			loud[i] = Math.sin(t ** 0.75 * Math.PI) ** 1.4;
		}
		const shape = context.createGain();
		shape.gain.value = 0;
		shape.gain.setValueCurveAtTime(loud, at, lasts);
		const out = this.voice(at, { level, attack: 0.004, decay: 9, pan, wet });
		shape.connect(out);
		for (const [octave, much] of [
			[1, 1],
			[2, 0.045]
		]) {
			const oscillator = context.createOscillator();
			const share = context.createGain();
			share.gain.value = much;
			oscillator.frequency.setValueCurveAtTime(octave === 1 ? pitch : pitch.map((v) => v * 2), at, lasts);
			oscillator.connect(share).connect(shape);
			oscillator.start(at);
			oscillator.stop(at + lasts);
		}
	}

	/**
	 * A bubble in the water, as it truly rings : for an instant only, the shorter the higher it is, its note rising a little
	 * as it nears the air. One alone is a beep, noise alone a knock on a stone : water is many of them, all unlike
	 */
	private bubble(at: number, frequency: number, level: number, pan: number, wet = 0) {
		const decay = 1 / (0.043 * frequency + 0.0014 * frequency ** 1.5);
		this.tone(at, frequency, frequency * between(1.04, 1.24), { level, attack: 0.0025, decay, pan, wet });
	}

	/** A drop falling in : its own bubble (`frequency`), smaller ones around it */
	private drop(at: number, frequency: number, level: number, pan: number, wet = 0.45) {
		this.bubble(at, frequency, level * 0.8, pan, wet * 0.3);
		for (let i = 0; i < 3; i++)
			this.bubble(
				at + between(0.004, 0.06),
				frequency * between(1.3, 3.2),
				level * between(0.08, 0.32),
				pan,
				wet * 0.3
			);
	}

	/** A finger dipped in the water : a soft lap, a handful of bubbles let go, fewer and smaller to the end */
	private dip(at: number, pan: number) {
		this.grain(at, 'bandpass', between(1100, 1500), 0.35, {
			level: 0.011,
			attack: 0.014,
			decay: 0.035,
			pan,
			wet: 0.1
		});
		this.bubble(at + 0.016, between(560, 760), 0.017, pan, 0.12);
		this.bubble(at + between(0.05, 0.085), between(760, 1050), 0.013, pan, 0.12);
		const count = 11 + Math.floor(Math.random() * 6);
		for (let i = 0; i < count; i++) {
			const t = Math.random() ** 1.4;
			this.bubble(
				at + 0.01 + t * 0.24,
				900 * 3.6 ** Math.random(),
				between(0.002, 0.0085) * (1 - t * 0.7),
				pan + between(-0.06, 0.06),
				0.12
			);
		}
	}

	/** Air let go under the water : `count` bubbles in `lasts` (s), thick at first, then fewer and smaller */
	private stream(at: number, lasts: number, count: number, level: number, pan: number) {
		for (let i = 0; i < count; i++) {
			const t = Math.random() ** 1.7;
			this.bubble(
				at + t * lasts,
				480 * 4.6 ** Math.random(),
				level * between(0.2, 1) * (1 - t * 0.75),
				pan + between(-0.1, 0.1),
				0.1
			);
		}
	}

	/**
	 * The otter going under : it slips in, it does not fall. The water parts along its back, closes over it with a gulp or
	 * two, and the air held in its coat comes up behind it
	 */
	private plunge(at: number, pan: number) {
		this.grain(at, 'bandpass', 720, 0.35, { level: 0.044, attack: 0.07, decay: 0.13, pan, wet: 0.15 });
		this.grain(at + 0.24, 'bandpass', 1250, 0.35, { level: 0.022, attack: 0.09, decay: 0.12, pan, wet: 0.15 });
		for (let i = 0; i < 4; i++)
			this.bubble(at + 0.12 + i * between(0.05, 0.13), between(270, 460), between(0.02, 0.032), pan, 0.06);
		this.stream(at + 0.06, 1.7, 64, 0.016, pan);
	}

	/**
	 * Something going through the grass for `lasts` (s) : one soft stroke that swells and dies away, its tufts giving way
	 * one into the next (apart from one another, they crackle), a little air over them
	 */
	private brush(at: number, lasts: number, level: number, pan: number) {
		const own = between(0.88, 1.14);
		[0.7, 1, 0.6].forEach((share, i) =>
			this.grain(at + lasts * 0.2 * i, 'bandpass', [900, 1350, 1050][i] * own * between(0.94, 1.06), 0.7, {
				level: level * share * between(0.8, 1),
				attack: lasts * between(0.2, 0.28),
				decay: lasts * 0.13,
				pan: pan + (i - 1) * 0.05
			})
		);
		this.grain(at + lasts * 0.12, 'bandpass', 2500 * own, 0.6, {
			level: level * 0.28,
			attack: lasts * 0.3,
			decay: lasts * 0.12,
			pan
		});
	}

	/**
	 * A small nose at work in the grass : breaths in and out, one running into the next (cut apart, they crackle), low and
	 * soft. `pitch` : a little one's is higher, quicker
	 */
	private snuffles(at: number, pitch: number, level: number, pan: number) {
		const { context } = this;
		const breaths = 4 + Math.floor(Math.random() * 3);
		const each = Array.from({ length: breaths }, (_, i) => ({
			much: between(0.55, 1) * (i % 2 ? 0.7 : 1),
			note: (i % 2 ? 430 : 610) * pitch * between(0.95, 1.05)
		}));
		const lasts = (breaths * between(0.24, 0.3)) / pitch;
		const steps = Math.ceil(lasts * 120);
		const loud = new Float32Array(steps);
		const note = new Float32Array(steps);
		for (let i = 0; i < steps; i++) {
			const t = (i / (steps - 1)) * breaths;
			const k = Math.min(breaths - 1, Math.floor(t));
			const swell = Math.sin((t - k) * Math.PI) ** 2;
			loud[i] = (0.14 + 0.86 * swell * each[k].much) * Math.min(1, t * 2, (breaths - t) * 1.4);
			note[i] = each[k].note * (0.9 + swell * 0.14);
		}
		const source = context.createBufferSource();
		const filter = context.createBiquadFilter();
		const breath = context.createGain();
		source.buffer = this.noise;
		filter.type = 'bandpass';
		filter.Q.value = 0.9;
		filter.frequency.setValueCurveAtTime(note, at, lasts);
		breath.gain.value = 0;
		breath.gain.setValueCurveAtTime(loud, at, lasts);
		source
			.connect(filter)
			.connect(breath)
			.connect(this.voice(at, { level, attack: 0.02, decay: 9, pan, wet: 0.1 }));
		source.start(at, Math.random() * (NOISE - 3));
		source.stop(at + lasts);
	}

	/** Fresh snow pressed by a finger : its fine crystals giving way, no thud under them */
	private crunch(at: number, pan: number, loud = 1, pace = 1) {
		for (let i = 0; i < 11; i++)
			this.grain(at + (i * 0.017 + between(0, 0.01)) * pace, 'bandpass', between(1500, 3000), 0.9, {
				// (at its fullest at once : it answers the finger)
				level: between(0.011, 0.026) * loud * (1 - i / 13),
				attack: 0.004,
				decay: between(0.008, 0.018),
				pan
			});
	}

	private tone(at: number, from: number, to: number, voice: Voice) {
		const oscillator = this.context.createOscillator();
		const end = at + (voice.attack ?? 0.003) + voice.decay * 5;
		oscillator.frequency.setValueAtTime(from, at);
		oscillator.frequency.exponentialRampToValueAtTime(to, at + voice.decay * 2);
		oscillator.connect(this.voice(at, voice));
		oscillator.start(at);
		oscillator.stop(end);
	}

	private grain(at: number, type: BiquadFilterType, frequency: number, q: number, voice: Voice) {
		const source = this.context.createBufferSource();
		const filter = this.context.createBiquadFilter();
		source.buffer = this.noise;
		filter.type = type;
		filter.frequency.value = frequency;
		filter.Q.value = q;
		source.connect(filter).connect(this.voice(at, voice));
		source.start(at, Math.random() * (NOISE - 2));
		source.stop(at + (voice.attack ?? 0.003) + voice.decay * 5);
	}

	/** Its shape in time, its side, and how much of it echoes */
	private voice(at: number, { level, attack = 0.003, decay, pan = 0, wet = 0 }: Voice) {
		const gain = this.context.createGain();
		const panner = this.context.createStereoPanner();
		// (nothing before its time : a gain starts at 1, its first sample got through, a click)
		gain.gain.value = 0;
		gain.gain.setValueAtTime(0, at);
		gain.gain.linearRampToValueAtTime(level, at + attack);
		gain.gain.setTargetAtTime(0, at + attack, decay);
		panner.pan.value = Math.max(-1, Math.min(1, pan));
		gain.connect(panner).connect(this.out);
		if (wet) {
			const send = this.context.createGain();
			send.gain.value = wet;
			panner.connect(send).connect(this.echo);
		}
		return gain;
	}

	private layer(type: BiquadFilterType, frequency: number, q: number, rate: number, pan: number): Layer {
		const source = this.context.createBufferSource();
		const filter = this.context.createBiquadFilter();
		const gain = this.context.createGain();
		const panner = this.context.createStereoPanner();
		source.buffer = this.noise;
		source.loop = true;
		// (each at its own pace : the same noise, never heard as such)
		source.playbackRate.value = rate;
		filter.type = type;
		filter.frequency.value = frequency;
		filter.Q.value = q;
		gain.gain.value = 0;
		panner.pan.value = pan;
		source.connect(filter).connect(gain).connect(panner).connect(this.bed);
		source.start(0, Math.random() * NOISE);
		return { gain, filter };
	}
}
