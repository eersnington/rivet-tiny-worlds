/**
 * The sound of Tiny Worlds: one small instrument, synthesized with Tone.js.
 * It has three voices, a soft marimba pluck, an airy pad and a breath of
 * air, which share one reverb and a master limiter. Every note is from the
 * one scale in `cue.ts`. Browsers start audio only after a press or a key,
 * so the `Speaker` service builds its voices only when `open` runs after the
 * first one, and its Layer disposes them when the app unmounts.
 */
import { Context, Effect, Layer, Option } from "effect";
import * as Tone from "tone";
import { CRUMBLE_MS } from "../pixel/scene.ts";
import { Cue, SCALE } from "./cue.ts";

/** The voices of the app and the nodes they play through. */
interface Voices {
	readonly pluck: Tone.PolySynth<Tone.FMSynth>;
	readonly pad: Tone.PolySynth<Tone.Synth>;
	readonly reverb: Tone.Reverb;
	readonly meter: Tone.Meter;
	/** Every node the speaker made, to dispose when it closes. */
	readonly nodes: ReadonlyArray<Tone.ToneAudioNode>;
	/** When the last plucked note was scheduled, so fast notes are spaced, not stacked. */
	readonly lastNote: { at: number };
}

/** Plucked notes are at least this far apart, in seconds. */
const NOTE_GAP = 0.06;

/** A note that would wait longer than this behind others is dropped, so fast hands never pile up a burst. */
const MAX_NOTE_LAG = 0.3;

/** Up to this much is added to each note's time, so fast notes sound played, not machined. */
const HUMAN_TIME = 0.012;

const buildVoices = (): Voices => {
	const limiter = new Tone.Limiter(-3).toDestination();
	const master = new Tone.Volume(-6).connect(limiter);
	const meter = new Tone.Meter({ normalRange: true, smoothing: 0.5 });
	master.connect(meter);
	const reverb = new Tone.Reverb({
		decay: 3,
		preDelay: 0.02,
		wet: 0.32,
	}).connect(master);

	// A soft marimba: FM with a near-3:1 ratio, a quick bright attack and a short tail.
	const pluck = new Tone.PolySynth(Tone.FMSynth, {
		harmonicity: 3.01,
		modulationIndex: 1.8,
		oscillator: { type: "sine" },
		modulation: { type: "sine" },
		envelope: { attack: 0.003, decay: 0.5, sustain: 0, release: 0.3 },
		modulationEnvelope: {
			attack: 0.002,
			decay: 0.06,
			sustain: 0,
			release: 0.05,
		},
	}).connect(reverb);
	pluck.maxPolyphony = 10;
	pluck.volume.value = -4;

	// An airy pad under phrases: three detuned triangles through a low-pass filter.
	const padFilter = new Tone.Filter(1400, "lowpass").connect(reverb);
	const pad = new Tone.PolySynth(Tone.Synth, {
		oscillator: { type: "fattriangle", count: 3, spread: 14 },
		envelope: { attack: 0.3, decay: 0.4, sustain: 0.5, release: 1.4 },
	}).connect(padFilter);
	pad.maxPolyphony = 6;
	pad.volume.value = -19;

	return {
		pluck,
		pad,
		reverb,
		meter,
		nodes: [pluck, pad, padFilter, reverb, meter, master, limiter],
		lastNote: { at: 0 },
	};
};

/** The level of what is playing now, as 0 to 3 bars of the speaker icon. */
const levelOf = (voices: Voices) => {
	const level = voices.meter.getValue();
	const value = Array.isArray(level) ? (level[0] ?? 0) : level;
	if (value > 0.06) return 3;
	if (value > 0.02) return 2;
	if (value > 0.004) return 1;
	return 0;
};

// VOICES

/** A note of the scale. Steps past either end clamp to the ends. */
const scaleNote = (step: number) =>
	SCALE[Math.max(0, Math.min(SCALE.length - 1, Math.round(step)))] ?? "C4";

/**
 * Plays one plucked note, spaced after the one before it and slightly
 * humanized. A note that would land too late is dropped.
 */
