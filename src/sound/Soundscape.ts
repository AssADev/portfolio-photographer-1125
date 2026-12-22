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

type Layer = { gain: GainNode; filter: BiquadFilterNode };
type Voice = { level: number; attack?: number; decay: number; pan?: number; wet?: number };

/** The noise everything breathes from : how long before it comes round again (s), and how long its ends are melted (s) */
const NOISE = 9;
const SEAM = 0.5;
/** How long a scene takes to give way to another (s, two thirds of the way) */
const CROSSING = 1.1;
/** How far to a side a sound may be heard (0..1) */
const WIDEST = 0.55;

const between = (from: number, to: number) => from + Math.random() * (to - from);

/**
 * What the garden and the pond sound like, very low : no recording, all of it made here (nothing to download, never the
 * same twice). Nothing that beeps nor bounces : round notes, from afar, that swell and die away, long silences between. The
 * garden : its wind, following the gusts that bend the grass ; dry leaves in autumn, crickets on a summer's night, a muffled
 * air over the snow. The pond : its water lapping, a drop here and there ; in winter the ice, which ticks now and then. A
 * bird over both from spring to autumn, the more so at dawn. The
 * frog and the otter are heard as they are seen (`croak`, `plop`, `plunge`). Over them, the small sounds answering the clicks.
 */
export class Soundscape {
	private readonly out: GainNode;
	/** What never stops, its rumble taken off */
	private readonly bed: BiquadFilterNode;
	private readonly echo: ConvolverNode;
	private readonly noise: AudioBuffer;
	private readonly layers: Record<'breeze' | 'grass' | 'whistle' | 'water' | 'lapping', Layer>;
	private scene: Scene = { place: null, season: 'spring', night: false };
	private time = 0;
	/** The water lapping : until when, how much */
	private lap = { until: 0, much: 0 };
	/** How long before each comes again (s) */
	private readonly next = { lap: 0.5, drop: 1.5, leaves: 3, crickets: 2, ice: 5, birds: 3 };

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
		this.echo = context.createConvolver();
		this.echo.buffer = this.makeEcho();
		this.echo.connect(this.out);

