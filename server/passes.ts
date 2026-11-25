import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Config, Context, Effect, Layer, Option, Redacted } from "effect";

/**
 * Reads the local secret, or makes one, so passes stay valid across restarts
 * of a local server. It lives beside the engine data, which git ignores.
 */
const localSecret = (storagePath: string) => {
	const file = join(storagePath, "pass-secret");
	try {
		return readFileSync(file, "utf8").trim();
	} catch {
		const secret = randomBytes(32).toString("hex");
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, secret, { mode: 0o600 });
		return secret;
	}
};

/**
 * Signs and checks passes. A pass is `user.signature`, an HMAC of the user
 * with a server secret. It stands in for the token of a real auth provider:
 * the browser keeps it, and each world's actor checks it on every connection.
 */
export class Passes extends Context.Service<
	Passes,
	{
		readonly issue: (user: string) => string;
		/** The user of a valid pass, or `None` for a forged or broken one. */
		readonly verify: (pass: string) => Option.Option<string>;
	}
>()("tiny-worlds/Passes") {}

/** `PASS_SECRET` signs passes. Without it, a local secret beside the engine data does. */
export const makePasses = Effect.gen(function* () {
	const configured = yield* Config.option(Config.Redacted("PASS_SECRET"));
	const storagePath = yield* Config.String("RIVETKIT_STORAGE_PATH").pipe(
		Config.withDefault(".data"),
	);
	const secret = Option.match(configured, {
		onSome: Redacted.value,
		onNone: () => localSecret(storagePath),
	});
	const sign = (user: string) =>
		createHmac("sha256", secret).update(user).digest("base64url");

	return Passes.of({
		issue: (user) => `${user}.${sign(user)}`,
		verify: (pass) => {
			const dot = pass.lastIndexOf(".");
			if (dot <= 0) return Option.none();
			const user = pass.slice(0, dot);
			const given = Buffer.from(pass.slice(dot + 1));
			const expected = Buffer.from(sign(user));
			return given.length === expected.length &&
				timingSafeEqual(given, expected)
				? Option.some(user)
				: Option.none();
		},
	});
});

export const passesLayer = Layer.effect(Passes, makePasses);
