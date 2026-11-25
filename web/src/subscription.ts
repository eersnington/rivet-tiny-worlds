import type { Client, RivetError } from "@rivetkit/effect";
import { Clock, type Duration, Effect, Option, Schema, Stream } from "effect";
import { Dom, Subscription } from "foldkit";
import type { Services } from "./client.ts";
import { connectWorld } from "./client.ts";
import {
	GALAXY_STORAGE_KEY,
	IDENTITY_STORAGE_KEY,
	RECONNECT_DELAY,
	REFUSED_RETRY_DELAY,
} from "./constant.ts";
import { Message, type Shortcut } from "./message.ts";
import { isOwnerOf, type Model } from "./model.ts";
import { ART_H, ART_W } from "./pixel/island.ts";
import { levelOf, Speaker, type SpeakerService } from "./sound/speaker.ts";
import { decodeGalaxyJson, decodeIdentityJson } from "./storage.ts";

const pause = (delay: Duration.Input) =>
	Stream.fromEffect(Effect.sleep(delay)).pipe(Stream.drain);

/** One live connection to a world, until it ends, and then the pause before the next. */
const worldConnection = (
	worldId: string,
	pass: string,
): Stream.Stream<Message, never, Client.Client> =>
	Stream.unwrap(
		Effect.gen(function* () {
			const connection = yield* connectWorld(worldId, pass);
			return Stream.concat(
				Stream.succeed(Message.OpenedWorld({ worldId })),
				Stream.mergeAll<Message, RivetError.RivetError, never>(
					[
						connection.events.ThingPlaced.pipe(
							Stream.map((thing) => Message.ArrivedThing({ worldId, thing })),
						),
						connection.events.ThingErased.pipe(
							Stream.map(({ id }) => Message.ErasedThing({ worldId, id })),
						),
						connection.events.PrivacyChanged.pipe(
							Stream.map(({ isPrivate }) =>
								Message.ChangedPrivacy({ worldId, isPrivate }),
							),
						),
						connection.events.Collapsing.pipe(
							Stream.mapEffect(() =>
								Clock.currentTimeMillis.pipe(
									Effect.map((at) => Message.HeardCollapse({ worldId, at })),
								),
							),
						),
					],
					{ concurrency: "unbounded" },
				),
			);
		}),
	).pipe(
		Stream.concat(pause(RECONNECT_DELAY)),
		// A private world's `canSubscribe` refuses a visitor with `auth.forbidden`.
		Stream.catch(
			(error): Stream.Stream<Message> =>
				error._tag === "RivetError" && error.reason._tag === "Forbidden"
					? Stream.concat(
							Stream.succeed(Message.RefusedVisit({ worldId })),
							pause(REFUSED_RETRY_DELAY),
						)
					: Stream.concat(
							Stream.succeed(Message.LostWorld({ worldId })),
							pause(RECONNECT_DELAY),
						),
		),
	);

/** A world's live changes. A lost connection comes back after a pause, a refused one much later. */
const worldEvents = (worldId: string, pass: string) =>
	Stream.forever(worldConnection(worldId, pass));

/** Another tab of this browser saved a new identity or galaxy. */
const storageChanges = Dom.streamFromEventFilterMap({
	target: window,
	type: "storage",
	filterMapEvent: (event): Option.Option<Message> => {
		if (event.key === IDENTITY_STORAGE_KEY) {
			return Option.map(decodeIdentityJson(event.newValue), (identity) =>
				Message.ChangedIdentityInOtherTab({ identity }),
			);
		}
		if (event.key === GALAXY_STORAGE_KEY) {
			return Option.map(decodeGalaxyJson(event.newValue), (galaxy) =>
				Message.ChangedGalaxyInOtherTab({ galaxy }),
			);
		}
		return Option.none();
	},
});

const resizes = Dom.streamFromEvent({
	target: window,
	type: "resize",
	mapEvent: () =>
		Message.Resized({
			viewport: { width: window.innerWidth, height: window.innerHeight },
		}),
});

// MARK: Keys

/** Where keys do things: the galaxy, a world, or nowhere while signing in. */
const Screen = Schema.Literals(["galaxy", "world", "none"]);
type Screen = typeof Screen.Type;

