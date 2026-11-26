import { DevToolsVite } from "@effect/ui-devtools/node";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

/** The running app server, which `pnpm dev:web` proxies to. */
const APP_SERVER = "http://127.0.0.1:8132";

export default defineConfig({
	root: import.meta.dirname,
	// The devtools plugin starts its MCP server under `vite dev` only. Each
	// demo has its own port, so several can run side by side.
	plugins: [tailwindcss(), DevToolsVite.plugin({ dispatch: true, port: 4782 })],
	optimizeDeps: {
		entries: ["src/entry.ts"],
	},
	server: {
		port: 8134,
		proxy: {
			"/api": APP_SERVER,
			"/config.json": APP_SERVER,
			"/token": APP_SERVER,
		},
	},
});
