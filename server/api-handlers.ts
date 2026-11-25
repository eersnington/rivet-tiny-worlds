// The HTTP API: passes, and each world's reads and writes through its actor.

import { randomInt, randomUUID } from "node:crypto";
import type { RivetError } from "@rivetkit/effect";
import { Effect, Layer, Option, Redacted } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import {
	Api,
	Authorization,
	CurrentUser,
	GalaxyIsFull,
	NotSignedIn,
	Owner,
	World,
	WorldNotFound,
} from "../shared/api.ts";
import { Passes } from "./passes.ts";

const WORLD_NAMES = [
	"Mossy",
	"Pebble",
	"Bramble",
	"Puddle",
	"Sprout",
	"Nimbus",
	"Clover",
	"Marble",
	"Biscuit",
	"Thistle",
	"Wobble",
	"Juniper",
	"Tumble",
	"Fennel",
	"Quill",
	"Pip",
	"Hazel",
	"Dewdrop",
	"Pudding",
	"Cobble",
	"Willow",
	"Nutmeg",
	"Mallow",
	"Bobbin",
];

const NUMERALS = [
	["X", 10],
	["IX", 9],
	["V", 5],
	["IV", 4],
	["I", 1],
] as const;

const toNumeral = (value: number) => {
	let rest = value;
	let numeral = "";
	for (const [letters, worth] of NUMERALS) {
		while (rest >= worth) {
			numeral += letters;
			rest -= worth;
		}
	}
	return numeral;
};

const fromNumeral = (numeral: string) => {
	for (let value = 1; value <= 39; value++) {
		if (toNumeral(value) === numeral) return value;
	}
	return null;
};

/** A copy is named after its world, one number on: "Mossy" grows "Mossy II", which grows "Mossy III". */
const copyName = (name: string) => {
	const match = /^(.*) ([IVX]+)$/.exec(name);
	const value = match === null ? null : fromNumeral(match[2] ?? "");
	if (match === null || value === null || value >= 39) return `${name} II`;
	return `${match[1]} ${toNumeral(value + 1)}`;
};

const newWorldId = () => `w-${randomUUID().slice(0, 8)}`;

const authorizationLayer = Layer.effect(
	Authorization,
	Effect.gen(function* () {
		const passes = yield* Passes;
		return Authorization.of({
			bearer: Effect.fn(function* (httpEffect, { credential }) {
				const pass = Redacted.value(credential);
				const user = passes.verify(pass);
				if (Option.isNone(user)) return yield* new NotSignedIn();
				return yield* Effect.provideService(httpEffect, CurrentUser, {
					user: user.value,
					pass,
				});
			}),
		});
	}),
);

/** A collapsed or unknown world has no actor. Other Rivet errors are defects. */
const worldNotFound = (worldId: string) => (error: RivetError.RivetError) =>
	error.reason._tag === "ActorNotFound"
		? Effect.fail(new WorldNotFound({ worldId }))
		: Effect.die(error);

const sessionHandlersLayer = HttpApiBuilder.group(
	Api,
	"session",
	Effect.fn(function* (handlers) {
		const passes = yield* Passes;
		return handlers.handleAll({
			signIn: () =>
				Effect.sync(() => {
					const user = `u-${randomUUID().slice(0, 8)}`;
					return { user, pass: passes.issue(user) };
				}),
		});
	}),
);

/**
 * Each handler calls the world's actor with the caller's own pass, so the
 * actor decides who owns it and who may look. The server keeps no world data
 * and no list of worlds.
 */
