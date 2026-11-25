import { Clock, Effect, Option, Schema } from "effect";
import { Command } from "foldkit";
import { load, pushUrl } from "foldkit/navigation";
import { Thing, ThingKind } from "../../shared/api.ts";
import { apiAs } from "./client.ts";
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
import { worldRouter } from "./route.ts";
import { Cue } from "./sound/cue.ts";
import { muteSpeaker, playCues, Speaker } from "./sound/speaker.ts";
import { writeGalaxy, writeIdentity, writeIsMuted } from "./storage.ts";

const failed = (error: { readonly message: string; readonly _tag: string }) =>
	Effect.succeed(Message.Failed({ error: error.message || error._tag }));

// PAGE

export const Navigate = Command.define("Navigate", {
	args: { url: Schema.String },
	messages: [Message.CompletedNavigate],
	execute: ({ url }) =>
		pushUrl(url).pipe(Effect.as(Message.CompletedNavigate())),
});

export const LoadExternal = Command.define("LoadExternal", {
	args: { href: Schema.String },
	messages: [Message.CompletedNavigate],
	execute: ({ href }) =>
		load(href).pipe(Effect.as(Message.CompletedNavigate())),
});

export const SaveIdentity = Command.define("SaveIdentity", {
	args: { identity: Identity },
	messages: [Message.CompletedSaveIdentity],
	execute: ({ identity }) =>
		writeIdentity(identity).pipe(Effect.as(Message.CompletedSaveIdentity())),
});

/** Saves your galaxy. Other tabs hear of it through their `storage` event. */
export const SaveGalaxy = Command.define("SaveGalaxy", {
	args: { galaxy: Galaxy },
	messages: [Message.CompletedSaveGalaxy],
	execute: ({ galaxy }) =>
		writeGalaxy(galaxy).pipe(Effect.as(Message.CompletedSaveGalaxy())),
});

export const ExpireToast = Command.define("ExpireToast", {
	messages: [Message.ExpiredToast],
	execute: Effect.sleep(TOAST_DELAY).pipe(Effect.as(Message.ExpiredToast())),
});

// SOUND

/** Plays cues while the speaker is open, and does nothing while it is not. */
export const PlayCues = Command.define("PlayCues", {
	args: { cues: Schema.Array(Cue) },
	messages: [Message.CompletedPlayCues],
	execute: ({ cues }) =>
		Speaker.get.pipe(
			Effect.flatMap((speaker) => playCues(speaker, cues)),
			Effect.catchTag("ResourceNotAvailable", () => Effect.void),
			Effect.as(Message.CompletedPlayCues()),
		),
});

/** Saves the mute switch and mutes the speaker, also the sounds it has scheduled. */
export const SetMuted = Command.define("SetMuted", {
	args: { isMuted: Schema.Boolean },
	messages: [Message.CompletedSetMuted],
	execute: ({ isMuted }) =>
		Effect.all([writeIsMuted(isMuted), muteSpeaker(isMuted)]).pipe(
			Effect.as(Message.CompletedSetMuted()),
		),
});

// IDENTITY

/** Makes a new visitor. The server stands in for an auth provider. */
export const SignIn = Command.define("SignIn", {
	messages: [Message.SucceededSignIn, Message.Failed],
	execute: apiAs().pipe(
		Effect.flatMap((api) => api.session.signIn()),
		Effect.map(({ user, pass }) => Message.SucceededSignIn({ user, pass })),
		Effect.catch(failed),
	),
});

// GALAXY