		this.layers = {
			breeze: this.layer('lowpass', 380, 0.3, 0.7, -0.15),
			grass: this.layer('bandpass', 1500, 0.35, 1, 0.2),
			whistle: this.layer('bandpass', 420, 1.6, 0.9, 0.3),
			water: this.layer('lowpass', 420, 0.4, 0.55, 0.1),
			lapping: this.layer('bandpass', 760, 0.9, 0.8, -0.25)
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
		// (two swells that never meet twice the same way)
		const swell = 0.5 + 0.28 * Math.sin(t * 0.9) + 0.22 * Math.sin(t * 0.53 + 2);
		if (this.due('lap', delta, [2.2, 6.5])) this.lap = { until: t + between(0.4, 1.1), much: between(0.35, 1) };
		const lap = t < this.lap.until ? this.lap.much : 0;
		const calm = (night ? 0.7 : 1) * (veiled ? 0.7 : 1);
		const garden = place === 'garden' ? calm : 0;
		const pond = place === 'pond' ? calm : 0;
		const { breeze, grass, whistle, water, lapping } = this.layers;

		this.move(
			breeze,
			garden * (0.022 + gust * 0.05) + pond * (winter ? 0.032 : 0.012),
			(winter ? 240 : 320) + gust * 220
		);
		this.move(grass, garden * (winter ? 0.003 : 0.008 + gust * gust * 0.03), 1200 + gust * 700);
		this.move(whistle, (garden || pond * 0.7) * (winter ? 0.006 + gust * 0.018 : 0), 360 + gust * 120);
		this.move(water, pond * (winter ? 0.02 : 0.03 + swell * 0.028), winter ? 210 : 340 + swell * 160);
		this.move(lapping, pond * (winter ? 0.004 : 0.01 + lap * 0.032), 520 + lap * 260, 0.7);

		// (they sing at dawn above all, hardly in autumn, never at night)
		const chorus: [number, number] = season === 'autumn' ? [30, 70] : sky.dawn > 0.3 ? [6, 14] : [14, 34];
		if (place && !winter && !night && this.due('birds', delta, chorus)) this.birds(veiled ? 0.5 : 1);

		if (place === 'pond' && this.due('drop', delta, winter ? [9, 22] : [4, 13])) this.droplets();
		if (place === 'pond' && winter && this.due('ice', delta, [16, 38])) this.ticks();
		if (place === 'garden' && season === 'autumn' && this.due('leaves', delta, [3, 9])) this.leaves(gust);
		if (
			place === 'garden' &&
			night &&
			(season === 'summer' || season === 'spring') &&
			this.due('crickets', delta, [4, 10])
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
				return this.felt(now, 620 * pitch, 0.03, pan);
			case 'link':
				this.felt(now, 520 * pitch, 0.03, pan);
				return this.grain(now + 0.02, 'bandpass', 1500, 0.5, {
					level: 0.012,
					attack: 0.05,
					decay: 0.1,
					pan,
					wet: 0.4
				});
			case 'on':
				this.felt(now, 494, 0.024, pan);
				return this.felt(now + 0.11, 659, 0.024, pan);
			case 'off':
				this.felt(now, 659, 0.02, pan);
				return this.felt(now + 0.11, 494, 0.02, pan);
			case 'croak':
				return this.croaks(now, pan, far);
			case 'toad': {
				// (each its own note, always the same : told by where it sings)
				const note = 1180 + ((Math.abs(pan) * 1000) % 7) * 46 + (pan > 0 ? 24 : 0);
				const near = 1 - far * 0.72;
				this.tone(now, note, note * 0.996, {
					level: 0.012 * near,
					attack: 0.02,
					decay: 0.055,
					pan,
					wet: 0.5 + far * 1.3
				});
				return this.tone(now, note * 2, note * 1.99, {
					level: 0.0009 * near,
					attack: 0.012,
					decay: 0.035,
					pan,
					wet: 0.5
				});
			}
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
				this.felt(now, 900, 0.03, pan);
				this.grain(now + 0.012, 'bandpass', 2600, 0.6, { level: 0.026, attack: 0.002, decay: 0.014, pan });
				this.grain(now + 0.085, 'bandpass', 2100, 0.7, { level: 0.026, attack: 0.002, decay: 0.018, pan });
				return this.felt(now + 0.09, 700, 0.024, pan);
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
				this.drop(now, between(560, 700), 0.028, pan, 0.8);
				return this.drop(now + between(0.13, 0.2), between(840, 1050), 0.008, pan, 1);
			case 'snow':
				return this.crunch(now, pan);
			case 'ice':
				this.tone(now, 1650 * pitch, 1610 * pitch, { level: 0.007, attack: 0.004, decay: 0.12, pan, wet: 1.2 });
				return this.grain(now, 'bandpass', 2800, 0.8, { level: 0.014, decay: 0.016, pan, wet: 0.7 });
			case 'grass':
				return this.grain(now, 'bandpass', between(1300, 1900), 0.45, {
					level: 0.034,
					attack: 0.05,
					decay: 0.15,
					pan,
					wet: 0.1
				});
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

	/** The ice under its own weight : two or three faint cracks, far off, the pond around them */
	private ticks() {
		const now = this.context.currentTime + 0.02;
		const pan = between(-WIDEST, WIDEST);
		for (let i = 0; i < 2 + Math.round(Math.random()); i++) {
			const at = now + i * between(0.14, 0.5);
			this.grain(at, 'bandpass', between(900, 1900), 1.6, { level: 0.012, decay: 0.012, pan, wet: 1.8 });
			this.tone(at, between(300, 420), 290, { level: 0.005, attack: 0.006, decay: 0.07, pan, wet: 1.8 });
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

	/** A fingertip on felt : round, short, hardly a note */
	private felt(at: number, frequency: number, level: number, pan: number) {
		this.tone(at, frequency, frequency * 0.94, { level, attack: 0.006, decay: 0.032, pan, wet: 0.25 });
		this.grain(at, 'lowpass', 1500, 0.4, { level: level * 0.5, attack: 0.004, decay: 0.012, pan, wet: 0.1 });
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

	/** A bubble closing under a drop : its note hardly rises (more, it bounced like a toy's) */
	private drop(at: number, frequency: number, level: number, pan: number, wet = 0.45) {
		this.tone(at, frequency, frequency * between(1.1, 1.22), { level, attack: 0.006, decay: 0.05, pan, wet });
	}

	/** Snow packed underfoot */
	private crunch(at: number, pan: number) {
		this.grain(at, 'lowpass', 320, 0.5, { level: 0.055, attack: 0.02, decay: 0.1, pan });
		for (let i = 0; i < 9; i++)
			this.grain(at + i * 0.013 + between(0, 0.008), 'bandpass', between(1200, 2800), 1, {
				level: between(0.014, 0.034),
				attack: 0.002,
				decay: between(0.008, 0.02),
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
