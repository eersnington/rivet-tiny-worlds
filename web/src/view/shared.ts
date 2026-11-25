import type { HtmlBuilder } from "foldkit/html";
import { Message } from "../message.ts";
import type { Model } from "../model.ts";
import { type IconName, iconStyle } from "../pixel/icons.ts";

export const focusClass =
	"focus-visible:outline-4 focus-visible:outline-offset-4 focus-visible:outline-[#ffec27]";

/** The first four characters of a world id, to show which actor it is. */
export const shortId = (worldId: string) =>
	worldId.replace(/^w-/, "").slice(0, 4);

/** A stable 0 to 1 number for a string, so each planet drifts its own way. */
export const hash = (text: string, salt: number) => {
	let value = 2166136261 ^ salt;
	for (const char of text)
		value = Math.imul(value ^ char.charCodeAt(0), 16777619);
	return ((value >>> 0) % 10000) / 10000;
};

export const icon = (name: IconName, h: HtmlBuilder<Message>, scale = 3) =>
	h.span(
		[
			h.AriaHidden(true),
			h.Class("pixel-icon"),
			h.Style(iconStyle(name, scale)),
		],
		[],
	);

/**
 * A tooltip in the pixel style. Put it inside an element with the
 * `has-tip` class: it shows while that element is pointed at or focused.
 * `below` hangs it under the element instead of over it.
 */
export const tip = (
	text: string,
	h: HtmlBuilder<Message>,
	place: "above" | "below" = "above",
) =>
	h.span(
		[h.Role("tooltip"), h.Class(`pixel-tip pixel-font is-${place}`)],
		[text],
	);

/** A small key hint on a button, for keyboards. Touch screens hide it. */
export const keyHint = (key: string, h: HtmlBuilder<Message>) =>
	h.span([h.AriaHidden(true), h.Class("key-hint pixel-font")], [key]);

/** A pixel button: lifts on hover, sinks when pressed. `hint` shows its key. */
export const pixelButton = (
	h: HtmlBuilder<Message>,
	options: {
		readonly id: string;
		readonly label: string;
		readonly onClick: Message;
		readonly icon?: IconName | undefined;
		readonly showLabel?: "always" | "wide" | "never";
		readonly hint?: string;
		readonly className?: string;
		readonly isPressed?: boolean;
	},
) =>
	h.button(
		[
			h.Type("button"),
			h.Id(options.id),
			h.AriaLabel(options.label),
			...(options.isPressed === undefined
				? []
				: [h.AriaPressed(options.isPressed ? "true" : "false")]),
			...(options.hint === undefined
				? []
				: [h.Attribute("aria-keyshortcuts", options.hint)]),
			h.OnClick(options.onClick),
			h.Class(
				`pixel-button pixel-font relative flex items-center gap-2 text-[16px] ${options.className ?? ""} ${focusClass}`,
			),
		],
		[
			...(options.icon === undefined ? [] : [icon(options.icon, h)]),
			...(options.showLabel === "never"
				? []
				: [
						h.span(
							[h.Class(options.showLabel === "wide" ? "hidden sm:inline" : "")],
							[options.label],
						),
					]),
			...(options.hint === undefined ? [] : [keyHint(options.hint, h)]),
		],
	);

/** The mute switch. Its bars show the level of what is playing. */
export const soundToggle = (model: Model, h: HtmlBuilder<Message>) =>
	h.button(
		[
			h.Type("button"),
			h.Id("sound-toggle"),
			h.AriaLabel(model.isMuted ? "sound off" : "sound on"),
			h.AriaPressed(model.isMuted ? "false" : "true"),
			h.DataAttribute("level", `${model.soundLevel}`),
			h.OnClick(Message.ClickedSound()),
			h.Class(
				`pixel-button sound-toggle has-tip relative flex items-center gap-1 ${model.isMuted ? "is-muted" : ""} ${focusClass}`,
			),
		],
		[
			tip(model.isMuted ? "sound off" : "sound on", h, "below"),
			icon("speaker", h),
			model.isMuted
				? icon("muted", h, 2)
				: h.span(
						[
							h.AriaHidden(true),
							h.Class("sound-bars flex items-center gap-[3px]"),
						],
						[
							h.span([h.Class("bar bar-1")], []),
							h.span([h.Class("bar bar-2")], []),
							h.span([h.Class("bar bar-3")], []),
						],
					),
		],
	);
