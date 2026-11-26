import { Router, Subscription } from "@effect/ui";
import { type Html, HtmlSubscription } from "@effect/ui/html";
import type { Client, RivetError } from "@rivetkit/effect";
import { Clock, type Duration, Effect, Option, Stream } from "effect";
import { connectWorld } from "./client.ts";
import {
	GALAXY_STORAGE_KEY,
	IDENTITY_STORAGE_KEY,
	RECONNECT_DELAY,
	REFUSED_RETRY_DELAY,
} from "./constant.ts";
import { Message, type Shortcut } from "./message.ts";
import type { Model } from "./model.ts";
import { AppRoute } from "./route.ts";
import { Speaker } from "./sound/speaker.ts";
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

/** The values of a stream of options, without the empty ones. */
const somes = <A>(stream: Stream.Stream<Option.Option<A>>) =>
	stream.pipe(
		Stream.filter(Option.isSome),
		Stream.map((some) => some.value),
	);

/**
 * Another tab of this browser saved a new identity or galaxy. Effect UI
 * listens only for document and window events that elements also have, so
 * `storage` and `resize` are plain event streams.
 */
const storageChanges = somes(
	Stream.fromEventListener<StorageEvent>(window, "storage").pipe(
		Stream.map((event): Option.Option<Message> => {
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
		}),
	),
);

const resizes = Stream.fromEventListener(window, "resize").pipe(
	Stream.map(() =>
		Message.Resized({
			viewport: { width: window.innerWidth, height: window.innerHeight },
		}),
	),
);

// MARK: Keys

/** Where keys do things: the galaxy or a world. Nowhere while signing in. */
type Screen = "galaxy" | "world";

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
 * it means, so `update` decides that from the model. A key that means
 * nothing gets no message and keeps its default.
 */
const keyMessage =
	(screen: Screen) =>
	(event: Html.KeyPayload): Message | undefined => {
		if (event.composing || event.alt || event.editable) return undefined;
		const key = event.key.toLowerCase();
		const isMod = event.meta || event.ctrl;
		const shortcut = (name: Shortcut) =>
			event.repeat && !REPEATING.includes(name)
				? undefined
				: Message.PressedShortcut({ shortcut: name });

		if (key === "escape") return shortcut("escape");
		if (event.key === "?") return shortcut("help");
		if (screen === "galaxy")
			return !isMod && key === "n" ? shortcut("new-world") : undefined;

		if (key === "z") return shortcut(event.shift ? "redo" : "undo");
		if (isMod && key === "y") return shortcut("redo");
		if (isMod || event.shift) return undefined;
		if (/^[1-9]$/.test(key)) {
			return event.repeat
				? undefined
				: Message.PressedToolKey({ index: Number(key) });
		}
		const name = WORLD_KEYS[key];
		return name === undefined ? undefined : shortcut(name);
	};

/** The first press or key on the page. After it, the browser allows audio. */
const firstInteraction = Stream.merge(
	Stream.fromEventListener(window, "pointerdown"),
	Stream.fromEventListener(window, "keydown"),
).pipe(Stream.take(1), Stream.as(Message.InteractedWithPage()));

const nextFrame = Effect.callback<number>((resume) => {
	const id = requestAnimationFrame((time) => resume(Effect.succeed(time)));
	return Effect.sync(() => cancelAnimationFrame(id));
});

/** The speaker's level once a frame. A message goes out only when the bars change. */
const soundLevels = Stream.unwrap(
	Speaker.useSync((speaker) =>
		Stream.fromEffectRepeat(nextFrame.pipe(Effect.andThen(speaker.level))),
	),
).pipe(
	Stream.changes,
	Stream.map((level) => Message.MeasuredSoundLevel({ level })),
);

/**
 * The world whose live changes to hear: the world on screen, or in the
 * galaxy your own world, so its planet stays live. None while signing in or
 * while a world is gone.
 */
const watchedWorld = (model: Model) => {
	const pass = model.identity.pass;
	const visit = Option.getOrNull(model.maybeVisit);
	if (pass === null) return null;
	if (visit === null)
		return model.identity.worldId === null
			? null
			: { worldId: model.identity.worldId, pass };
	if (visit.status === "gone" || visit.status === "collapsing") return null;
	return { worldId: visit.worldId, pass };
};

export const subscriptions = ({ model }: { readonly model: Model }) => {
	const screen: Screen | null =
		model.identity.pass === null
			? null
			: Option.isSome(model.maybeVisit)
				? "world"
				: "galaxy";
	const watched = watchedWorld(model);
	return [
		Router.subscription(AppRoute, model.route, (route) =>
			Message.ChangedRoute({ route }),
		),
		Subscription.make("storage", storageChanges),
		Subscription.make("resize", resizes),
		Option.isSome(model.maybeVisit) &&
			HtmlSubscription.onAnimationFrame((deltaTime) =>
				Message.Ticked({ deltaTime }),
			),
		!model.hasInteracted &&
			Subscription.make("firstInteraction", firstInteraction),
		model.isSpeakerReady &&
			!model.isMuted &&
			Subscription.make("soundLevel", soundLevels),
		screen !== null &&
			HtmlSubscription.onDocument("keydown", keyMessage(screen), {
				preventDefault: true,
			}),
		watched !== null &&
			Subscription.make("world", [watched.worldId, watched.pass], () =>
				worldEvents(watched.worldId, watched.pass),
			),
	];
};