const pluckNote = (
	speaker: Voices,
	step: number,
	time: number,
	velocity: number,
	duration = 0.3,
) => {
	const at = Math.max(time, speaker.lastNote.at + NOTE_GAP);
	if (at - time > MAX_NOTE_LAG) return;
	speaker.lastNote.at = at;
	const human = Math.random() * HUMAN_TIME;
	const feel = 0.9 + Math.random() * 0.12;
	speaker.pluck.triggerAttackRelease(
		scaleNote(step),
		duration,
		at + human,
		Math.min(1, velocity * feel),
	);
};

/** Notes of the pad, held together for `duration` seconds. */
const padChord = (
	speaker: Voices,
	notes: ReadonlyArray<string>,
	time: number,
	duration: number,
	velocity: number,
) => speaker.pad.triggerAttackRelease([...notes], duration, time, velocity);

/**
 * A breath of air: pink noise through a band-pass filter whose frequency
 * follows `path` (seconds from the start, hertz). Each breath has its own
 * nodes, so breaths can overlap, and they are freed when it stops.
 */
const air = (
	speaker: Voices,
	time: number,
	options: {
		readonly attack: number;
		readonly decay: number;
		readonly gain: number;
		readonly path: ReadonlyArray<readonly [number, number]>;
	},
) => {
	const envelope = new Tone.AmplitudeEnvelope({
		attack: options.attack,
		decay: options.decay,
		sustain: 0,
		release: 0.1,
	}).connect(speaker.reverb);
	const filter = new Tone.Filter(
		options.path[0]?.[1] ?? 400,
		"bandpass",
	).connect(envelope);
	filter.Q.value = 0.9;
	const noise = new Tone.Noise("pink").connect(filter);
	noise.volume.value = -16;
	for (const [at, hertz] of options.path)
		filter.frequency.linearRampToValueAtTime(hertz, time + at);
	noise.onstop = () => {
		noise.dispose();
		filter.dispose();
		envelope.dispose();
	};
	noise.start(time).stop(time + options.attack + options.decay + 0.2);
	envelope.triggerAttack(time, options.gain);
};

const play = (speaker: Voices, cue: Cue, time: number) =>
	Cue.match(cue, {
		Note: ({ step, velocity }) => pluckNote(speaker, step, time, velocity),

		Lift: ({ step }) => {
			pluckNote(speaker, step, time, 0.38, 0.2);
			pluckNote(speaker, step - 1, time + 0.08, 0.28, 0.25);
		},

		Pick: ({ step }) => pluckNote(speaker, step, time, 0.3, 0.15),

		Seed: () => {
			pluckNote(speaker, 8, time, 0.45, 0.15);
			pluckNote(speaker, 10, time + 0.07, 0.5, 0.15);
			pluckNote(speaker, 12, time + 0.14, 0.55, 0.3);
			air(speaker, time + 0.05, {
				attack: 0.06,
				decay: 0.35,
				gain: 0.35,
				path: [
					[0, 700],
					[0.35, 2600],
				],
			});
		},

		Sprout: () => {
			padChord(speaker, ["C4", "E4", "G4"], time, 0.9, 0.35);
			for (const [index, step] of [10, 12, 13, 15].entries()) {
				pluckNote(speaker, step, time + index * 0.08, 0.35 + index * 0.08);
			}
		},

		Birth: () => {
			padChord(speaker, ["C3", "G3", "C4"], time, 1.1, 0.4);
			for (const [index, step] of [5, 6, 7, 8, 9, 10].entries()) {
				pluckNote(
					speaker,
					step,
					time + 0.12 + index * 0.09,
					0.3 + index * 0.06,
				);
			}
			air(speaker, time, {
				attack: 0.3,
				decay: 0.5,
				gain: 0.25,
				path: [
					[0, 300],
					[0.8, 1400],
				],
			});
		},

		Flight: () =>
			air(speaker, time, {
				attack: 0.14,
				decay: 0.36,
				gain: 0.4,
				path: [
					[0, 320],
					[0.2, 1600],
					[0.5, 500],
				],
			}),

		Fog: () => {
			padChord(speaker, ["A3", "E4"], time, 1.1, 0.3);
			air(speaker, time, {
				attack: 0.5,
				decay: 1,
				gain: 0.35,
				path: [
					[0, 180],
					[0.7, 380],
					[1.5, 170],
				],
			});
		},

		Clear: () => {
			pluckNote(speaker, 8, time, 0.45, 0.2);
			pluckNote(speaker, 10, time + 0.09, 0.45, 0.25);
		},

		Collapse: () => {
			const falling = [12, 10, 9, 7, 5, 4, 2, 0];
			const gap = CRUMBLE_MS / 1000 / falling.length;
			for (const [index, step] of falling.entries()) {
				pluckNote(speaker, step, time + index * gap, 0.5 - index * 0.04, 0.25);
			}
			air(speaker, time, {
				attack: 0.2,
				decay: CRUMBLE_MS / 1000,
				gain: 0.3,
				path: [
					[0, 500],
					[CRUMBLE_MS / 1000, 150],
				],
			});
			padChord(speaker, ["C2", "G2"], time + CRUMBLE_MS / 1000, 1.2, 0.45);
		},

		Sweep: () => {
			pluckNote(speaker, 12, time, 0.28, 0.15);
			pluckNote(speaker, 10, time + 0.07, 0.24, 0.15);
			pluckNote(speaker, 7, time + 0.14, 0.2, 0.3);
			air(speaker, time, {
				attack: 0.04,
				decay: 0.3,
				gain: 0.25,
				path: [
					[0, 2400],
					[0.3, 900],
				],
			});
		},

		Refuse: () => padChord(speaker, ["C3", "G3"], time, 0.35, 0.35),
	});

