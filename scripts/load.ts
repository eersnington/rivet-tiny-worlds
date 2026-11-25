// A short load: several "tabs" each build in their own world while watching
// another tab's world live, the way browsers use the app.
import { Client } from "@rivetkit/effect";
import { Effect, Layer, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { World, type ThingKind } from "../shared/api.ts";
import { makeApiClient } from "../shared/client.ts";

const baseUrl = process.env.BASE_URL ?? "http://127.0.0.1:8132";
const engine = process.env.ENGINE_URL ?? "http://127.0.0.1:6432";
const TABS = Number(process.env.TABS ?? 8);
const THINGS = Number(process.env.THINGS ?? 40);
const KINDS: ReadonlyArray<ThingKind> = [
	"tree",
	"house",
	"blob",
	"flower",
	"mushroom",
	"rock",
];

const tab = (index: number, worldIds: Array<string>) =>
	Effect.gen(function* () {
		const anonymous = yield* makeApiClient({ baseUrl });
		const { pass } = yield* anonymous.session.signIn();
		const api = yield* makeApiClient({ baseUrl, pass });
		const world = yield* api.worlds.create();
		worldIds[index] = world.id;
		yield* Effect.sleep("1 second");
		// Watch the next tab's world live while building in our own.
		const neighbour = worldIds[(index + 1) % TABS] ?? world.id;
		const worlds = yield* World.client;
		const connection = yield* worlds.get(neighbour, { params: { pass } })
			.connect;
		let seen = 0;
		yield* connection.events.ThingPlaced.pipe(
			Stream.runForEach(() => Effect.sync(() => seen++)),
			Effect.forkScoped,
		);
		for (let n = 0; n < THINGS; n++) {
			const c = n % 8;
			const r = Math.floor(n / 8) % 8;
			const placed = yield* api.worlds
				.place({
					params: { worldId: world.id },
					payload: {
						kind: KINDS[n % KINDS.length] ?? "tree",
						x: (c + 0.5) / 8,
						y: (r + 0.5) / 8,
					},
				})
				.pipe(Effect.option);
			if (n % 5 === 4 && placed._tag === "Some") {
				yield* api.worlds.erase({
					params: { worldId: world.id, thingId: placed.value.id },
				});
			}
		}
		yield* Effect.sleep("1 second");
		return seen;
	}).pipe(Effect.scoped);

const program = Effect.gen(function* () {
	const worldIds: Array<string> = [];
	const started = Date.now();
	const seen = yield* Effect.all(
		Array.from({ length: TABS }, (_, index) => tab(index, worldIds)),
		{ concurrency: "unbounded" },
	);
	console.log(
		JSON.stringify({
			tabs: TABS,
			things: TABS * THINGS,
			seenLive: seen.reduce((a, b) => a + b, 0),
			ms: Date.now() - started,
		}),
	);
});

program
	.pipe(
		Effect.provide(
			Layer.mergeAll(FetchHttpClient.layer, Client.layer({ endpoint: engine })),
		),
		Effect.runPromise,
	)
	.then(
		() => process.exit(0),
		(error) => {
			console.error(error);
			process.exit(1);
		},
	);
