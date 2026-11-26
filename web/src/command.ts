import { Command, Component, Router } from "@effect/ui";
import { Clock, Effect, Layer, Option, Schema } from "effect";
import { KeyValueStore } from "effect/persistence";
import { Thing, ThingKind } from "../../shared/api.ts";
import { Api } from "./client.ts";
import {
	BIRTH_MS,
	CLIPBOARD_TIMEOUT,
	CRUMBLE_EXIT_PAUSE_MS,
	DELETE_CONFIRM_DELAY,
	LONG_PRESS_MS,
	SEED_FLIGHT_MS,
	SWEEP_MS,
	TOAST_DELAY,
} from "./constant.ts";
import { Message } from "./message.ts";
import { Galaxy, Identity, Via } from "./model.ts";
import { CRUMBLE_MS } from "./pixel/scene.ts";
import { AppRoute, worldPath } from "./route.ts";
import { Cue } from "./sound/cue.ts";
import { Speaker } from "./sound/speaker.ts";
import { writeGalaxy, writeIdentity, writeIsMuted } from "./storage.ts";

const failed = (error: { readonly message: string; readonly _tag: string }) =>
	Effect.succeed(Message.Failed({ error: error.message || error._tag }));

/** A result that is either a message or nothing to report. */
const MessageOrNoop = Schema.Union([Message, Component.Noop]);

// PAGE

/** Moves to a route. The new route comes back through the Router subscription. */
export const navigate = (route: AppRoute) =>
	Router.push(AppRoute, route).pipe(Command.asNoop);

export class SaveIdentity extends Command.Service<SaveIdentity>()(
	"SaveIdentity",
	{ args: { identity: Identity }, success: Component.Noop },
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const store = yield* KeyValueStore.KeyValueStore;
			return ({ identity }) =>
				writeIdentity(identity).pipe(
					Effect.provideService(KeyValueStore.KeyValueStore, store),
					Effect.as(Component.noop),
				);
		}),
	);
}

/** Saves your galaxy. Other tabs hear of it through their `storage` event. */
export class SaveGalaxy extends Command.Service<SaveGalaxy>()("SaveGalaxy", {
	args: { galaxy: Galaxy },
	success: Component.Noop,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const store = yield* KeyValueStore.KeyValueStore;
			return ({ galaxy }) =>
				writeGalaxy(galaxy).pipe(
					Effect.provideService(KeyValueStore.KeyValueStore, store),
					Effect.as(Component.noop),
				);
		}),
	);
}

export const ExpireToast = Command.make("ExpireToast", { args: {} }, () =>
	Effect.sleep(TOAST_DELAY).pipe(Effect.as(Message.ExpiredToast())),
);

// SOUND

/** Starts audio. The browser allows it only after the page had a press or a key. */
export class OpenSpeaker extends Command.Service<OpenSpeaker>()(
	"OpenSpeaker",
	{ args: {}, success: Message },
) {
	static readonly layer = this.toLayer(
		Speaker.useSync((speaker) => () =>
			speaker.open.pipe(
				Effect.match({
					onSuccess: () => Message.AcquiredSpeaker(),
					onFailure: (error) =>
						Message.FailedAcquireSpeaker({ error: String(error) }),
				}),
			),
		),
	);
}

/** Plays cues while the speaker is open, and does nothing while it is not. */
export class PlayCues extends Command.Service<PlayCues>()("PlayCues", {
	args: { cues: Schema.Array(Cue) },
	success: Component.Noop,
}) {
	static readonly layer = this.toLayer(
		Speaker.useSync((speaker) => ({ cues }) =>
			speaker.play(cues).pipe(Effect.as(Component.noop)),
		),
	);
}

/** Saves the mute switch and mutes the speaker, also the sounds it has scheduled. */
export class SetMuted extends Command.Service<SetMuted>()("SetMuted", {
	args: { isMuted: Schema.Boolean },
	success: Component.Noop,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const store = yield* KeyValueStore.KeyValueStore;
			const speaker = yield* Speaker;
			return ({ isMuted }) =>
				Effect.all([
					writeIsMuted(isMuted).pipe(
						Effect.provideService(KeyValueStore.KeyValueStore, store),
					),
					speaker.mute(isMuted),
				]).pipe(Effect.as(Component.noop));
		}),
	);
}

// IDENTITY

/** Makes a new visitor. The server stands in for an auth provider. */
export class SignIn extends Command.Service<SignIn>()("SignIn", {
	args: {},
	success: Message,
}) {
	static readonly layer = this.toLayer(
		Api.useSync((api) => () =>
			api.as().pipe(
				Effect.flatMap((client) => client.session.signIn()),
				Effect.map(({ user, pass }) => Message.SucceededSignIn({ user, pass })),
				Effect.catch(failed),
			),
		),
	);
}

// GALAXY