/**
 * Plays cues, each at its delay from now. A sound never breaks the app: Tone
 * refuses some overlapping schedules, and losing one note is fine.
 */
const playCues = (voices: Voices, cues: ReadonlyArray<Cue>) => {
	const now = Tone.now();
	for (const cue of cues) {
		try {
			play(voices, cue, now + (cue._tag === "Note" ? cue.delay : 0));
		} catch {
			// Dropped with its note, as above.
		}
	}
};

/**
 * The app's one instrument. Until `open` runs, it plays nothing and its
 * level is 0, since the browser has not let the page start audio yet.
 */
export class Speaker extends Context.Service<
	Speaker,
	{
		/** Starts audio and builds the voices. Opening twice keeps the first voices. */
		readonly open: Effect.Effect<void, unknown>;
		/** Plays cues while the speaker is open, and does nothing while it is not. */
		readonly play: (cues: ReadonlyArray<Cue>) => Effect.Effect<void>;
		/** Mutes or unmutes everything, including sounds already scheduled. */
		readonly mute: (isMuted: boolean) => Effect.Effect<void>;
		/** How loud the speaker is now, from 0 to 3 bars. */
		readonly level: Effect.Effect<number>;
	}
>()("tiny-worlds/Speaker") {
	/** The voices live as long as the Layer, and are disposed with it. */
	static readonly layer = Layer.effect(
		Speaker,
		Effect.gen(function* () {
			let voices = Option.none<Voices>();
			const whenOpen = (use: (open: Voices) => void) =>
				Effect.sync(() => {
					if (Option.isSome(voices)) use(voices.value);
				});
			yield* Effect.addFinalizer(() =>
				whenOpen((open) => {
					for (const node of open.nodes) node.dispose();
					voices = Option.none();
				}),
			);
			return Speaker.of({
				open: Effect.promise(() => Tone.start()).pipe(
					Effect.andThen(
						Effect.sync(() => {
							if (Option.isNone(voices)) voices = Option.some(buildVoices());
						}),
					),
				),
				play: (cues) => whenOpen((open) => playCues(open, cues)),
				mute: (isMuted) =>
					Effect.sync(() => {
						Tone.getDestination().mute = isMuted;
					}),
				level: Effect.sync(() =>
					Option.match(voices, { onNone: () => 0, onSome: levelOf }),
				),
			});
		}),
	);
}
