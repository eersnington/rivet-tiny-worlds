import { Schema } from "effect";
import { defineTaggedUnion } from "foldkit/schema";
import type { ThingKind } from "../../../shared/api.ts";

/**
 * The one key of the app: C major pentatonic over three octaves, low to
 * high. Every sound uses these notes, so whatever plays at once, from this
 * tab or another, is consonant.
 */
export const SCALE = [
	"C3",
	"D3",
	"E3",
	"G3",
	"A3",
	"C4",
	"D4",
	"E4",
	"G4",
	"A4",
	"C5",
	"D5",
	"E5",
	"G5",
	"A5",
	"C6",
] as const;

/** Each thing's home note in the scale: rocks low, flowers high. */
const HOME: Record<ThingKind, number> = {
	rock: 0,
	house: 3,
	tree: 5,
	blob: 7,
	mushroom: 8,
	flower: 10,
};

/** Placements one by one walk this gentle pattern up from the thing's home note. */
const WALK = [0, 1, 2, 1, 3, 2, 4, 2] as const;

/** A paint stroke climbs chord tones and turns back down, so it never jumps or stutters. */
const STROKE = [0, 2, 4, 5, 7, 5, 4, 2] as const;

/**
 * A sound to play, as data, so `update` stays pure and the `PlayCues`
 * command plays it. `step` is a note of `SCALE`, `delay` is in seconds from
 * now and `velocity` is from 0 to 1.
 */
export const Cue = defineTaggedUnion({
	/** One plucked note: a thing lands. */
	Note: { step: Schema.Number, velocity: Schema.Number, delay: Schema.Number },
	/** A thing leaves: its note, softer, then one step down. */
	Lift: { step: Schema.Number },
	/** Choosing a tool previews its note, softly. */
	Pick: { step: Schema.Number },
	/** A seed pops off an island: three rising notes and a breath of air. */
	Seed: {},
	/** You land on your copy: a chord blooms and an arpeggio climbs. */
	Sprout: {},
	/** A new world is born: a low swell and a slow rising line. */
	Birth: {},
	/** Flying into a world: a soft rush of air. */
	Flight: {},
	/** Fog rolls in: a low, open chord and low air. */
	Fog: {},
	/** Something opens or is shared: two rising notes. */
	Clear: {},
	/** A world falls apart: the scale falls, then a low chord. */
	Collapse: {},
	/** A crater is swept away: three soft notes falling, and a brush of air. */
	Sweep: {},
	/** Something cannot be done: a short, soft low dyad. */
	Refuse: {},
});
export type Cue = typeof Cue.Type;

const walkOf = (count: number) => WALK[count % WALK.length] ?? 0;

/** A thing lands: its home note, moved along the walk by how many have landed. */
export const placeNote = (
	kind: ThingKind,
	count: number,
	options: { readonly delay?: number; readonly velocity?: number } = {},
): Cue =>
	Cue.Note({
		step: HOME[kind] + walkOf(count),
		velocity: options.velocity ?? 0.75,
		delay: options.delay ?? 0,
	});

/** The `index`th thing of one paint stroke. */
export const strokeNote = (kind: ThingKind, index: number, delay = 0): Cue =>
	Cue.Note({
		step: HOME[kind] + (STROKE[index % STROKE.length] ?? 0),
		velocity: 0.62,
		delay,
	});

export const liftOf = (kind: ThingKind): Cue => Cue.Lift({ step: HOME[kind] });

export const pickOf = (kind: ThingKind): Cue => Cue.Pick({ step: HOME[kind] });

/** The eraser's preview: the lowest note, very soft. */
export const ERASER_PICK: Cue = Cue.Pick({ step: 2 });
