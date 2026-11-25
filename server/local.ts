/**
 * Runs everything on this machine: a local engine and the app. The ports are
 * the defaults in `app.ts`, which stay off RivetKit's own defaults so this
 * app can run beside others.
 */
import { join } from "node:path";
import { useSmallEngineLogCap } from "./local-engine.ts";

const env = process.env;
env.RIVET_RUN_ENGINE ??= "1";
// RivetKit reads this variable to choose where it starts the engine, so the
// default in `app.ts` alone would start or reuse an engine on RivetKit's port.
env.RIVET_RUN_ENGINE_PORT ??= "6432";
env.RIVETKIT_STORAGE_PATH ??= join(import.meta.dirname, "../.data/dev");
useSmallEngineLogCap(env);

await import("./main.ts");
