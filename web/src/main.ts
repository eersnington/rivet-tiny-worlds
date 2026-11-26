import { Component, Head, Router } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Clock, Effect, Option, Schema } from "effect";
import { commandsLayer, SignIn } from "./command.ts";
import { forgetOldCraters, withOwnWorld } from "./galaxy.ts";
import { Message } from "./message.ts";
import { Galaxy, Identity, Model, Viewport } from "./model.ts";
import { AppRoute, worldIdOfRoute } from "./route.ts";
import { readGalaxy, readIdentity, readIsMuted } from "./storage.ts";
import { subscriptions } from "./subscription.ts";
import { loadVisit, previewCommands, type UpdateReturn, update } from "./update.ts";
import { view } from "./view/view.ts";
import { newVisit } from "./visit.ts";

// PROPS

/** What this browser saved, the size of the window and the route it opened on. */
const AppProps = Schema.Struct({
	route: AppRoute,
	identity: Identity,
	galaxy: Galaxy,
	viewport: Viewport,
	isMuted: Schema.Boolean,
});
type AppProps = typeof AppProps.Type;

export const appProps = Effect.gen(function* () {
	const identity = yield* readIdentity;
	const galaxy = yield* readGalaxy;
	const now = yield* Clock.currentTimeMillis;
	return {
		route: yield* Router.currentRoute(AppRoute),
		identity,
		galaxy: forgetOldCraters(withOwnWorld(galaxy, identity.worldId, now), now),
		viewport: { width: window.innerWidth, height: window.innerHeight },
		isMuted: yield* readIsMuted,
	};
});

// INIT

/** The first visit makes a visitor with an empty galaxy. The galaxy's empty slot makes worlds. */
const init = ({
	route,
	identity,
	galaxy,
	viewport,
	isMuted,
}: AppProps): UpdateReturn => {
	const linkedWorldId = worldIdOfRoute(route);
	const model: Model = {
		route,
		identity,
		isCreating: false,
		galaxy,
		previews: {},
		maybeVisit:
			linkedWorldId === null
				? Option.none()
				: Option.some(newVisit(linkedWorldId)),
		tool: "tree",
		viewport,
		now: 0,
		isMuted,
		hasInteracted: false,
		isSpeakerReady: false,
		soundLevel: 0,
		maybeToast: Option.none(),
		maybeError: Option.none(),
		melody: 0,
		isHelpOpen: false,
		sweeping: [],
	};
	return {
		model,
		commands:
			identity.pass === null
				? [SignIn.make()]
				: [
						...previewCommands(model, galaxy),
						...(linkedWorldId === null ? [] : loadVisit(model, linkedWorldId)),
					],
	};
};

// APP

/**
 * The whole app, as one component: the galaxy and the world on screen share
 * one Model, and `update.ts` decides both. It provides its own Commands and
 * the speaker, so they live as long as it does.
 */
export const App = Html.component({
	name: "App",
	props: AppProps,
	model: Model,
	message: Message,
	// A reload starts fresh from storage, never from a Model saved in history.
	restore: false,
})
	.make({
		init: ($) => {
			const { model, commands = [] } = init($.props);
			return $.set(model).run(...commands);
		},
		update: ($, message) => {
			const { model, commands = [] } = update($.model, message);
			return $.set(model).run(...commands);
		},
		subscriptions,
		head: () => [Head.title("tiny worlds")],
		view,
	})
	.pipe(Component.provide(commandsLayer));