/** Makes a new world. It takes at least the birth's length, so the view follows the birth and not the network. */
export class CreateWorld extends Command.Service<CreateWorld>()(
	"CreateWorld",
	{ args: { pass: Schema.String }, success: Message },
) {
	static readonly layer = this.toLayer(
		Api.useSync((api) => ({ pass }) =>
			api.as(pass).pipe(
				Effect.flatMap((client) => client.worlds.create()),
				Effect.flatMap((info) =>
					Clock.currentTimeMillis.pipe(
						Effect.map((at) => Message.SucceededCreateWorld({ info, at })),
					),
				),
				Effect.catchTags({
					GalaxyIsFull: () => Effect.succeed(Message.RefusedFullGalaxy()),
					NotSignedIn: () => Effect.succeed(Message.ExpiredPass()),
				}),
				Effect.catch(failed),
				Effect.zipWith(Effect.sleep(BIRTH_MS), (message) => message, {
					concurrent: true,
				}),
			),
		),
	);
}

/** Reads a world for its planet. A planet that cannot load keeps what it showed. */
export class LoadPreview extends Command.Service<LoadPreview>()(
	"LoadPreview",
	{
		args: { worldId: Schema.String, pass: Schema.String },
		success: Message,
	},
) {
	static readonly layer = this.toLayer(
		Api.useSync((api) => ({ worldId, pass }) =>
			api.as(pass).pipe(
				Effect.flatMap((client) =>
					client.worlds.get({ params: { worldId } }),
				),
				Effect.map((info) =>
					Message.SucceededLoadPreview({
						worldId,
						preview: info.things,
						maybeLook: Option.some({ name: info.name, hue: info.hue }),
					}),
				),
				Effect.catchTags({
					WorldIsPrivate: () =>
						Effect.succeed(
							Message.SucceededLoadPreview({
								worldId,
								preview: "private",
								maybeLook: Option.none(),
							}),
						),
					WorldNotFound: () =>
						Clock.currentTimeMillis.pipe(
							Effect.map((at) => Message.MissedPreview({ worldId, at })),
						),
				}),
				Effect.catch(() => Effect.succeed(Message.FailedLoadPreview())),
			),
		),
	);
}

// WORLD

export class LoadWorld extends Command.Service<LoadWorld>()("LoadWorld", {
	args: { worldId: Schema.String, pass: Schema.String },
	success: Message,
}) {
	static readonly layer = this.toLayer(
		Api.useSync((api) => ({ worldId, pass }) =>
			api.as(pass).pipe(
				Effect.flatMap((client) =>
					client.worlds.get({ params: { worldId } }),
				),
				Effect.flatMap((info) =>
					Clock.currentTimeMillis.pipe(
						Effect.map((at) => Message.SucceededLoadWorld({ info, at })),
					),
				),
				Effect.catchTags({
					WorldIsPrivate: () =>
						Effect.succeed(Message.FoundWorldPrivate({ worldId })),
					WorldNotFound: () =>
						Effect.succeed(Message.FoundWorldGone({ worldId })),
					NotSignedIn: () => Effect.succeed(Message.ExpiredPass()),
				}),
				Effect.catch(failed),
			),
		),
	);
}

/**
 * Copies a world into a new one of your own. It takes at least the seed's
 * flight, so the view follows the seed and not the network. A world that
 * went private fogs over, and one that is gone crumbles.
 */
export class CopyWorld extends Command.Service<CopyWorld>()("CopyWorld", {
	args: { worldId: Schema.String, pass: Schema.String },
	success: Message,
}) {
	static readonly layer = this.toLayer(
		Api.useSync((api) => ({ worldId, pass }) =>
			api.as(pass).pipe(
				Effect.flatMap((client) =>
					client.worlds.copy({ params: { worldId } }),
				),
				Effect.flatMap((info) =>
					Clock.currentTimeMillis.pipe(
						Effect.map((at) => Message.SucceededCopyWorld({ info, at })),
					),
				),
				Effect.catchTags({
					WorldIsPrivate: () =>
						Effect.succeed(Message.FoundWorldPrivate({ worldId })),
					WorldNotFound: () =>
						Effect.succeed(Message.FoundWorldGone({ worldId })),
					GalaxyIsFull: () => Effect.succeed(Message.RefusedFullGalaxy()),
					NotSignedIn: () => Effect.succeed(Message.ExpiredPass()),
				}),
				Effect.catch(failed),
				Effect.zipWith(Effect.sleep(SEED_FLIGHT_MS), (message) => message, {
					concurrent: true,
				}),
			),
		),
	);
}

/**
 * Places a thing. It falls in through the live connection, as in every
 * other tab. The answer goes into your undo history.
 */
export class PlaceThing extends Command.Service<PlaceThing>()("PlaceThing", {
	args: {
		worldId: Schema.String,
		pass: Schema.String,
		kind: ThingKind,
		x: Schema.Number,
		y: Schema.Number,
		via: Via,
	},
	success: Message,
}) {
	static readonly layer = this.toLayer(
		Api.useSync((api) => ({ worldId, pass, kind, x, y, via }) =>
			api.as(pass).pipe(
				Effect.flatMap((client) =>
					client.worlds.place({
						params: { worldId },
						payload: { kind, x, y },
					}),
				),
				Effect.map((thing) => Message.SucceededPlace({ worldId, thing, via })),
				Effect.catchTag("WorldIsFull", () =>
					Effect.succeed(Message.Failed({ error: "full" })),
				),
				Effect.catch(failed),
			),
		),
	);
}

