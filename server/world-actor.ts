import { Actor, db, type SqlClient } from "@rivetkit/effect";
import { Clock, Config, Duration, Effect, Layer, Option } from "effect";
import {
	Collapsing,
	ExpireIfEmpty,
	NotOwner,
	NotSignedIn,
	Owner,
	PrivacyChanged,
	type Thing,
	ThingErased,
	type ThingKind,
	ThingPlaced,
	World,
	WorldIsFull,
	WorldIsPrivate,
} from "../shared/api.ts";
import { Passes } from "./passes.ts";

const MAX_THINGS = 80;

/**
 * This world's schema, one entry per version. `onMigrate` runs the entries
 * above the database's `user_version` on every start, so each world
 * migrates on its own the next time its actor wakes.
 */
const MIGRATIONS: ReadonlyArray<
	(sql: SqlClient.SqlClient) => Effect.Effect<unknown, unknown>
> = [
	(sql) =>
		Effect.all([
			sql`CREATE TABLE world (id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL, hue INTEGER NOT NULL, owner TEXT NOT NULL, created_at INTEGER NOT NULL)`,
			sql`CREATE TABLE things (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL, at INTEGER NOT NULL)`,
		]),
	(sql) =>
		sql`ALTER TABLE world ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0`,
	(sql) => sql`ALTER TABLE world ADD COLUMN parent_name TEXT`,
];

const migrate = Effect.fn("World.migrate")(function* () {
	const sql = yield* World.sql;
	const [{ user_version }] = yield* sql<{
		user_version: number;
	}>`PRAGMA user_version`;
	for (const [index, step] of MIGRATIONS.entries()) {
		if (index < user_version) continue;
		yield* step(sql);
		// PRAGMA takes no bound parameters. The version is a number from this file.
		yield* sql.unsafe(`PRAGMA user_version = ${index + 1}`);
	}
});

type WorldRow = {
	name: string;
	hue: number;
	owner: string;
	is_private: number;
	created_at: number;
	parent_name: string | null;
};

type ThingRow = {
	id: number;
	kind: ThingKind;
	x: number;
	y: number;
	at: number;
};

const toThing = (row: ThingRow): Thing => ({ ...row });

/**
 * One world: one actor, one SQLite database, nothing shared with any other
 * world. `EMPTY_WORLD_TTL` (default one hour) is how long a world may stay
 * empty before it destroys itself.
 */