/** Makes a new world. It takes at least the birth's length, so the view follows the birth and not the network. */
export const CreateWorld = Command.define("CreateWorld", {
	args: { pass: Schema.String },
	messages: [
		Message.SucceededCreateWorld,
		Message.RefusedFullGalaxy,
		Message.ExpiredPass,
		Message.Failed,
	],
	execute: ({ pass }) =>
		apiAs(pass).pipe(
			Effect.flatMap((api) => api.worlds.create()),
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
});

/** Reads a world for its planet. A planet that cannot load keeps what it showed. */
export const LoadPreview = Command.define("LoadPreview", {
	args: { worldId: Schema.String, pass: Schema.String },
	messages: [
		Message.SucceededLoadPreview,
		Message.MissedPreview,
		Message.FailedLoadPreview,
	],
	execute: ({ worldId, pass }) =>
		apiAs(pass).pipe(
			Effect.flatMap((api) => api.worlds.get({ params: { worldId } })),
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
});

// WORLD

export const LoadWorld = Command.define("LoadWorld", {
	args: { worldId: Schema.String, pass: Schema.String },
	messages: [
		Message.SucceededLoadWorld,
		Message.FoundWorldPrivate,
		Message.FoundWorldGone,
		Message.ExpiredPass,
		Message.Failed,
	],
	execute: ({ worldId, pass }) =>
		apiAs(pass).pipe(
			Effect.flatMap((api) => api.worlds.get({ params: { worldId } })),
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
});

/**
 * Copies a world into a new one of your own. It takes at least the seed's
 * flight, so the view follows the seed and not the network. A world that
 * went private fogs over, and one that is gone crumbles.
 */
export const CopyWorld = Command.define("CopyWorld", {
	args: { worldId: Schema.String, pass: Schema.String },
	messages: [
		Message.SucceededCopyWorld,
		Message.RefusedFullGalaxy,
		Message.FoundWorldPrivate,
		Message.FoundWorldGone,
		Message.ExpiredPass,
		Message.Failed,
	],
	execute: ({ worldId, pass }) =>
		apiAs(pass).pipe(
			Effect.flatMap((api) => api.worlds.copy({ params: { worldId } })),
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
});

/**
 * Places a thing. It falls in through the live connection, as in every
 * other tab. The answer goes into your undo history.
 */
export const PlaceThing = Command.define("PlaceThing", {
	args: {
		worldId: Schema.String,
		pass: Schema.String,
		kind: ThingKind,
		x: Schema.Number,
		y: Schema.Number,
		via: Via,
	},
	messages: [Message.SucceededPlace, Message.Failed],
	execute: ({ worldId, pass, kind, x, y, via }) =>
		apiAs(pass).pipe(
			Effect.flatMap((api) =>
				api.worlds.place({ params: { worldId }, payload: { kind, x, y } }),
			),
			Effect.map((thing) => Message.SucceededPlace({ worldId, thing, via })),
			Effect.catchTag("WorldIsFull", () =>
				Effect.succeed(Message.Failed({ error: "full" })),
			),
			Effect.catch(failed),
		),
});

export const EraseThing = Command.define("EraseThing", {
	args: {
		worldId: Schema.String,
		pass: Schema.String,
		thing: Thing,
		via: Via,
	},
	messages: [Message.SucceededErase, Message.Failed],
	execute: ({ worldId, pass, thing, via }) =>
		apiAs(pass).pipe(
			Effect.flatMap((api) =>
				api.worlds.erase({ params: { worldId, thingId: thing.id } }),
			),
			Effect.as(Message.SucceededErase({ worldId, thing, via })),
			Effect.catch(failed),
		),
});

/** Waits while a cleared crater is swept away. */
export const SweepCrater = Command.define("SweepCrater", {
	args: { worldId: Schema.String },
	messages: [Message.SweptCrater],
	execute: ({ worldId }) =>
		Effect.sleep(SWEEP_MS).pipe(Effect.as(Message.SweptCrater({ worldId }))),
});

/** Waits out a long press. `update` erases only if it is still the same press. */
export const HoldPress = Command.define("HoldPress", {
	args: { id: Schema.Number },
	messages: [Message.HeldPress],
	execute: ({ id }) =>
		Effect.sleep(LONG_PRESS_MS).pipe(Effect.as(Message.HeldPress({ id }))),
});

export const SetPrivacy = Command.define("SetPrivacy", {
	args: {
		worldId: Schema.String,
		pass: Schema.String,
		isPrivate: Schema.Boolean,
	},
	messages: [Message.CompletedWorldChange, Message.Failed],
	execute: ({ worldId, pass, isPrivate }) =>
		apiAs(pass).pipe(
			Effect.flatMap((api) =>
				api.worlds.setPrivacy({ params: { worldId }, payload: { isPrivate } }),
			),
			Effect.as(Message.CompletedWorldChange()),
			Effect.catch(failed),
		),
});

export const CollapseWorld = Command.define("CollapseWorld", {
	args: { worldId: Schema.String, pass: Schema.String },
	messages: [Message.CompletedWorldChange, Message.Failed],
	execute: ({ worldId, pass }) =>
		apiAs(pass).pipe(
			Effect.flatMap((api) => api.worlds.collapse({ params: { worldId } })),
			Effect.as(Message.CompletedWorldChange()),
			Effect.catch(failed),
		),
});

/** Waits for the crumble to finish before the view moves on. */
export const FinishCrumble = Command.define("FinishCrumble", {
	args: { worldId: Schema.String },
	messages: [Message.FinishedCrumble],
	execute: ({ worldId }) =>
		Effect.sleep(CRUMBLE_MS + CRUMBLE_EXIT_PAUSE_MS).pipe(
			Effect.andThen(Clock.currentTimeMillis),
			Effect.map((at) => Message.FinishedCrumble({ worldId, at })),
		),
});

export const ExpireDeleteConfirm = Command.define("ExpireDeleteConfirm", {
	messages: [Message.ExpiredDeleteConfirm],
	execute: Effect.sleep(DELETE_CONFIRM_DELAY).pipe(
		Effect.as(Message.ExpiredDeleteConfirm()),
	),
});

/**
 * Copies a world's link. When the clipboard refuses or never answers, as in
 * a tab without focus, the toast shows the link instead, to copy by hand.
 */
export const CopyLink = Command.define("CopyLink", {
	args: { worldId: Schema.String },
	messages: [Message.CopiedLink],
	execute: ({ worldId }) => {
		const link = `${location.origin}${worldRouter({ worldId })}`;
		return Effect.tryPromise(() => navigator.clipboard.writeText(link)).pipe(
			Effect.timeout(CLIPBOARD_TIMEOUT),
			Effect.as(Message.CopiedLink({ text: "copied" })),
			Effect.catch(() => Effect.succeed(Message.CopiedLink({ text: link }))),
		);
	},
});
