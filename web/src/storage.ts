// What this browser keeps in localStorage: its identity, its galaxy and the
// mute switch. Each value is JSON of its schema, so another tab can decode
// what this one wrote.

import { Effect, Option, Schema } from "effect";
import { KeyValueStore } from "effect/persistence";
import {
	GALAXY_STORAGE_KEY,
	IDENTITY_STORAGE_KEY,
	MUTED_STORAGE_KEY,
} from "./constant.ts";
import { Galaxy, Identity, NO_IDENTITY } from "./model.ts";

/** Stored as `1` or `0`, as earlier builds wrote it. */
const Muted = Schema.Literals([0, 1]);

const IdentityJson = Schema.fromJsonString(Schema.toCodecJson(Identity));
const GalaxyJson = Schema.fromJsonString(Schema.toCodecJson(Galaxy));

/** Reads a value. A value that is missing or does not decode gives `fallback`. */
const read = <A>(key: string, schema: Schema.Codec<A, unknown>, fallback: A) =>
	Effect.gen(function* () {
		const store = KeyValueStore.toSchemaStore(
			yield* KeyValueStore.KeyValueStore,
			schema,
		);
		return Option.getOrElse(yield* store.get(key), () => fallback);
	}).pipe(Effect.catch(() => Effect.succeed(fallback)));

/** Writes a value. A refused write, as in some private windows, loses nothing the page needs now. */
const write = <A>(key: string, schema: Schema.Codec<A, unknown>, value: A) =>
	Effect.gen(function* () {
		const store = KeyValueStore.toSchemaStore(
			yield* KeyValueStore.KeyValueStore,
			schema,
		);
		yield* store.set(key, value);
	}).pipe(Effect.ignore);

export const readIdentity = read(IDENTITY_STORAGE_KEY, Identity, NO_IDENTITY);
export const readGalaxy = read(GALAXY_STORAGE_KEY, Galaxy, []);
export const readIsMuted = read(MUTED_STORAGE_KEY, Muted, 0).pipe(
	Effect.map((muted) => muted === 1),
);

export const writeIdentity = (identity: Identity) =>
	write(IDENTITY_STORAGE_KEY, Identity, identity);

export const writeGalaxy = (galaxy: Galaxy) =>
	write(GALAXY_STORAGE_KEY, Galaxy, galaxy);

export const writeIsMuted = (isMuted: boolean) =>
	write(MUTED_STORAGE_KEY, Muted, isMuted ? 1 : 0);

/** Decodes a value another tab of this browser wrote, from a `storage` event. */
export const decodeIdentityJson = Schema.decodeUnknownOption(IdentityJson);
export const decodeGalaxyJson = Schema.decodeUnknownOption(GalaxyJson);
