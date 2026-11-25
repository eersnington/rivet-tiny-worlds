import { Option } from "effect";
import type { Document, HtmlBuilder } from "foldkit/html";
import type { Message } from "../message.ts";
import type { Model } from "../model.ts";
import { galaxyView } from "./galaxy.ts";
import { helpSheet } from "./help.ts";
import { worldView } from "./world.ts";

export const view = (model: Model, h: HtmlBuilder<Message>): Document => {
	const maybeNotice = Option.orElse(model.maybeToast, () => model.maybeError);
	return {
		title: "tiny worlds",
		body: h.div(
			[h.Class("sky min-h-dvh text-ink")],
			[
				h.span([h.AriaHidden(true), h.Class("stars")], []),
				Option.match(model.maybeVisit, {
					onNone: () => galaxyView(model, h),
					onSome: (visit) => worldView(model, visit, h),
				}),
				model.isHelpOpen ? helpSheet(h) : h.span([], []),
				h.p(
					[
						h.Id("toast"),
						h.Role("status"),
						h.Class(Option.isSome(maybeNotice) ? "toast pixel-box" : "hidden"),
					],
					[Option.getOrElse(maybeNotice, () => "")],
				),
			],
		),
	};
};
