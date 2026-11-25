import type { Html, HtmlBuilder } from "foldkit/html";
import { Message } from "../message.ts";

/** The keys, grouped by what they do. Each row is keys, then what they do. */
const SECTIONS: ReadonlyArray<{
	readonly title: string;
	readonly rows: ReadonlyArray<readonly [ReadonlyArray<string>, string]>;
}> = [
	{
		title: "build",
		rows: [
			[["1-7"], "pick a thing"],
			[["Q", "E"], "previous, next"],
			[["click"], "place · drag to paint"],
			[["right", "X"], "erase · or shift-click"],
			[["hold"], "erase, on touch"],
		],
	},
	{
		title: "keys only",
		rows: [
			[["arrows", "WASD"], "move the cursor"],
			[["space", "enter"], "place"],
			[["⌫"], "erase"],
			[["Z"], "undo · shift-Z redo"],
		],
	},
	{
		title: "go",
		rows: [
			[["G", "esc"], "back to the galaxy"],
			[["P"], "private, public"],
			[["C"], "copy this world"],
			[["N"], "new world, in the galaxy"],
			[["?"], "this sheet"],
		],
	},
];

const keyCap = (key: string, h: HtmlBuilder<Message>) =>
	h.kbd([h.Class("key-cap pixel-font")], [key]);

export const helpSheet = (h: HtmlBuilder<Message>): Html =>
	h.div(
		[
			h.Id("help"),
			h.Role("dialog"),
			h.AriaLabel("keys"),
			h.Class("help-backdrop"),
			h.OnClick(Message.ClickedHelp()),
		],
		[
			h.div(
				[h.Class("help-sheet pixel-box pixel-font")],
				SECTIONS.map((section) =>
					h.section(
						[h.Class("help-section")],
						[
							h.h2([h.Class("help-title")], [section.title]),
							...section.rows.map(([keys, what]) =>
								h.div(
									[h.Class("help-row")],
									[
										h.span(
											[h.Class("help-keys")],
											keys.map((key) => keyCap(key, h)),
										),
										h.span([h.Class("help-what")], [what]),
									],
								),
							),
						],
					),
				),
			),
		],
	);
