import { Runtime } from "foldkit";
import {
	Flags,
	flags,
	init,
	Message,
	Model,
	managedResources,
	resources,
	subscriptions,
	update,
	view,
} from "./main.ts";

const application = Runtime.makeApplication({
	Model,
	Flags,
	init,
	update,
	view,
	subscriptions,
	resources,
	managedResources,
	container: document.getElementById("root"),
	routing: {
		onUrlRequest: (request) => Message.ClickedLink({ request }),
		onUrlChange: (url) => Message.ChangedUrl({ url }),
	},
	devTools: {
		Message,
		excludeFromHistory: ["Ticked", "MeasuredSoundLevel", "PointedAtIsland"],
	},
});

Runtime.run(application, { flags });