export const worldActorLayer = Layer.unwrap(
	Effect.gen(function* () {
		const emptyTtl = yield* Config.Duration("EMPTY_WORLD_TTL").pipe(
			Config.withDefault(Duration.hours(1)),
		);

		return World.toLayer(
			Effect.gen(function* () {
				const sql = yield* World.sql;
				const events = yield* World.events;
				const connections = yield* World.connections;
				const schedule = yield* World.schedule;
				const passes = yield* Passes;
				const owners = yield* Owner.client;
				const { key, forkChain } = yield* Actor.CurrentAddress;
				const worldId = key[0] ?? "";
				// The worlds this one was copied from, oldest first, by their keys.
				const lineage = forkChain.flatMap((link) => link.key.slice(0, 1));

				const readWorld =
					sql<WorldRow>`SELECT name, hue, owner, is_private, created_at, parent_name FROM world WHERE id = 1`.pipe(
						Effect.flatMap(([row]) =>
							row === undefined
								? Effect.die(new Error("world row is missing"))
								: Effect.succeed(row),
						),
						Effect.orDie,
					);

				const readThingCount = sql<{
					things: number;
				}>`SELECT COUNT(*) AS things FROM things`.pipe(
					Effect.map(([row]) => row?.things ?? 0),
					Effect.orDie,
				);

				/** The user of a pass, if the pass is valid. */
				const userOf = (params: { readonly pass: string }) =>
					passes.verify(params.pass);

				/** Only the owner changes a world. `authorize` only proves who the caller is. */
				const requireOwner = Effect.fn("World.requireOwner")(function* (
					connection: Option.Option<{
						readonly params: { readonly pass: string };
					}>,
				) {
					const world = yield* readWorld;
					const user = Option.flatMap(connection, ({ params }) =>
						userOf(params),
					);
					if (Option.getOrNull(user) !== world.owner) {
						return yield* new NotOwner();
					}
				});

				/** Anyone may watch a public world. Only its owner may watch a private one. */
				const mayWatch = (params: { readonly pass: string }) =>
					Effect.map(
						readWorld,
						(world) =>
							world.is_private === 0 ||
							Option.getOrNull(userOf(params)) === world.owner,
					);

				// MARK: Empty-world cleanup

				const pendingExpiries = schedule.list.pipe(
					Effect.map((calls) =>
						calls.filter((call) => call._tag === "ExpireIfEmpty"),
					),
					Effect.orDie,
				);

				/** Arms the self-destruct of an empty world, once. */
				const armExpiry = Effect.fn("World.armExpiry")(function* (
					deadline: number,
				) {
					if ((yield* pendingExpiries).length > 0) return;
					const now = yield* Clock.currentTimeMillis;
					yield* schedule
						.after(Duration.millis(Math.max(0, deadline - now)), ExpireIfEmpty)
						.pipe(Effect.orDie);
				});

				/** Disarms it: the world has a thing now. */
				const disarmExpiry = Effect.gen(function* () {
					for (const call of yield* pendingExpiries) {
						yield* schedule.cancel(call.id).pipe(Effect.orDie);
					}
				});

				// An empty world counts down from its creation, also across sleeps.
				if ((yield* readThingCount) === 0) {
					const world = yield* readWorld;
					yield* armExpiry(world.created_at + Duration.toMillis(emptyTtl));
				}

				/**
				 * Tells everyone watching, gives the world's slot back to its owner,
				 * then destroys the world and its database. A slot that is not given
				 * back is freed the next time its owner's galaxy is full.
				 */
				const collapse = Effect.gen(function* () {
					yield* events.broadcast(Collapsing);
					const { owner } = yield* readWorld;
					yield* owners
						.get(owner, { params: { pass: passes.issue(owner) } })
						.ReleaseWorld({ worldId })
						.pipe(
							Effect.catch((error) =>
								Effect.logWarning(
									"world slot not given back; the owner's next full galaxy frees it",
								).pipe(Effect.annotateLogs({ error: String(error) })),
							),
						);
					yield* Actor.destroy;
				});

				return World.of(
					{
						GetWorld: Effect.fn("World.GetWorld")(function* ({ connection }) {
							const world = yield* readWorld;
							const user = Option.flatMap(connection, ({ params }) =>
								userOf(params),
							);
							const owner = Option.isSome(user) && user.value === world.owner;
							if (world.is_private === 1 && !owner) {
								return yield* new WorldIsPrivate();
							}
							const things =
								yield* sql<ThingRow>`SELECT id, kind, x, y, at FROM things ORDER BY id`.pipe(
									Effect.orDie,
								);
							const [{ user_version }] = yield* sql<{
								user_version: number;
							}>`PRAGMA user_version`.pipe(Effect.orDie);
							return {
								id: worldId,
								name: world.name,
								hue: world.hue,
								owner: world.owner,
								isPrivate: world.is_private === 1,
								schemaVersion: user_version,
								createdAt: world.created_at,
								things: things.map(toThing),
								lineage,
								parentName: world.parent_name,
							};
						}),

						PlaceThing: Effect.fn("World.PlaceThing")(function* ({
							payload,
							connection,
						}) {
							yield* requireOwner(connection);
							const count = yield* readThingCount;
							if (count >= MAX_THINGS) return yield* new WorldIsFull();
							const now = yield* Clock.currentTimeMillis;
							const [row] =
								yield* sql<ThingRow>`INSERT INTO things (kind, x, y, at) VALUES (${payload.kind}, ${payload.x}, ${payload.y}, ${now}) RETURNING id, kind, x, y, at`.pipe(
									Effect.orDie,
								);
							if (count === 0) yield* disarmExpiry;
							const thing = toThing(row);
							// The insert has committed, so every tab that sees this has it saved.
							yield* events.broadcast(ThingPlaced, thing);
							return thing;
						}),

						EraseThing: Effect.fn("World.EraseThing")(function* ({
							payload,
							connection,
						}) {
							yield* requireOwner(connection);
							const erased = yield* sql<{
								id: number;
							}>`DELETE FROM things WHERE id = ${payload.id} RETURNING id`.pipe(
								Effect.orDie,
							);
							if (erased.length === 0) return;
							yield* events.broadcast(ThingErased, { id: payload.id });
							// Empty again: the countdown starts over.
							if ((yield* readThingCount) === 0) {
								const now = yield* Clock.currentTimeMillis;
								yield* armExpiry(now + Duration.toMillis(emptyTtl));
							}
						}),

						SetPrivacy: Effect.fn("World.SetPrivacy")(function* ({
							payload,
							connection,
						}) {
							yield* requireOwner(connection);
							yield* sql`UPDATE world SET is_private = ${payload.isPrivate ? 1 : 0} WHERE id = 1`.pipe(
								Effect.orDie,
							);
							yield* events.broadcast(PrivacyChanged, {
								isPrivate: payload.isPrivate,
							});
							// `canSubscribe` runs only when a connection subscribes, so close
							// the visitors' connections. When they come back, it refuses them.
							if (payload.isPrivate) {
								const world = yield* readWorld;
								const open = yield* connections.list;
								yield* Effect.forEach(
									open.filter(
										({ params }) =>
											Option.getOrNull(userOf(params)) !== world.owner,
									),
									(visitor) => connections.disconnect(visitor, "world.private"),
									{ discard: true },
								).pipe(Effect.orDie);
							}
						}),

						Collapse: Effect.fn("World.Collapse")(function* ({ connection }) {
							yield* requireOwner(connection);
							yield* collapse;
						}),

						// Only the world's own schedule calls this, with no connection.
						ExpireIfEmpty: Effect.fn("World.ExpireIfEmpty")(function* ({
							connection,
						}) {
							if (Option.isSome(connection)) return yield* new NotOwner();
							if ((yield* readThingCount) > 0) return;
							// A copy of an empty world inherits that world's countdown. It gets its
							// own full time instead.
							const world = yield* readWorld;
							const deadline = world.created_at + Duration.toMillis(emptyTtl);
							const now = yield* Clock.currentTimeMillis;
							if (now < deadline) {
								yield* schedule
									.after(Duration.millis(deadline - now), ExpireIfEmpty)
									.pipe(Effect.orDie);
								return;
							}
							yield* Effect.logInfo("empty world expired");
							yield* collapse;
						}),
					},
					{
						// Who are you? A forged pass never opens a connection.
						authorize: ({ pass }) =>
							Option.isSome(passes.verify(pass))
								? Effect.void
								: Effect.fail(new NotSignedIn()),

						// A private world sends its things to its owner only.
						canSubscribe: {
							ThingPlaced: ({ params }) => mayWatch(params),
							ThingErased: ({ params }) => mayWatch(params),
						},

						// The world is going away with its database. SQLite still works here,
						// so the log keeps a line of what was lost.
						onDestroy: Effect.gen(function* () {
							const things = yield* readThingCount;
							yield* Effect.logInfo("world destroyed").pipe(
								Effect.annotateLogs({ worldId, things }),
							);
						}),
					},
				);
			}),
			{
				db: db(),
				onMigrate: () => migrate().pipe(Effect.orDie),
				// RivetKit does not keep the input, so the first start saves it.
				onCreate: ({ name, hue, owner }) =>
					Effect.gen(function* () {
						const sql = yield* World.sql;
						const now = yield* Clock.currentTimeMillis;
						yield* sql`INSERT INTO world (id, name, hue, owner, created_at) VALUES (1, ${name}, ${hue}, ${owner}, ${now})`;
					}).pipe(Effect.orDie),
				// A copy starts on the source's database. It takes its new name, owner
				// and color, starts public, and remembers its parent's name.
				onFork: ({ input }) =>
					Effect.gen(function* () {
						const sql = yield* World.sql;
						const now = yield* Clock.currentTimeMillis;
						// The server checks privacy before it copies, but the source may go
						// private in between. Then the copy is of a private world, and a
						// visitor gets none of its things.
						const [source] = yield* sql<
							Pick<WorldRow, "owner" | "is_private">
						>`SELECT owner, is_private FROM world WHERE id = 1`;
						if (source?.is_private === 1 && source.owner !== input.owner) {
							yield* sql`DELETE FROM things`;
						}
						yield* sql`UPDATE world SET parent_name = name, name = ${input.name}, hue = ${input.hue}, owner = ${input.owner}, is_private = 0, created_at = ${now} WHERE id = 1`;
					}).pipe(Effect.orDie),
				sleepTimeout: "30 seconds",
			},
		);
	}),
);
