import { Actor, db } from "@rivetkit/effect";
import { Effect, Option } from "effect";
import { GalaxyIsFull, MAX_WORLDS, NotSignedIn, Owner } from "../shared/api.ts";
import { Passes } from "./passes.ts";

/**
 * One user's world slots, in the user's own SQLite. The HTTP API claims a
 * slot before it makes or copies a world, and a world gives its slot back
 * when it collapses.
 */
export const ownerActorLayer = Owner.toLayer(
	Effect.gen(function* () {
		const sql = yield* Owner.sql;
		const passes = yield* Passes;
		const { key } = yield* Actor.CurrentAddress;
		const user = key[0] ?? "";

		return Owner.of(
			{
				// One statement checks the count and inserts, so claims that run at
				// once can never take more than `MAX_WORLDS` slots.
				ClaimWorld: Effect.fn("Owner.ClaimWorld")(function* ({ payload }) {
					const claimed = yield* sql<{
						id: string;
					}>`INSERT INTO worlds (id) SELECT ${payload.worldId} WHERE (SELECT COUNT(*) FROM worlds) < ${MAX_WORLDS} RETURNING id`.pipe(
						Effect.orDie,
					);
					if (claimed.length === 0) return yield* new GalaxyIsFull();
				}),

				ReleaseWorld: Effect.fn("Owner.ReleaseWorld")(function* ({ payload }) {
					yield* sql`DELETE FROM worlds WHERE id = ${payload.worldId}`.pipe(
						Effect.orDie,
					);
				}),

				ListWorlds: Effect.fn("Owner.ListWorlds")(function* () {
					const rows = yield* sql<{
						id: string;
					}>`SELECT id FROM worlds ORDER BY id`.pipe(Effect.orDie);
					return rows.map(({ id }) => id);
				}),
			},
			{
				// Only the user this actor belongs to may connect.
				authorize: ({ pass }) =>
					Option.getOrNull(passes.verify(pass)) === user
						? Effect.void
						: Effect.fail(new NotSignedIn()),
			},
		);
	}),
	{
		db: db(),
		onMigrate: () =>
			Effect.gen(function* () {
				const sql = yield* Owner.sql;
				yield* sql`CREATE TABLE IF NOT EXISTS worlds (id TEXT PRIMARY KEY)`;
			}).pipe(Effect.orDie),
		sleepTimeout: "30 seconds",
	},
);
