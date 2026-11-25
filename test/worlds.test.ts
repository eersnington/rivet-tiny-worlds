import { expect, layer } from "@effect/vitest";
import { Client } from "@rivetkit/effect";
import { Effect, Fiber, Layer, Option, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { appLayer } from "../server/app.ts";
import { MAX_WORLDS, type ThingKind, World } from "../shared/api.ts";
import { makeApiClient } from "../shared/client.ts";

// Ports come from `vitest.config.ts`.
const baseUrl = `http://127.0.0.1:${process.env.PORT}`;
const engine = `http://127.0.0.1:${process.env.RIVET_RUN_ENGINE_PORT}`;

/** The real app, plus the clients a browser has: the HTTP API and the actor client. */
const TestLayer = Layer.mergeAll(
	appLayer,
	FetchHttpClient.layer,
	Client.layer({ endpoint: engine }),
);

/** A new visitor: signs in through the HTTP API and acts as that user. */
const newVisitor = Effect.gen(function* () {
	const anonymous = yield* makeApiClient({ baseUrl });
	const { user, pass } = yield* anonymous.session.signIn();
	return { user, pass, api: yield* makeApiClient({ baseUrl, pass }) };
});
type Visitor = Effect.Success<typeof newVisitor>;

const place = (
	who: Visitor,
	worldId: string,
	x: number,
	kind: ThingKind = "tree",
) =>
	who.api.worlds.place({ params: { worldId }, payload: { kind, x, y: 0.5 } });

/**
 * The x of each thing a browser tab sees appear live in a world, until the
 * stream ends. A refused or closed connection ends it.
 */
const watch = (worldId: string, pass: string, until: (x: number) => boolean) =>
	Effect.gen(function* () {
		const worlds = yield* World.client;
		const connection = yield* worlds.get(worldId, { params: { pass } }).connect;
		return yield* connection.events.ThingPlaced.pipe(
			Stream.map((thing) => thing.x),
			Stream.takeUntil(until),
			Stream.runCollect,
			Effect.map((xs) => [...xs]),
			Effect.forkScoped({ startImmediately: true }),
		);
	});

layer(TestLayer, { timeout: 120_000, excludeTestServices: true })(
	"a database per world",
	(it) => {
		it.effect(
			"one user owns at most MAX_WORLDS worlds, even when asking for more at once, copies count, other users are not affected, and deleting a world frees its slot",
			() =>
				Effect.gen(function* () {
					const [dora, eve] = yield* Effect.all([newVisitor, newVisitor]);
					// Each new world gets a thing at once, so none expires while empty.
					const createAndBuild = (who: Visitor) =>
						Effect.gen(function* () {
							const world = yield* who.api.worlds.create();
							yield* place(who, world.id, 0.5);
							return world;
						});

					// Dora asks for more worlds than the cap, all at once.
					const tries = yield* Effect.all(
						Array.from({ length: MAX_WORLDS + 3 }, () =>
							createAndBuild(dora).pipe(Effect.result),
						),
						{ concurrency: "unbounded" },
					);
					const made = tries.flatMap((attempt) =>
						attempt._tag === "Success" ? [attempt.success] : [],
					);
					const refusals = tries.flatMap((attempt) =>
						attempt._tag === "Failure" ? [attempt.failure._tag] : [],
					);
					expect(made).toHaveLength(MAX_WORLDS);
					expect(refusals).toEqual([
						"GalaxyIsFull",
						"GalaxyIsFull",
						"GalaxyIsFull",
					]);

					// A full galaxy cannot take a copy either. Eve's galaxy is her own.
					const eveWorld = yield* createAndBuild(eve);
					const doraCopies = yield* dora.api.worlds
						.copy({ params: { worldId: eveWorld.id } })
						.pipe(Effect.flip);
					expect(doraCopies._tag).toBe("GalaxyIsFull");
					const eveCopy = yield* eve.api.worlds.copy({
						params: { worldId: made[0]?.id ?? "" },
					});
					expect(eveCopy.owner).toBe(eve.user);

					// Deleting one of Dora's worlds frees exactly one slot.
					yield* dora.api.worlds.collapse({
						params: { worldId: made[0]?.id ?? "" },
					});
					yield* createAndBuild(dora);
					const overAgain = yield* dora.api.worlds.create().pipe(Effect.flip);
					expect(overAgain._tag).toBe("GalaxyIsFull");
				}).pipe(Effect.scoped),
		);

		it.effect(
			"anyone who can see a world can copy it into their own, a private world refuses visitors, and a copy and its source change apart, also after the source is deleted",
			() =>
				Effect.gen(function* () {
					const [ann, bob, cara] = yield* Effect.all([
						newVisitor,
						newVisitor,
						newVisitor,
					]);
					const xsOf = (things: ReadonlyArray<{ readonly x: number }>) =>
						things.map((thing) => thing.x).sort();
					const read = (who: Visitor, worldId: string) =>
						who.api.worlds.get({ params: { worldId } });
					const copy = (who: Visitor, worldId: string) =>
						who.api.worlds.copy({ params: { worldId } });

					// A copy of an empty world gets its own full countdown, not the
					// rest of its source's.
					const emptyWorld = yield* cara.api.worlds.create();
					yield* Effect.sleep("3 seconds");
					const emptyCopy = yield* copy(bob, emptyWorld.id);

					// Ann builds. Bob visits and copies her public world: he owns the
					// copy, and it has every thing she built.
					const annWorld = yield* ann.api.worlds.create();
					yield* place(ann, annWorld.id, 0.1, "house");
					yield* place(ann, annWorld.id, 0.3, "blob");
					const bobCopy = yield* copy(bob, annWorld.id);
					expect(bobCopy.id).not.toBe(annWorld.id);
					expect(bobCopy.owner).toBe(bob.user);
					expect(bobCopy.name).toBe(`${annWorld.name} II`);
					expect(bobCopy.isPrivate).toBe(false);
					expect(bobCopy.lineage).toEqual([annWorld.id]);
					expect(bobCopy.parentName).toBe(annWorld.name);
					expect(bobCopy.things.map(({ kind, x }) => [kind, x])).toEqual([
						["house", 0.1],
						["blob", 0.3],
					]);

					// Both build at once. Each world's watchers see only its own things.
					yield* Effect.gen(function* () {
						const annLive = yield* watch(
							annWorld.id,
							ann.pass,
							(x) => x === 0.9,
						);
						const bobLive = yield* watch(
							bobCopy.id,
							bob.pass,
							(x) => x === 0.8,
						);
						yield* Effect.all(
							[place(bob, bobCopy.id, 0.8), place(ann, annWorld.id, 0.9)],
							{ concurrency: "unbounded" },
						);
						expect(yield* Fiber.join(annLive)).toEqual([0.9]);
						expect(yield* Fiber.join(bobLive)).toEqual([0.8]);
					}).pipe(Effect.scoped);

					// The copy is Bob's alone. Ann cannot build in it, and her eraser
					// changes only her own world.
					const annBuildsInCopy = yield* place(ann, bobCopy.id, 0.5).pipe(
						Effect.flip,
					);
					expect(annBuildsInCopy._tag).toBe("NotOwner");
					const annHouse = (yield* read(ann, annWorld.id)).things.find(
						(thing) => thing.x === 0.1,
					);
					if (annHouse === undefined) return yield* Effect.die("no house");
					yield* ann.api.worlds.erase({
						params: { worldId: annWorld.id, thingId: annHouse.id },
					});
					expect(xsOf((yield* read(ann, annWorld.id)).things)).toEqual([
						0.3, 0.9,
					]);
					expect(xsOf((yield* read(bob, bobCopy.id)).things)).toEqual([
						0.1, 0.3, 0.8,
					]);

					// A copy of a copy remembers its whole line.
					const caraCopy = yield* copy(cara, bobCopy.id);
					expect(caraCopy.lineage).toEqual([annWorld.id, bobCopy.id]);
					expect(caraCopy.name).toBe(`${annWorld.name} III`);

					// Ann goes private. Visitors cannot copy her world, but she can,
					// and her copy starts public.
					yield* ann.api.worlds.setPrivacy({
						params: { worldId: annWorld.id },
						payload: { isPrivate: true },
					});
					const bobCopiesPrivate = yield* copy(bob, annWorld.id).pipe(
						Effect.flip,
					);
					expect(bobCopiesPrivate._tag).toBe("WorldIsPrivate");
					const annCopy = yield* copy(ann, annWorld.id);
					expect(annCopy.isPrivate).toBe(false);
					expect(xsOf(annCopy.things)).toEqual([0.3, 0.9]);

					// The empty source has run out of time. Its copy has not.
					yield* Effect.sleep(
						Math.max(0, emptyWorld.createdAt + 4_000 + 1_500 - Date.now()),
					);
					expect((yield* read(bob, emptyCopy.id)).things).toEqual([]);

					// Ann deletes her world. Every copy keeps all it had and keeps
					// working.
					yield* ann.api.worlds.collapse({ params: { worldId: annWorld.id } });
					const annGone = yield* read(ann, annWorld.id).pipe(Effect.flip);
					expect(annGone._tag).toBe("WorldNotFound");
					yield* place(bob, bobCopy.id, 0.6, "flower");
					expect(xsOf((yield* read(bob, bobCopy.id)).things)).toEqual([
						0.1, 0.3, 0.6, 0.8,
					]);
					expect(xsOf((yield* read(ann, annCopy.id)).things)).toEqual([
						0.3, 0.9,
					]);

					// The empty copy goes at the end of its own time.
					yield* Effect.sleep(
						Math.max(0, emptyCopy.createdAt + 4_000 + 3_000 - Date.now()),
					);
					const emptyCopyGone = yield* read(bob, emptyCopy.id).pipe(
						Effect.flip,
					);
					expect(emptyCopyGone._tag).toBe("WorldNotFound");
				}).pipe(Effect.scoped),
		);

		it.effect(
			"owners see only their own world, visitors cannot build or erase, private worlds refuse visitors, and deleted or empty worlds go while the rest keep working",
			() =>
				Effect.gen(function* () {
					const [ann, bob, cara] = yield* Effect.all([
						newVisitor,
						newVisitor,
						newVisitor,
					]);

					// Three worlds, made at the same time, each with its own database.
					// Cara never builds, so hers should clean itself up.
					const [annWorld, bobWorld, caraWorld] = yield* Effect.all(
						[
							ann.api.worlds.create(),
							bob.api.worlds.create(),
							cara.api.worlds.create(),
						],
						{ concurrency: "unbounded" },
					);
					expect(annWorld.id).not.toBe(bobWorld.id);
					expect(annWorld.schemaVersion).toBe(3);

					// Both owners build at once. Each sees only their own things live.
					yield* Effect.gen(function* () {
						const annLive = yield* watch(
							annWorld.id,
							ann.pass,
							(x) => x === 0.3,
						);
						const bobLive = yield* watch(
							bobWorld.id,
							bob.pass,
							(x) => x === 0.8,
						);
						yield* Effect.all(
							[
								place(ann, annWorld.id, 0.1),
								place(bob, bobWorld.id, 0.6),
								place(ann, annWorld.id, 0.2),
								place(bob, bobWorld.id, 0.7),
							],
							{ concurrency: "unbounded" },
						);
						yield* place(ann, annWorld.id, 0.3);
						yield* place(bob, bobWorld.id, 0.8);
						expect((yield* Fiber.join(annLive)).sort()).toEqual([
							0.1, 0.2, 0.3,
						]);
						expect((yield* Fiber.join(bobLive)).sort()).toEqual([
							0.6, 0.7, 0.8,
						]);
					}).pipe(Effect.scoped);

					// Each world's database holds only its own things.
					const annRead = yield* ann.api.worlds.get({
						params: { worldId: annWorld.id },
					});
					expect(annRead.things.map((thing) => thing.x).sort()).toEqual([
						0.1, 0.2, 0.3,
					]);

					// Bob visits Ann's public world: he sees it live but cannot build.
					const bobVisits = yield* bob.api.worlds.get({
						params: { worldId: annWorld.id },
					});
					expect(bobVisits.things).toHaveLength(3);
					const bobBuilds = yield* place(bob, annWorld.id, 0.9).pipe(
						Effect.flip,
					);
					expect(bobBuilds._tag).toBe("NotOwner");
					const bobPrivacy = yield* bob.api.worlds
						.setPrivacy({
							params: { worldId: annWorld.id },
							payload: { isPrivate: true },
						})
						.pipe(Effect.flip);
					expect(bobPrivacy._tag).toBe("NotOwner");

					// Ann erases a thing. Everyone watching sees it go, and her database
					// forgets it. Bob cannot erase in her world.
					const target = annRead.things.find((thing) => thing.x === 0.2);
					if (target === undefined) return yield* Effect.die("no thing at 0.2");
					const erasedFor = (pass: string) =>
						Effect.gen(function* () {
							const worlds = yield* World.client;
							const connection = yield* worlds.get(annWorld.id, {
								params: { pass },
							}).connect;
							return yield* connection.events.ThingErased.pipe(
								Stream.runHead,
								Effect.forkScoped({ startImmediately: true }),
							);
						});
					const [annSawErase, bobSawErase] = yield* Effect.gen(function* () {
						const annErased = yield* erasedFor(ann.pass);
						const bobErased = yield* erasedFor(bob.pass);
						const bobErases = yield* bob.api.worlds
							.erase({ params: { worldId: annWorld.id, thingId: target.id } })
							.pipe(Effect.flip);
						expect(bobErases._tag).toBe("NotOwner");
						yield* ann.api.worlds.erase({
							params: { worldId: annWorld.id, thingId: target.id },
						});
						return yield* Effect.all([
							Fiber.join(annErased),
							Fiber.join(bobErased),
						]).pipe(Effect.timeout("10 seconds"));
					}).pipe(Effect.scoped);
					expect(Option.getOrThrow(annSawErase)).toEqual({ id: target.id });
					expect(Option.getOrThrow(bobSawErase)).toEqual({ id: target.id });
					const afterErase = yield* ann.api.worlds.get({
						params: { worldId: annWorld.id },
					});
					expect(afterErase.things.map((thing) => thing.x).sort()).toEqual([
						0.1, 0.3,
					]);

					// Bob watches Ann's world as a visitor.
					const seenByBob: Array<number> = [];
					yield* Effect.gen(function* () {
						const worlds = yield* World.client;
						const connection = yield* worlds.get(annWorld.id, {
							params: { pass: bob.pass },
						}).connect;
						const visitorLive = yield* connection.events.ThingPlaced.pipe(
							Stream.runForEach((thing) =>
								Effect.sync(() => seenByBob.push(thing.x)),
							),
							Effect.forkScoped({ startImmediately: true }),
						);
						yield* place(ann, annWorld.id, 0.4);

						// Ann goes private. Bob's view closes, and he misses what she builds next.
						yield* ann.api.worlds.setPrivacy({
							params: { worldId: annWorld.id },
							payload: { isPrivate: true },
						});
						yield* place(ann, annWorld.id, 0.5);
						yield* Fiber.join(visitorLive).pipe(
							Effect.ignore,
							Effect.timeout("10 seconds"),
						);
					}).pipe(Effect.scoped);
					expect(seenByBob).toEqual([0.4]);

					const bobReadsPrivate = yield* bob.api.worlds
						.get({ params: { worldId: annWorld.id } })
						.pipe(Effect.flip);
					expect(bobReadsPrivate._tag).toBe("WorldIsPrivate");
					const bobWatchesPrivate = yield* Effect.gen(function* () {
						const worlds = yield* World.client;
						const connection = yield* worlds.get(annWorld.id, {
							params: { pass: bob.pass },
						}).connect;
						return yield* connection.events.ThingPlaced.pipe(Stream.runCollect);
					}).pipe(Effect.timeout("10 seconds"), Effect.scoped, Effect.flip);
					expect(
						bobWatchesPrivate._tag === "RivetError" &&
							bobWatchesPrivate.reason._tag,
					).toBe("Forbidden");

					// A forged pass never opens a connection.
					const forged = yield* Effect.gen(function* () {
						const worlds = yield* World.client;
						return yield* worlds.get(annWorld.id, {
							params: { pass: "u-ann.forged" },
						}).connect;
					}).pipe(Effect.scoped, Effect.flip);
					expect(forged._tag).toBe("NotSignedIn");

					// Ann deletes her world. Those watching hear it is going, then its
					// actor and database are gone.
					const collapsing = yield* Effect.gen(function* () {
						const worlds = yield* World.client;
						const connection = yield* worlds.get(annWorld.id, {
							params: { pass: ann.pass },
						}).connect;
						const heard = yield* connection.events.Collapsing.pipe(
							Stream.runHead,
							Effect.forkScoped({ startImmediately: true }),
						);
						yield* ann.api.worlds.collapse({
							params: { worldId: annWorld.id },
						});
						return yield* Fiber.join(heard).pipe(Effect.timeout("10 seconds"));
					}).pipe(Effect.scoped);
					expect(Option.isSome(collapsing)).toBe(true);
					const afterCollapse = yield* ann.api.worlds
						.get({ params: { worldId: annWorld.id } })
						.pipe(Effect.flip);
					expect(afterCollapse._tag).toBe("WorldNotFound");

					// Cara's empty world destroys itself once `EMPTY_WORLD_TTL` has
					// passed. Bob's, which got things at once, stays.
					const caraDeadline = caraWorld.createdAt + 4_000 + 3_000;
					yield* Effect.sleep(Math.max(0, caraDeadline - Date.now()));
					const caraAfterTtl = yield* cara.api.worlds
						.get({ params: { worldId: caraWorld.id } })
						.pipe(Effect.flip);
					expect(caraAfterTtl._tag).toBe("WorldNotFound");

					// Bob's world keeps working, live and in its database.
					const bobLiveAgain = yield* Effect.gen(function* () {
						const live = yield* watch(bobWorld.id, bob.pass, (x) => x === 0.95);
						yield* place(bob, bobWorld.id, 0.95, "house");
						return yield* Fiber.join(live);
					}).pipe(Effect.scoped);
					expect(bobLiveAgain).toEqual([0.95]);
					const bobRead = yield* bob.api.worlds.get({
						params: { worldId: bobWorld.id },
					});
					expect(bobRead.things).toHaveLength(4);
				}).pipe(Effect.scoped),
		);
	},
);
