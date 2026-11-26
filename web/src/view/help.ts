import { Message } from "../message.ts";
import type { H } from "./shared.ts";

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

const KeyCap = (h: H, key: string) =>
	h.kbd.class("key-cap pixel-font").children(key);

export const HelpSheet = (h: H) =>
	h.div
		.attrs({ id: "help", role: "dialog", "aria-label": "keys" })
		.class("help-backdrop")
		.on("click", Message.ClickedHelp())
		.children(
			h.div.class("help-sheet pixel-box pixel-font").children(
				SECTIONS.map((section) =>
					h.section.class("help-section").children(
						h.h2.class("help-title").children(section.title),
						section.rows.map(([keys, what]) =>
							h.div.class("help-row").children(
								h.span
									.class("help-keys")
									.children(keys.map((key) => KeyCap(h, key))),
								h.span.class("help-what").children(what),
							),
						),
					),
				),
			),
		);
