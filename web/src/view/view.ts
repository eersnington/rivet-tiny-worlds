import { Option } from "effect";
import type { Model } from "../model.ts";
import { GalaxyView } from "./galaxy.ts";
import { HelpSheet } from "./help.ts";
import type { H } from "./shared.ts";
import { WorldView } from "./world.ts";

export const view = (h: H, model: Model) => {
	const maybeNotice = Option.orElse(model.maybeToast, () => model.maybeError);
	return h.div.class("sky min-h-dvh text-ink").children(
		h.span.attr("aria-hidden", "true").class("stars"),
		Option.match(model.maybeVisit, {
			onNone: () => GalaxyView(h, model),
			onSome: (visit) => WorldView(h, model, visit),
		}),
		model.isHelpOpen && HelpSheet(h),
		h.p
			.attrs({ id: "toast", role: "status" })
			.class(Option.isSome(maybeNotice) ? "toast pixel-box" : "hidden")
			.children(Option.getOrElse(maybeNotice, () => "")),
	);
};
