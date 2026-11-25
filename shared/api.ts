// The contracts. The server implements them, and the browser and the test call them.
import { Action, Actor, Event } from "@rivetkit/effect";
import { Context, Schema } from "effect";
import {
	HttpApi,
	HttpApiEndpoint,
	HttpApiGroup,
	HttpApiMiddleware,
	HttpApiSecurity,
} from "effect/http-api";

// MARK: Domain

export const ThingKind = Schema.Literals([
	"tree",
	"house",
	"rock",
	"blob",
	"flower",
	"mushroom",
]);
export type ThingKind = typeof ThingKind.Type;

/** A spot on the world's disc. 0 to 1 on each axis. */
const Coordinate = Schema.Number.check(
	Schema.isGreaterThanOrEqualTo(0),
	Schema.isLessThanOrEqualTo(1),
);

/** A thing placed in one world. `at` is Unix milliseconds. */
export const Thing = Schema.Struct({
	id: Schema.Number,
	kind: ThingKind,
	x: Coordinate,
	y: Coordinate,
	at: Schema.Number,
});
export type Thing = typeof Thing.Type;

export const WorldInfo = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	hue: Schema.Number,
	owner: Schema.String,
	isPrivate: Schema.Boolean,
	/** `PRAGMA user_version` of this world's own SQLite database. */
	schemaVersion: Schema.Number,
	createdAt: Schema.Number,
	things: Schema.Array(Thing),
	/** The worlds this one was copied from, oldest first. Empty for a world made new. */
	lineage: Schema.Array(Schema.String),
	/** The name the world it was copied from had at that moment. */
	parentName: Schema.NullOr(Schema.String),
});
export type WorldInfo = typeof WorldInfo.Type;

// MARK: Errors

export class NotSignedIn extends Schema.TaggedError<NotSignedIn>()(
	"NotSignedIn",
	{},
	{ httpApiStatus: 401 },
) {}

export class NotOwner extends Schema.TaggedError<NotOwner>()(
	"NotOwner",
	{},
	{ httpApiStatus: 403 },
) {}

export class WorldIsPrivate extends Schema.TaggedError<WorldIsPrivate>()(
	"WorldIsPrivate",
	{},
	{ httpApiStatus: 403 },
) {}

export class WorldNotFound extends Schema.TaggedError<WorldNotFound>()(
	"WorldNotFound",
	{ worldId: Schema.String },
	{ httpApiStatus: 404 },
) {}

/** One browser owns at most `MAX_WORLDS` worlds, copies included. */
export class GalaxyIsFull extends Schema.TaggedError<GalaxyIsFull>()(
	"GalaxyIsFull",
	{},
	{ httpApiStatus: 409 },
) {}

export class WorldIsFull extends Schema.TaggedError<WorldIsFull>()(
	"WorldIsFull",
	{},
	{ httpApiStatus: 409 },
) {}

// MARK: World actor. One per visitor, keyed by the world id.

export const GetWorld = Action.make("GetWorld", {
	success: WorldInfo,
	error: WorldIsPrivate,
});

export const PlaceThing = Action.make("PlaceThing", {
	payload: { kind: ThingKind, x: Coordinate, y: Coordinate },
	success: Thing,
	error: Schema.Union([NotOwner, WorldIsFull]),
});

export const SetPrivacy = Action.make("SetPrivacy", {
	payload: { isPrivate: Schema.Boolean },
	error: NotOwner,
});

/** Removes one thing. Erasing a thing that is already gone succeeds. */
export const EraseThing = Action.make("EraseThing", {
	payload: { id: Schema.Number },
	error: NotOwner,
});

/** Destroys the world's actor, and with it the world's database. */
export const Collapse = Action.make("Collapse", { error: NotOwner });

/**
 * The world's own schedule calls this when an empty world's time is up. It
 * destroys the world if it is still empty. Clients cannot call it.
 */
export const ExpireIfEmpty = Action.make("ExpireIfEmpty", { error: NotOwner });

export const ThingPlaced = Event.make("ThingPlaced", { payload: Thing.fields });

export const ThingErased = Event.make("ThingErased", {
	payload: { id: Schema.Number },
});

export const PrivacyChanged = Event.make("PrivacyChanged", {
	payload: { isPrivate: Schema.Boolean },
});

/** The world is about to be destroyed: its owner deleted it, or it expired empty. */
export const Collapsing = Event.make("Collapsing", {});

