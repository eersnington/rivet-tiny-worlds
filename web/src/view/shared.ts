import type { Html } from "@effect/ui/html";
import { Message } from "../message.ts";
import type { Model } from "../model.ts";
import { type IconName, iconStyle } from "../pixel/icons.ts";

export type H = Html.H<Message>;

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

export const Icon = (h: H, name: IconName, scale = 3) =>
	h.span
		.attr("aria-hidden", "true")
		.class("pixel-icon")
		.style(iconStyle(name, scale));

/**
 * A tooltip in the pixel style. Put it inside an element with the
 * `has-tip` class: it shows while that element is pointed at or focused.
 * `below` hangs it under the element instead of over it.
 */
export const Tip = (
	h: H,
	text: string,
	place: "above" | "below" = "above",
) =>
	h.span
		.attr("role", "tooltip")
		.class(`pixel-tip pixel-font is-${place}`)
		.children(text);

/** A small key hint on a button, for keyboards. Touch screens hide it. */
export const KeyHint = (h: H, key: string) =>
	h.span.attr("aria-hidden", "true").class("key-hint pixel-font").children(key);

/** A pixel button: lifts on hover, sinks when pressed. `hint` shows its key. */
export const PixelButton = (
	h: H,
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
	h.button
		.attrs({
			type: "button",
			id: options.id,
			"aria-label": options.label,
			"aria-pressed":
				options.isPressed === undefined
					? undefined
					: options.isPressed
						? "true"
						: "false",
			"aria-keyshortcuts": options.hint,
		})
		.on("click", options.onClick)
		.class(
			"pixel-button pixel-font relative flex items-center gap-2 text-[16px]",
			options.className,
			focusClass,
		)
		.children(
			options.icon !== undefined && Icon(h, options.icon),
			options.showLabel !== "never" &&
				h.span
					.class(options.showLabel === "wide" && "hidden sm:inline")
					.children(options.label),
			options.hint !== undefined && KeyHint(h, options.hint),
		);

/** The mute switch. Its bars show the level of what is playing. */
export const SoundToggle = (h: H, model: Model) =>
	h.button
		.attrs({
			type: "button",
			id: "sound-toggle",
			"aria-label": model.isMuted ? "sound off" : "sound on",
			"aria-pressed": model.isMuted ? "false" : "true",
			"data-level": `${model.soundLevel}`,
		})
		.on("click", Message.ClickedSound())
		.class(
			"pixel-button sound-toggle has-tip relative flex items-center gap-1",
			model.isMuted && "is-muted",
			focusClass,
		)
		.children(
			Tip(h, model.isMuted ? "sound off" : "sound on", "below"),
			Icon(h, "speaker"),
			model.isMuted
				? Icon(h, "muted", 2)
				: h.span
						.attr("aria-hidden", "true")
						.class("sound-bars flex items-center gap-[3px]")
						.children(
							h.span.class("bar bar-1"),
							h.span.class("bar bar-2"),
							h.span.class("bar bar-3"),
						),
		);