const worldsHandlersLayer = HttpApiBuilder.group(
	Api,
	"worlds",
	Effect.fn(function* (handlers) {
		const worlds = yield* World.client;
		const owners = yield* Owner.client;
		const asCaller = Effect.fn(function* (worldId: string) {
			const { pass } = yield* CurrentUser;
			return worlds.get(worldId, { params: { pass } });
		});

		/** Whether a world still exists. Only a missing actor counts as gone. */
		const isGone = (worldId: string, pass: string) =>
			worlds.get(worldId, { params: { pass } }).resolve.pipe(
				Effect.as(false),
				Effect.catchTag("RivetError", (error) =>
					error.reason._tag === "ActorNotFound"
						? Effect.succeed(true)
						: Effect.die(error),
				),
			);

		/**
		 * Takes one of the caller's world slots for `worldId`. A world gives its
		 * slot back when it collapses. If that was missed, a full galaxy checks
		 * its worlds once and frees the slots of the ones that are gone.
		 */
		const claimSlot = Effect.fn(function* (worldId: string) {
			const { user, pass } = yield* CurrentUser;
			const owner = owners.getOrCreate(user, { params: { pass } });
			const claim = owner
				.ClaimWorld({ worldId })
				.pipe(Effect.catchTag("RivetError", Effect.die));
			yield* claim.pipe(
				Effect.catchTag("GalaxyIsFull", () =>
					Effect.gen(function* () {
						const held = yield* owner.ListWorlds().pipe(Effect.orDie);
						const gone = yield* Effect.filter(held, (id) => isGone(id, pass), {
							concurrency: "unbounded",
						});
						if (gone.length === 0) return yield* new GalaxyIsFull();
						yield* Effect.forEach(
							gone,
							(id) => owner.ReleaseWorld({ worldId: id }).pipe(Effect.orDie),
							{ discard: true },
						);
						yield* claim;
					}),
				),
			);
			return owner;
		});

		return handlers.handleAll({
			create: Effect.fn(function* () {
				const { user, pass } = yield* CurrentUser;
				const name = WORLD_NAMES[randomInt(WORLD_NAMES.length)] ?? "Tiny";
				const hue = randomInt(360);
				const worldId = newWorldId();
				const owner = yield* claimSlot(worldId);
				// `create` makes the actor, and with it a new SQLite database.
				const world = yield* worlds
					.create(worldId, {
						params: { pass },
						input: { name, hue, owner: user },
					})
					.pipe(
						Effect.tapError(() =>
							owner.ReleaseWorld({ worldId }).pipe(Effect.ignore),
						),
						Effect.orDie,
					);
				return yield* world.GetWorld().pipe(Effect.orDie);
			}),
			copy: Effect.fn(function* ({ params }) {
				const { user, pass } = yield* CurrentUser;
				const source = worlds.get(params.worldId, { params: { pass } });
				const notFound = worldNotFound(params.worldId);
				// The source world decides who may look. A visitor of a private
				// world gets `WorldIsPrivate` and no copy.
				const info = yield* source
					.GetWorld()
					.pipe(Effect.catchTag("RivetError", notFound));
				const sourceActorId = yield* source.resolve.pipe(
					Effect.catchTag("RivetError", notFound),
				);
				const copyId = newWorldId();
				const owner = yield* claimSlot(copyId);
				// `fork` copies the actor and its SQLite database. The copy runs
				// `onFork` on its first start and then lives on its own.
				const copy = yield* worlds
					.fork(sourceActorId, {
						key: copyId,
						params: { pass },
						input: { name: copyName(info.name), hue: info.hue, owner: user },
					})
					.pipe(
						Effect.tapError(() =>
							owner.ReleaseWorld({ worldId: copyId }).pipe(Effect.ignore),
						),
						Effect.catchTag("RivetError", notFound),
					);
				return yield* copy.GetWorld().pipe(Effect.orDie);
			}),
			get: Effect.fn(function* ({ params }) {
				const world = yield* asCaller(params.worldId);
				return yield* world
					.GetWorld()
					.pipe(Effect.catchTag("RivetError", worldNotFound(params.worldId)));
			}),
			place: Effect.fn(function* ({ params, payload }) {
				const world = yield* asCaller(params.worldId);
				return yield* world
					.PlaceThing(payload)
					.pipe(Effect.catchTag("RivetError", worldNotFound(params.worldId)));
			}),
			erase: Effect.fn(function* ({ params }) {
				const world = yield* asCaller(params.worldId);
				yield* world
					.EraseThing({ id: params.thingId })
					.pipe(Effect.catchTag("RivetError", worldNotFound(params.worldId)));
			}),
			setPrivacy: Effect.fn(function* ({ params, payload }) {
				const world = yield* asCaller(params.worldId);
				yield* world
					.SetPrivacy(payload)
					.pipe(Effect.catchTag("RivetError", worldNotFound(params.worldId)));
			}),
			collapse: Effect.fn(function* ({ params }) {
				const world = yield* asCaller(params.worldId);
				yield* world
					.Collapse()
					.pipe(Effect.catchTag("RivetError", worldNotFound(params.worldId)));
			}),
		});
	}),
);

export const apiLayer = HttpApiBuilder.layer(Api).pipe(
	Layer.provide([sessionHandlersLayer, worldsHandlersLayer]),
	Layer.provide(authorizationLayer),
);
