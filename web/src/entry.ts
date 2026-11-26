import { BrowserHost, BrowserRouter } from "@effect/ui/html";
import { Effect, Layer } from "effect";
import { platformLayer } from "./client.ts";
import { App, appProps } from "./main.ts";
import { AppRoute } from "./route.ts";

// The entry provides only the platform: the Router, the engine client, HTTP
// and `localStorage`. The app provides its own Commands and speaker.
const Main = BrowserHost.mount(
	App,
	appProps,
	document.getElementById("root") as HTMLElement,
).pipe(
	Layer.provide([BrowserRouter.layer({ routes: AppRoute }), platformLayer]),
);

Layer.launch(Main).pipe(Effect.runFork);