const isTypingIn = (target: EventTarget | null) =>
	target instanceof HTMLElement &&
	(target.isContentEditable ||
		["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

const WORLD_KEYS: Record<string, Shortcut> = {
	q: "tool-prev",
	"[": "tool-prev",
	e: "tool-next",
	"]": "tool-next",
	arrowup: "up",
	w: "up",
	arrowdown: "down",
	s: "down",
	arrowleft: "left",
	a: "left",
	arrowright: "right",
	d: "right",
	" ": "place",
	enter: "place",
	backspace: "erase",
	delete: "erase",
	x: "erase",
	g: "back",
	p: "privacy",
	c: "copy",
};

/** Only the cursor keys repeat while held. */
const REPEATING: ReadonlyArray<Shortcut> = ["up", "down", "left", "right"];

/**
 * The message for a key, where you are. Keys say what was pressed, not what
 * it means, so `update` decides that from the model.
 */
const keyMessage =
	(screen: Screen) =>
	(event: KeyboardEvent): Option.Option<Message> => {
		if (screen === "none" || event.isComposing || event.altKey)
			return Option.none();
		if (isTypingIn(event.target)) return Option.none();
		const key = event.key.toLowerCase();
		const isMod = event.metaKey || event.ctrlKey;
		const shortcut = (name: Shortcut) =>
			event.repeat && !REPEATING.includes(name)
				? Option.none()
				: Option.some(Message.PressedShortcut({ shortcut: name }));

		if (key === "escape") return shortcut("escape");
		if (event.key === "?") return shortcut("help");
		if (screen === "galaxy")
			return !isMod && key === "n" ? shortcut("new-world") : Option.none();

		if (key === "z") return shortcut(event.shiftKey ? "redo" : "undo");
		if (isMod && key === "y") return shortcut("redo");
		if (isMod || event.shiftKey) return Option.none();
		if (/^[1-9]$/.test(key)) {
			return event.repeat
				? Option.none()
				: Option.some(Message.PressedToolKey({ index: Number(key) }));
		}
		const name = WORLD_KEYS[key];
		return name === undefined ? Option.none() : shortcut(name);
	};

const keys = (screen: Screen) =>
	Dom.streamFromEventFilterMapPreventDefault({
		target: window,
		type: "keydown",
		filterMapEvent: keyMessage(screen),
	});

// MARK: Pointer

/** Where a pointer event is on the island, in art pixels, if it is over the island. */
const islandPoint = (event: MouseEvent) => {
	const target = event.target;
	const canvas =
		target instanceof Element ? target.closest(".world-canvas") : null;
	if (!(canvas instanceof HTMLElement)) return null;
	const rect = canvas.getBoundingClientRect();
	return {
		x: Math.floor(((event.clientX - rect.left) / rect.width) * ART_W),
		y: Math.floor(((event.clientY - rect.top) / rect.height) * ART_H),
	};
};

/**
 * Presses, drags and releases on the island you build. A right press or a
 * press with Shift erases, and the island shows no context menu.
 */
const pointer = Stream.mergeAll<Message, never, never>(
	[
		Dom.streamFromEventFilterMapPreventDefault({
			target: document,
			type: "pointerdown",
			filterMapEvent: (event) => {
				const point = islandPoint(event);
				return point === null
					? Option.none()
					: Option.some(
							Message.PressedIsland({
								...point,
								button: event.button,
								isShift: event.shiftKey,
							}),
						);
			},
		}),
		Dom.streamFromEventFilterMap({
			target: document,
			type: "pointermove",
			filterMapEvent: (event) =>
				Option.map(Option.fromNullishOr(islandPoint(event)), (point) =>
					Message.PointedAtIsland(point),
				),
		}),
		Dom.streamFromEvent({
			target: window,
			type: "pointerup",
			mapEvent: () => Message.ReleasedPointer(),
		}),
		Dom.streamFromEvent({
			target: window,
			type: "pointercancel",
			mapEvent: () => Message.ReleasedPointer(),
		}),
		Dom.streamFromEventFilterMapPreventDefault({
			target: document,
			type: "contextmenu",
			filterMapEvent: (event) =>
				islandPoint(event) === null
					? Option.none()
					: Option.some(Message.BlockedMenu()),
		}),
	],
	{ concurrency: "unbounded" },
);

/** The first press or key on the page. After it, the browser allows audio. */
const firstInteraction = Stream.merge(
	Dom.streamFromEvent({
		target: window,
		type: "pointerdown",
		mapEvent: () => null,
	}),
	Dom.streamFromEvent({
		target: window,
		type: "keydown",
		mapEvent: () => null,
	}),
).pipe(Stream.take(1), Stream.as(Message.InteractedWithPage()));

const nextFrame = Effect.callback<number>((resume) => {
	const id = requestAnimationFrame((time) => resume(Effect.succeed(time)));
	return Effect.sync(() => cancelAnimationFrame(id));
});

/** The speaker's level once a frame. A message goes out only when the bars change. */
const soundLevels = Stream.fromEffectRepeat(
	nextFrame.pipe(
		Effect.andThen(Speaker.get),
		Effect.map(levelOf),
		Effect.catchTag("ResourceNotAvailable", () => Effect.succeed(0)),
	),
).pipe(
	Stream.changes,
	Stream.map((level) => Message.MeasuredSoundLevel({ level })),
);

export const subscriptions = Subscription.make<
	Model,
	Message,
	Services | SpeakerService
>()((entry) => ({
	storage: Subscription.persistentEntry(storageChanges),
	resize: Subscription.persistentEntry(resizes),
	frames: Subscription.animationFrameEntry<Model, Message>({
		isActive: (model) => Option.isSome(model.maybeVisit),
		toMessage: (deltaTime) => Message.Ticked({ deltaTime }),
	}),
	firstInteraction: entry(
		{ hasInteracted: Schema.Boolean },
		{
			modelToDependencies: (model) => ({ hasInteracted: model.hasInteracted }),
			dependenciesToStream: ({ hasInteracted }) =>
				hasInteracted ? Stream.empty : firstInteraction,
		},
	),
	soundLevel: entry(
		{ isMetering: Schema.Boolean },
		{
			modelToDependencies: (model) => ({
				isMetering: model.isSpeakerReady && !model.isMuted,
			}),
			dependenciesToStream: ({ isMetering }) =>
				isMetering ? soundLevels : Stream.empty,
		},
	),
	keys: entry(
		{ screen: Screen },
		{
			modelToDependencies: (model) => ({
				screen:
					model.identity.pass === null
						? "none"
						: Option.isSome(model.maybeVisit)
							? "world"
							: "galaxy",
			}),
			dependenciesToStream: ({ screen }) => keys(screen),
		},
	),
	// Pointer input only matters on a world you may build in.
	pointer: entry(
		{ isBuilding: Schema.Boolean },
		{
			modelToDependencies: (model) => {
				const visit = Option.getOrNull(model.maybeVisit);
				const info = Option.getOrNull(
					Option.flatMap(model.maybeVisit, (current) => current.maybeInfo),
				);
				return {
					isBuilding:
						visit !== null &&
						info !== null &&
						visit.status === "open" &&
						isOwnerOf(model, info),
				};
			},
			dependenciesToStream: ({ isBuilding }) =>
				isBuilding ? pointer : Stream.empty,
		},
	),
	// The world on screen. In the galaxy, your own world, so its planet stays live.
	world: entry(
		{ worldId: Schema.String, pass: Schema.String },
		{
			modelToDependencies: (model) => {
				const pass = model.identity.pass;
				const visit = Option.getOrNull(model.maybeVisit);
				if (pass === null) return { worldId: "", pass: "" };
				if (visit === null)
					return { worldId: model.identity.worldId ?? "", pass };
				if (visit.status === "gone" || visit.status === "collapsing") {
					return { worldId: "", pass: "" };
				}
				return { worldId: visit.worldId, pass };
			},
			dependenciesToStream: ({ worldId, pass }) =>
				worldId === "" ? Stream.empty : worldEvents(worldId, pass),
		},
	),
}));
