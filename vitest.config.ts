import { defineConfig } from "vitest/config";
import { useSmallEngineLogCap } from "./server/local-engine.ts";

// The test starts its own engine. These ports and this data dir do not clash
// with `pnpm start:local`, so both can run at once.
const env: Record<string, string> = {
	RIVET_RUN_ENGINE: "1",
	RIVET_RUN_ENGINE_PORT: "6532",
	// The same setting production reads, shortened so the test can watch an
	// empty world clean itself up.
	EMPTY_WORLD_TTL: "4 seconds",
	RIVETKIT_STORAGE_PATH: ".data/test",
	PORT: "8232",
	RIVETKIT_METRICS_PORT: "9532",
};
useSmallEngineLogCap(env);

export default defineConfig({
	test: {
		include: ["test/**/*.test.ts"],
		env,
		testTimeout: 120_000,
		hookTimeout: 120_000,
	},
});
