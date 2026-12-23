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

/**
 * What the garden and the pond sound like, very low : no recording, all of it made here (nothing to download, never the
 * same twice). No music, nothing that beeps nor bounces, and nothing that goes on : silence first (a wind or a water
 * that never stops is a white noise, unbearable), and in it round notes, from afar, that swell and die away. The garden
 * : a breath of wind passing now and then, a brook heard for a moment ; dry leaves in autumn, crickets on a summer's
 * night, a muffled air over the snow. The pond : its water lapping once or twice, the brook that feeds it, a drop here
 * and there (frozen, it is silent). Over both from spring to autumn, a bird, the more so at dawn, and a frog from time
 * to time, the more so at night ; once a night, an owl. The frog and the otter are heard as they are seen (`croak`,
 * `plop`, `plunge`), the fireworks as they burst. Over them, the small sounds of what is done on the page.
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
		birds: 5,
		frog: 14
	};
	/** Where the brook runs (-1, the left, to 1) */
	private readonly brookSide = Math.random() < 0.5 ? -0.32 : 0.32;

	constructor(private readonly context: BaseAudioContext) {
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
		this.noise = this.makeNoise();
		this.crackles = Array.from({ length: 4 }, () => this.makeCrackle());
		this.echo = context.createConvolver();
		this.echo.buffer = this.makeEcho();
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

		// (never in the cold : they sleep in the mud)
		if (place && !winter && !veiled) {
			const often: [number, number] = season === 'autumn' ? [70, 150] : night ? [16, 42] : [38, 95];
			if (this.due('frog', delta, often)) this.frogs(night, place === 'garden' ? 0.93 : 0.8);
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

	/** Answers a gesture ; `side` : where it is heard from (-1, the left, to 1), `far` : how far off (0..1) */
	public play(name: Cue, side = 0, far = 0) {
		const pan = side * WIDEST;
		const now = this.context.currentTime;
		const pitch = between(0.97, 1.03);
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
				return this.croaks(now, pan, far);
			case 'toad':
				return this.toad(now, pan, far);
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
				this.grain(now, 'lowpass', 1100, 0.6, { level: 0.034, attack: 0.008, decay: 0.05, pan, wet: 0.5 });
				this.tone(now, 190, 130, { level: 0.03, attack: 0.008, decay: 0.05, pan, wet: 0.4 });
				return this.drop(now + 0.07, between(400, 520), 0.024, pan, 0.8);
			case 'plunge':
				this.tone(now, 120, 74, { level: 0.045, attack: 0.02, decay: 0.12, pan, wet: 0.3 });
				this.grain(now, 'lowpass', 850, 0.5, { level: 0.055, attack: 0.04, decay: 0.18, pan, wet: 0.6 });
				this.grain(now + 0.12, 'bandpass', 1500, 0.4, {
					level: 0.018,
					attack: 0.05,
					decay: 0.22,
					pan,
					wet: 0.5
				});
				// (the air it takes down with it comes up again)
				for (let i = 0; i < 5; i++)
					this.drop(now + 0.3 + i * between(0.09, 0.17), between(320, 620), between(0.004, 0.012), pan, 0.8);
				return;
			case 'shutter':
				// (its mirror up, its curtain, its mirror down)
				this.touch(now, 0.055, pan);
				this.grain(now + 0.012, 'bandpass', 2600, 0.6, { level: 0.026, attack: 0.002, decay: 0.014, pan });
				this.grain(now + 0.085, 'bandpass', 2100, 0.7, { level: 0.026, attack: 0.002, decay: 0.018, pan });
				return this.touch(now + 0.09, 0.046, pan);
			case 'quack': {
				// (« coin coin » : the first the loudest, the next ones falling)
				const times = Math.random() < 0.2 ? 3 : 2;
				for (let i = 0; i < times; i++)
					this.quack(now + i * between(0.27, 0.33), 0.9 - i * 0.05, 0.03 * (1 - i * 0.28), pan);
				return;
			}
			case 'rasp':
				return this.quack(now, 0.68, 0.015, pan, 0.2);
			case 'peep':
				for (let i = 0; i < 2 + Math.round(Math.random()); i++)
					this.whistle(now + i * between(0.17, 0.24), [2900 * pitch, 3300 * pitch, 3050 * pitch], 0.09, {
						level: 0.0085,
						pan,
						wet: 0.9
					});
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
				this.drop(now + 0.25, between(420, 520), 0.018, pan, 0.8);
				this.grain(now + 0.22, 'lowpass', 900, 0.6, { level: 0.018, attack: 0.03, decay: 0.08, pan, wet: 0.5 });
				return this.drop(now + 0.42, between(620, 800), 0.009, pan, 0.8);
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
				return this.rustle(now, pan);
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

	/** One of them far off, another perhaps answering it from elsewhere : the frog, by night the toad and its bell */
	private frogs(night: boolean, far: number) {
		const side = between(-1, 1);
		const now = this.context.currentTime + 0.02;
		const calls = Math.random() < 0.45 ? 2 : 1;
		for (let i = 0; i < calls; i++) {
			const pan = (i ? -side : side) * WIDEST;
			const at = now + i * between(1.9, 3.2);
			if (night && Math.random() < 0.5) this.toad(at, pan, far);
			else this.croaks(at, pan, Math.min(1, far + i * 0.05));
		}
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

	/** The green frog : three rattles, each a run of quick beats, as its sacs swell */
	private croaks(start: number, pan: number, far = 0) {
		const pitch = between(0.94, 1.06) * (1 - far * 0.08);
		const near = 1 - far * 0.82;
		const wet = 0.7 + far * 1.6;
		for (let i = 0; i < 3; i++)
			for (let j = 0; j < 9; j++) {
				const at = start + 0.06 + i * 0.5 + j * 0.026;
				const swell = Math.sin(((j + 1) / 10) * Math.PI);
				this.tone(at, 610 * pitch, 575 * pitch, {
					level: 0.0085 * swell * near,
					attack: 0.005,
					decay: 0.006,
					pan,
					wet
				});
				this.tone(at, 1290 * pitch, 1220 * pitch, {
					level: 0.0038 * swell * near,
					attack: 0.004,
					decay: 0.005,
					pan,
					wet
				});
			}
	}

	/** The midwife toad : one soft bell. Each its own note, always the same : told by where it sings */
	private toad(at: number, pan: number, far: number) {
		const note = 1180 + ((Math.abs(pan) * 1000) % 7) * 46 + (pan > 0 ? 24 : 0);
		const near = 1 - far * 0.72;
		this.tone(at, note, note * 0.996, {
			level: 0.012 * near,
			attack: 0.02,
			decay: 0.055,
			pan,
			wet: 0.5 + far * 1.3
		});
		this.tone(at, note * 2, note * 1.99, { level: 0.0009 * near, attack: 0.012, decay: 0.035, pan, wet: 0.5 });
	}

	/** A duck's call : a reed's buzz through its throat, opening then closing (« coin »), a breath of air in it */
	private quack(at: number, pitch: number, level: number, pan: number, lasts = 0.15) {
		const own = pitch * between(0.96, 1.05);
		const reed = this.context.createOscillator();
		const out = this.voice(at, { level, attack: 0.026, decay: lasts * 0.4, pan, wet: 0.8 });
		reed.type = 'sawtooth';
		reed.frequency.setValueAtTime(250 * own, at);
		reed.frequency.linearRampToValueAtTime(305 * own, at + lasts * 0.3);
		reed.frequency.exponentialRampToValueAtTime(205 * own, at + lasts * 1.5);
		// (its throat : two resonances, sliding up from « oi » to « in »)
		for (const [from, to, q, much] of [
			[640, 980, 2.2, 1.5],
			[1500, 1900, 2.6, 0.5]
		]) {
			const throat = this.context.createBiquadFilter();
			const share = this.context.createGain();
			throat.type = 'bandpass';
			throat.Q.value = q;
			throat.frequency.setValueAtTime(from * own, at);
			throat.frequency.linearRampToValueAtTime(to * own, at + lasts * 0.55);
			throat.frequency.linearRampToValueAtTime(to * 0.72 * own, at + lasts * 1.5);
			share.gain.value = much;
			reed.connect(throat).connect(share).connect(out);
		}
		reed.start(at);
		reed.stop(at + lasts * 3);
		this.grain(at, 'bandpass', 1500 * own, 1.2, { level: level * 0.2, attack: 0.01, decay: lasts * 0.3, pan });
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

	/** Fingers through the grass : a few blades brushed, one after the other, none of them struck */
	private rustle(at: number, pan: number) {
		const blades = 6 + Math.floor(Math.random() * 4);
		for (let i = 0; i < blades; i++) {
			const t = i / blades;
			this.grain(at + t * 0.26 + between(0, 0.03), 'bandpass', between(2300, 4200), 0.8, {
				level: between(0.009, 0.02) * Math.sin((0.2 + t * 0.75) * Math.PI),
				attack: between(0.015, 0.03),
				decay: between(0.014, 0.03),
				pan: pan + between(-0.06, 0.06)
			});
		}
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

	/** Pink noise, its end melted into its start : it loops unheard */
	private makeNoise() {
		const { sampleRate } = this.context;
		const length = Math.floor(NOISE * sampleRate);
		const seam = Math.floor(SEAM * sampleRate);
		const buffer = this.context.createBuffer(2, length, sampleRate);
		for (let channel = 0; channel < 2; channel++) {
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
	}

	/** Tiny soft sparks, thick at first, then fewer and fewer (one sound for them all : they cost nothing) */
	private makeCrackle() {
		const { sampleRate } = this.context;
		const buffer = this.context.createBuffer(1, Math.floor(CRACKLE * sampleRate), sampleRate);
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
	}

	/** An open place's echo : soft, coming up slowly, long to die, its high notes gone first */
	private makeEcho() {
		const { sampleRate } = this.context;
		const length = Math.floor(2.8 * sampleRate);
		const buffer = this.context.createBuffer(2, length, sampleRate);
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
	}
}
