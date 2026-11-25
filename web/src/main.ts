import { Clock, Effect, Option, Schema } from "effect";
import { ManagedResource, type Runtime } from "foldkit";
import type { Url } from "foldkit/url";
import type { Services } from "./client.ts";
import { SignIn } from "./command.ts";
import { forgetOldCraters, withOwnWorld } from "./galaxy.ts";
import { Message } from "./message.ts";
import { Galaxy, Identity, type Model, Viewport } from "./model.ts";
import { urlToAppRoute, worldIdOfRoute } from "./route.ts";
import {
	closeSpeaker,
	openSpeaker,
	Speaker,
	type SpeakerService,
} from "./sound/speaker.ts";
import { readGalaxy, readIdentity, readIsMuted } from "./storage.ts";
import { loadVisit, previewCommands } from "./update.ts";
import { newVisit } from "./visit.ts";

export { resources } from "./client.ts";
export { Message } from "./message.ts";
export { Model } from "./model.ts";
export { subscriptions } from "./subscription.ts";
export { update } from "./update.ts";
export { view } from "./view/view.ts";

// FLAGS

export const Flags = Schema.Struct({
	identity: Identity,
	galaxy: Galaxy,
	viewport: Viewport,
	isMuted: Schema.Boolean,
});
export type Flags = typeof Flags.Type;

/** What this browser saved, and the size of the window. */
export const flags = Effect.gen(function* () {
	const identity = yield* readIdentity;
	const galaxy = yield* readGalaxy;
	const now = yield* Clock.currentTimeMillis;
	return Flags.make({
		identity,
		galaxy: forgetOldCraters(withOwnWorld(galaxy, identity.worldId, now), now),
		viewport: { width: window.innerWidth, height: window.innerHeight },
		isMuted: yield* readIsMuted,
	});
});

// INIT

/** The first visit makes a visitor with an empty galaxy. The galaxy's empty slot makes worlds. */
export const init: Runtime.RoutingApplicationInit<
	Model,
	Message,
	Flags,
	Services,
	SpeakerService
> = ({ identity, galaxy, viewport, isMuted }, url: Url) => {
	const linkedWorldId = worldIdOfRoute(urlToAppRoute(url));
	const model: Model = {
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
				? [SignIn()]
				: [
						...previewCommands(model, galaxy),
						...(linkedWorldId === null ? [] : loadVisit(model, linkedWorldId)),
					],
	};
};

// MANAGED RESOURCES

export const managedResources = ManagedResource.make<Model, Message>()(
	(entry) => ({
		speaker: entry(Schema.Option(Schema.Null), {
			resource: Speaker,
			modelToMaybeRequirements: (model) =>
				model.hasInteracted ? Option.some(null) : Option.none(),
			acquire: () => openSpeaker,
			release: closeSpeaker,
			onAcquired: () => Message.AcquiredSpeaker(),
			onReleased: () => Message.ReleasedSpeaker(),
			onAcquireError: (error) =>
				Message.FailedAcquireSpeaker({ error: String(error) }),
		}),
	}),
);
