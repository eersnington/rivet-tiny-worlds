import { NodeRuntime } from "@effect/platform-node";
import { Layer } from "effect";
import { appLayer } from "./app.ts";

Layer.launch(appLayer).pipe(NodeRuntime.runMain);