export const World = Actor.make("World", {
	actions: [
		GetWorld,
		PlaceThing,
		EraseThing,
		SetPrivacy,
		Collapse,
		ExpireIfEmpty,
	],
	events: [ThingPlaced, ThingErased, PrivacyChanged, Collapsing],
	input: Schema.Struct({
		name: Schema.String,
		hue: Schema.Number,
		owner: Schema.String,
	}),
	connection: {
		/** A pass that the server signed for one user. See `server/passes.ts`. */
		params: Schema.Struct({ pass: Schema.String }),
		error: NotSignedIn,
	},
});

// MARK: Owner actor. One per user, keyed by the user, holding their world slots.

/** How many worlds one user may own at once. It keeps the demo cheap to host. */
export const MAX_WORLDS = 8;

/** Takes a slot for a new world. Fails when every slot is taken. */
export const ClaimWorld = Action.make("ClaimWorld", {
	payload: { worldId: Schema.String },
	error: GalaxyIsFull,
});

/** Gives a world's slot back. Releasing a world that holds none succeeds. */
export const ReleaseWorld = Action.make("ReleaseWorld", {
	payload: { worldId: Schema.String },
});

/** The worlds that hold a slot. */
export const ListWorlds = Action.make("ListWorlds", {
	success: Schema.Array(Schema.String),
});

export const Owner = Actor.make("Owner", {
	actions: [ClaimWorld, ReleaseWorld, ListWorlds],
	connection: {
		/** The pass of the user this actor belongs to. No one else may connect. */
		params: Schema.Struct({ pass: Schema.String }),
		error: NotSignedIn,
	},
});

// MARK: HTTP API

/** The signed-in user. The `Authorization` middleware provides it. */
export class CurrentUser extends Context.Service<
	CurrentUser,
	{ readonly user: string; readonly pass: string }
>()("worlds/CurrentUser") {}

export class Authorization extends HttpApiMiddleware.Service<
	Authorization,
	{ provides: CurrentUser; requires: never }
>()("worlds/Authorization", {
	security: { bearer: HttpApiSecurity.bearer },
	error: NotSignedIn,
}) {}

export const Session = Schema.Struct({
	user: Schema.String,
	pass: Schema.String,
});

export class SessionApi extends HttpApiGroup.make("session")
	.add(
		/** Stands in for your auth provider: it makes a new user and signs a pass. */
		HttpApiEndpoint.post("signIn", "/session", { success: Session }),
	)
	.prefix("/api") {}

const worldParams = { worldId: Schema.String };

export class WorldsApi extends HttpApiGroup.make("worlds")
	.add(
		HttpApiEndpoint.post("create", "/worlds", {
			success: WorldInfo,
			error: GalaxyIsFull,
		}),
		HttpApiEndpoint.get("get", "/worlds/:worldId", {
			params: worldParams,
			success: WorldInfo,
			error: [WorldIsPrivate, WorldNotFound],
		}),
		/**
		 * Copies a world, with every thing on it and its own SQLite database,
		 * into a new public world that the caller owns. A visitor cannot copy
		 * a private world.
		 */
		HttpApiEndpoint.post("copy", "/worlds/:worldId/copies", {
			params: worldParams,
			success: WorldInfo,
			error: [WorldIsPrivate, WorldNotFound, GalaxyIsFull],
		}),
		HttpApiEndpoint.post("place", "/worlds/:worldId/things", {
			params: worldParams,
			payload: PlaceThing.payloadSchema,
			success: Thing,
			error: [NotOwner, WorldIsFull, WorldNotFound],
		}),
		HttpApiEndpoint.delete("erase", "/worlds/:worldId/things/:thingId", {
			params: { worldId: Schema.String, thingId: Schema.Number },
			error: [NotOwner, WorldNotFound],
		}),
		HttpApiEndpoint.put("setPrivacy", "/worlds/:worldId/privacy", {
			params: worldParams,
			payload: Schema.Struct({ isPrivate: Schema.Boolean }),
			error: [NotOwner, WorldNotFound],
		}),
		HttpApiEndpoint.delete("collapse", "/worlds/:worldId", {
			params: worldParams,
			error: [NotOwner, WorldNotFound],
		}),
	)
	.middleware(Authorization)
	.prefix("/api") {}

export class Api extends HttpApi.make("worlds")
	.add(SessionApi)
	.add(WorldsApi) {}
