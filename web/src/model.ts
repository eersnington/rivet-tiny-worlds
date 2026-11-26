import { Effect, Schema } from "effect";
import { Thing, ThingKind, WorldInfo } from "../../shared/api.ts";
import { AppRoute } from "./route.ts";

// IDENTITY

/** Who this browser is, and its world. Tabs share it, and it survives reloads. */
export const Identity = Schema.Struct({
	user: Schema.NullOr(Schema.String),
	pass: Schema.NullOr(Schema.String),
	worldId: Schema.NullOr(Schema.String),
});
export type Identity = typeof Identity.Type;

export const NO_IDENTITY: Identity = { user: null, pass: null, worldId: null };

// GALAXY

/**
 * A world in your own galaxy: one you own or one you visited. The list lives
 * only in this browser. There is no shared index of worlds.
 */
export const KnownWorld = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	hue: Schema.Number,
	isMine: Schema.Boolean,
	collapsedAt: Schema.NullOr(Schema.Number),
	seenAt: Schema.Number,
	/** The worlds it was copied from, oldest first. Galaxies saved before copies had none. */
	lineage: Schema.Array(Schema.String).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed([])),
	),
});
export type KnownWorld = typeof KnownWorld.Type;

export const Galaxy = Schema.Array(KnownWorld);
export type Galaxy = typeof Galaxy.Type;

/** What the galaxy shows on a planet: its things, or fog if it is private. */
export const Preview = Schema.Union([
	Schema.Array(Thing),
	Schema.Literal("private"),
]);
export type Preview = typeof Preview.Type;

/** A world's name and color, which a planet takes from the world itself. */
export const WorldLook = Schema.Struct({
	name: Schema.String,
	hue: Schema.Number,
});
export type WorldLook = typeof WorldLook.Type;

// VISIT

export const Tool = Schema.Union([ThingKind, Schema.Literal("eraser")]);
export type Tool = typeof Tool.Type;

export const TilePoint = Schema.Struct({ c: Schema.Number, r: Schema.Number });
export type TilePoint = typeof TilePoint.Type;

/** When a thing started to fall, on the scene clock. */
export const Drop = Schema.Struct({ id: Schema.Number, at: Schema.Number });
export type Drop = typeof Drop.Type;

/** A thing that was erased, kept for the moment it takes to poof away. */
export const Poof = Schema.Struct({ thing: Thing, at: Schema.Number });
export type Poof = typeof Poof.Type;

/** One of your own edits, kept so you can undo and redo it. */
export const Edit = Schema.Union([
	Schema.TaggedStruct("Placed", { thing: Thing }),
	Schema.TaggedStruct("Erased", { thing: Thing }),
]);
export type Edit = typeof Edit.Type;

/** Whether a command does an edit, undoes one or redoes one. */
export const Via = Schema.Literals(["do", "undo", "redo"]);
export type Via = typeof Via.Type;

/**
 * A press held down on the island and dragged: it places or erases on each
 * new tile it crosses. `notes` counts what it placed, for its arpeggio.
 */
export const Stroke = Schema.Struct({
	mode: Schema.Literals(["place", "erase"]),
	tool: Tool,
	visited: Schema.Array(Schema.String),
	notes: Schema.Number,
});
export type Stroke = typeof Stroke.Type;

/** A press on a taken tile. Held long enough, it erases the thing there. */
export const Press = Schema.Struct({
	id: Schema.Number,
	c: Schema.Number,
	r: Schema.Number,
});
export type Press = typeof Press.Type;

export const VisitStatus = Schema.Literals([
	"loading",
	"open",
	"private",
	"gone",
	"collapsing",
]);
export type VisitStatus = typeof VisitStatus.Type;

/** The world on screen. */
export const Visit = Schema.Struct({
	worldId: Schema.String,
	status: VisitStatus,
	maybeInfo: Schema.Option(WorldInfo),
	isLive: Schema.Boolean,
	maybeHover: Schema.Option(TilePoint),
	drops: Schema.Array(Drop),
	poofs: Schema.Array(Poof),
	/** When the island started to crumble, on the scene clock. */
	collapseAt: Schema.Number,
	isConfirmingDelete: Schema.Boolean,
	/** When the seed of a copy took off, on the scene clock, while the copy is made. */
	copyStartedAt: Schema.NullOr(Schema.Number),
	stroke: Schema.NullOr(Stroke),
	press: Schema.NullOr(Press),
	/** How many presses this visit has had, so a long press knows it is still the same one. */
	presses: Schema.Number,
	/** Your own edits here, newest last, to undo. */
	history: Schema.Array(Edit),
	/** Edits you undid, newest last, to redo. */
	future: Schema.Array(Edit),
	/** Tiles with a placement on its way, so a fast hand never places twice on one tile. */
	pending: Schema.Array(Schema.String),
});
export type Visit = typeof Visit.Type;

// MODEL

export const Viewport = Schema.Struct({
	width: Schema.Number,
	height: Schema.Number,
});
export type Viewport = typeof Viewport.Type;

export const Model = Schema.Struct({
	/** The page's route. The Router sends each later one as `ChangedRoute`. */
	route: AppRoute,
	identity: Identity,
	isCreating: Schema.Boolean,
	galaxy: Galaxy,
	previews: Schema.Record(Schema.String, Preview),
	maybeVisit: Schema.Option(Visit),
	tool: Tool,
	viewport: Viewport,
	/** The scene clock in ms. It runs while a world is on screen. */
	now: Schema.Number,
	isMuted: Schema.Boolean,
	/** The page had a press or a key, so the browser lets it play audio. */
	hasInteracted: Schema.Boolean,
	isSpeakerReady: Schema.Boolean,
	/** How loud the speaker is now, from 0 to 3 bars. */
	soundLevel: Schema.Number,
	maybeToast: Schema.Option(Schema.String),
	maybeError: Schema.Option(Schema.String),
	/** How many things have landed, so each lands on the next note of the walk. */
	melody: Schema.Number,
	isHelpOpen: Schema.Boolean,
	/** Craters you cleared, while they are swept away. */
	sweeping: Schema.Array(Schema.String),
});
export type Model = typeof Model.Type;

export const isMine = (model: Model, worldId: string) =>
	model.identity.worldId === worldId;

/**
 * The world whose land an island has. A copy keeps the shape of the first
 * world in its line, so its things stand where they stood.
 */
export const landOf = (worldId: string, lineage: ReadonlyArray<string>) =>
	lineage[0] ?? worldId;

export const isOwnerOf = (model: Model, info: WorldInfo) =>
	model.identity.user !== null && info.owner === model.identity.user;