export class EraseThing extends Command.Service<EraseThing>()("EraseThing", {
	args: {
		worldId: Schema.String,
		pass: Schema.String,
		thing: Thing,
		via: Via,
	},
	success: Message,
}) {
	static readonly layer = this.toLayer(
		Api.useSync((api) => ({ worldId, pass, thing, via }) =>
			api.as(pass).pipe(
				Effect.flatMap((client) =>
					client.worlds.erase({ params: { worldId, thingId: thing.id } }),
				),
				Effect.as(Message.SucceededErase({ worldId, thing, via })),
				Effect.catch(failed),
			),
		),
	);
}

/** Waits while a cleared crater is swept away. */
export const SweepCrater = Command.make(
	"SweepCrater",
	{ args: { worldId: Schema.String } },
	({ worldId }) =>
		Effect.sleep(SWEEP_MS).pipe(Effect.as(Message.SweptCrater({ worldId }))),
);

/** Waits out a long press. `update` erases only if it is still the same press. */
export const HoldPress = Command.make(
	"HoldPress",
	{ args: { id: Schema.Number } },
	({ id }) =>
		Effect.sleep(LONG_PRESS_MS).pipe(Effect.as(Message.HeldPress({ id }))),
);

/** Changes who may see a world. Every tab hears the change through the live connection. */
export class SetPrivacy extends Command.Service<SetPrivacy>()("SetPrivacy", {
	args: {
		worldId: Schema.String,
		pass: Schema.String,
		isPrivate: Schema.Boolean,
	},
	success: MessageOrNoop,
}) {
	static readonly layer = this.toLayer(
		Api.useSync((api) => ({ worldId, pass, isPrivate }) =>
			api.as(pass).pipe(
				Effect.flatMap((client) =>
					client.worlds.setPrivacy({
						params: { worldId },
						payload: { isPrivate },
					}),
				),
				Effect.as(Component.noop),
				Effect.catch(failed),
			),
		),
	);
}

/** Deletes a world. Every tab that watches it hears it crumble. */
export class CollapseWorld extends Command.Service<CollapseWorld>()(
	"CollapseWorld",
	{
		args: { worldId: Schema.String, pass: Schema.String },
		success: MessageOrNoop,
	},
) {
	static readonly layer = this.toLayer(
		Api.useSync((api) => ({ worldId, pass }) =>
			api.as(pass).pipe(
				Effect.flatMap((client) =>
					client.worlds.collapse({ params: { worldId } }),
				),
				Effect.as(Component.noop),
				Effect.catch(failed),
			),
		),
	);
}

/** Waits for the crumble to finish before the view moves on. */
export const FinishCrumble = Command.make(
	"FinishCrumble",
	{ args: { worldId: Schema.String } },
	({ worldId }) =>
		Effect.sleep(CRUMBLE_MS + CRUMBLE_EXIT_PAUSE_MS).pipe(
			Effect.andThen(Clock.currentTimeMillis),
			Effect.map((at) => Message.FinishedCrumble({ worldId, at })),
		),
);

export const ExpireDeleteConfirm = Command.make(
	"ExpireDeleteConfirm",
	{ args: {} },
	() =>
		Effect.sleep(DELETE_CONFIRM_DELAY).pipe(
			Effect.as(Message.ExpiredDeleteConfirm()),
		),
);

/**
 * Copies a world's link. When the clipboard refuses or never answers, as in
 * a tab without focus, the toast shows the link instead, to copy by hand.
 */
export const CopyLink = Command.make(
	"CopyLink",
	{ args: { worldId: Schema.String } },
	({ worldId }) => {
		const link = `${location.origin}${worldPath(worldId)}`;
		return Effect.tryPromise(() => navigator.clipboard.writeText(link)).pipe(
			Effect.timeout(CLIPBOARD_TIMEOUT),
			Effect.as(Message.CopiedLink({ text: "copied" })),
			Effect.catch(() => Effect.succeed(Message.CopiedLink({ text: link }))),
		);
	},
);

/** The Layers of every Command above, with the services they share: the API and the one speaker. */
export const commandsLayer = Layer.mergeAll(
	SaveIdentity.layer,
	SaveGalaxy.layer,
	OpenSpeaker.layer,
	PlayCues.layer,
	SetMuted.layer,
	SignIn.layer,
	CreateWorld.layer,
	LoadPreview.layer,
	LoadWorld.layer,
	CopyWorld.layer,
	PlaceThing.layer,
	EraseThing.layer,
	SetPrivacy.layer,
	CollapseWorld.layer,
).pipe(Layer.provideMerge(Layer.mergeAll(Api.layer, Speaker.layer)));
