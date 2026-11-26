import { Canvas, type Html } from "@effect/ui/html";
import { Option } from "effect";
import type { Thing } from "../../../shared/api.ts";
import { Message } from "../message.ts";
import {
	type Drop,
	isOwnerOf,
	type Model,
	type Tool,
	type Visit,
} from "../model.ts";
import { ART_H, ART_W, islandOf } from "../pixel/island.ts";
import {
	cueTile,
	DROP_MS,
	islandScene,
	type SceneThing,
	spriteScene,
} from "../pixel/scene.ts";
import { visitLand } from "../visit.ts";
import { TOOLS, tileKey } from "../controls.ts";
import { isGalaxyFull } from "../galaxy.ts";
import { thingOnTile } from "../visit.ts";
import {
	focusClass,
	type H,
	Icon,
	KeyHint,
	PixelButton,
	SoundToggle,
	shortId,
	Tip,
} from "./shared.ts";

const HEADER_H = 64;

/** The bottom bar's height: the palette, or the visitor's choices. */
const footerHeight = (model: Model) => (model.viewport.width < 480 ? 92 : 112);

const sceneThings = (
	things: ReadonlyArray<Thing>,
	drops: ReadonlyArray<Drop>,
): ReadonlyArray<SceneThing> =>
	things.map((thing) => ({
		thing,
		droppedAt:
			drops.find(({ id }) => id === thing.id)?.at ?? Number.NEGATIVE_INFINITY,
	}));

/** A pointer on the island, in whole art pixels. */
const artPoint = ({ x, y }: Html.PointerPayload) => ({
	x: Math.floor(x),
	y: Math.floor(y),
});

export const WorldView = (h: H, model: Model, visit: Visit) => {
	const info = Option.getOrNull(visit.maybeInfo);
	const planet = model.galaxy.find(({ id }) => id === visit.worldId);
	const hue = info?.hue ?? planet?.hue ?? 0;
	const isOwner = info !== null && isOwnerOf(model, info);
	const canBuild = isOwner && visit.status === "open";
	const land = visitLand(model, visit);
	const island = islandOf(land, hue);
	// The island takes the room between the bars, at a whole-number scale.
	const roomW = model.viewport.width - 16;
	const roomH = model.viewport.height - HEADER_H - footerHeight(model) - 8;
	const scale = Math.max(1, Math.floor(Math.min(roomW / ART_W, roomH / ART_H)));
	const hover = Option.getOrNull(
		Option.flatMap(visit.maybeHover, (point) =>
			Option.fromNullishOr(
				island.tiles.find((tile) => tile.c === point.c && tile.r === point.r),
			),
		),
	);
	const isFogged = visit.status === "private";
	const things =
		info === null || isFogged ? [] : sceneThings(info.things, visit.drops);
	const isSettling = visit.drops.some(
		({ at }) => model.now - at < DROP_MS + 400,
	);
	// The first-visit cue: until the first thing lands, a ghost tree shows where to tap.
	const cue =
		canBuild && info !== null && info.things.length === 0
			? cueTile(island, info.things)
			: undefined;
	const name = (info?.name ?? planet?.name ?? "").toLowerCase();
	const isPrivate = info?.isPrivate ?? false;
	const isSeeding = visit.copyStartedAt !== null;
	const isFull = isGalaxyFull(model.galaxy);
	// What the tile under the cursor would do with the picked tool.
	const target =
		hover === null || info === null
			? undefined
			: thingOnTile(info.things, hover.c, hover.r);
	const isPending = hover !== null && visit.pending.includes(tileKey(hover));
	const cursor =
		hover === null || !canBuild
			? undefined
			: model.tool === "eraser"
				? target === undefined
					? undefined
					: ("erase" as const)
				: hover.kind === "water" || target !== undefined || isPending
					? ("blocked" as const)
					: ("place" as const);
	// Owners copy from the header. Visitors get the bigger button in their bar.
	const canCopy = visit.status === "open" && info !== null;
	const parentId = info?.lineage.at(-1) ?? null;

	const islandCanvas = Canvas.view(h, {
		width: ART_W,
		height: ART_H,
		shapes: islandScene({
			worldId: land,
			hue,
			things,
			now: model.now,
			isAnimated: true,
			hover: canBuild ? (hover ?? undefined) : undefined,
			cursor,
			ghost: model.tool === "eraser" ? undefined : model.tool,
			poofs: visit.poofs,
			fog: isFogged ? "full" : isPrivate && isOwner ? "wisps" : undefined,
			crumbleAge:
				visit.status === "collapsing"
					? model.now - visit.collapseAt
					: undefined,
			cue,
			seedAge:
				visit.copyStartedAt === null
					? undefined
					: model.now - visit.copyStartedAt,
		}),
		// Presses, drags and releases only matter on a world you may build in.
		// A press captures the pointer, so a drag released off the island still ends.
		...(canBuild
			? {
					onPointerDown: (pointer: Html.PointerPayload) =>
						Message.PressedIsland({
							...artPoint(pointer),
							button: pointer.button,
							isShift: pointer.shift,
						}),
					onPointerMove: (pointer: Html.PointerPayload) =>
						Message.PointedAtIsland(artPoint(pointer)),
					onPointerUp: Message.ReleasedPointer(),
				}
			: {}),
	}).class("pixel-canvas world-canvas");

	return h.main
		.key(`world-${visit.worldId}`)
		.attrs({
			id: "world",
			"data-status": visit.status,
			"data-role": isOwner ? "owner" : "visitor",
			"data-settling": isSettling ? "yes" : "no",
			"data-cue": cue === undefined ? "no" : "yes",
		})
		.class("relative z-10 flex h-dvh flex-col overflow-hidden")
		.children(
			h.header
				.class("flex shrink-0 items-center justify-between gap-2 px-3 sm:px-8")
				.style({ height: `${HEADER_H}px` })
				.children(
					PixelButton(h, {
						id: "back",
						label: "back",
						hint: "G",
						onClick: Message.ClickedBack(),
						icon: "back",
						showLabel: "wide",
					}),
					h.div.class("min-w-0 flex-1 text-center").children(
						h.h1
							.class("pixel-font truncate text-[16px] sm:text-[24px]")
							.children(name),
						parentId === null
							? h.p
									.class(
										"pixel-font truncate text-[8px] text-dim sm:text-[16px]",
									)
									.children(
										`actor ${shortId(visit.worldId)} · own sqlite${info === null ? "" : ` v${info.schemaVersion}`}`,
									)
							: h.button
									.attrs({ type: "button", id: "grown-from" })
									.on("click", Message.ClickedPlanet({ worldId: parentId }))
									.class(
										"grown-from has-tip relative pixel-font mx-auto flex max-w-full items-center gap-1 text-[8px] text-dim sm:text-[16px]",
										focusClass,
									)
									.children(
										Tip(
											h,
											`actor ${shortId(visit.worldId)} · own sqlite v${info?.schemaVersion ?? ""}`,
											"below",
										),
										Icon(h, "seed", 2),
										h.span
											.class("truncate")
											.children(
												h.span.class("hidden sm:inline").children("grown "),
												`from ${(info?.parentName ?? "").toLowerCase()}`,
											),
									),
					),
					h.div.class("flex items-center gap-2").children(
						PixelButton(h, {
							id: "share",
							label: "share",
							onClick: Message.ClickedShare(),
							icon: "share",
							showLabel: "wide",
						}),
						isOwner &&
							canCopy &&
							PixelButton(h, {
								id: "copy",
								label: isFull ? "full" : "copy",
								hint: "C",
								onClick: Message.ClickedCopy(),
								icon: "seed",
								showLabel: "wide",
								isPressed: isSeeding,
								className: isFull ? "is-full" : isSeeding ? "is-on" : "",
							}),
						isOwner &&
							PixelButton(h, {
								id: "privacy",
								label: isPrivate ? "private" : "public",
								hint: "P",
								onClick: Message.ClickedPrivacy(),
								icon: isPrivate ? "lock" : "unlock",
								showLabel: "wide",
								isPressed: isPrivate,
								className: isPrivate ? "is-on" : "",
							}),
						isOwner &&
							PixelButton(h, {
								id: "delete",
								label: visit.isConfirmingDelete ? "sure?" : "delete",
								onClick: Message.ClickedDelete(),
								icon: "trash",
								showLabel: visit.isConfirmingDelete ? "always" : "wide",
								className: visit.isConfirmingDelete ? "is-danger" : "",
							}),
						PixelButton(h, {
							id: "keys-button",
							label: "keys",
							onClick: Message.ClickedHelp(),
							icon: "help",
							showLabel: "never",
							className: "hidden sm:flex",
						}),
						SoundToggle(h, model),
					),
				),

			h.div.class("flex min-h-0 flex-1 items-center justify-center").children(
				h.div
					.class(
						"island-stage",
						canBuild && "is-buildable",
						isSeeding && "is-seeding",
					)
					.style({
						width: `${ART_W * scale}px`,
						height: `${ART_H * scale}px`,
						"--px": `${scale}px`,
					})
					.children(
						// The island shows no context menu, so a right press can erase.
						canBuild
							? islandCanvas.on("contextmenu", Message.BlockedMenu(), {
									preventDefault: true,
								})
							: islandCanvas,
					),
			),

			h.footer
				.class("flex shrink-0 items-start justify-center")
				.style({ height: `${footerHeight(model)}px` })
				.children(
					canBuild
						? PaletteView(
								h,
								model.tool,
								cue !== undefined,
								visit.history.length > 0,
							)
						: VisitorBar(h, model, visit, isFull),
				),
		);
};

/** On someone else's world: you can watch, go back, or go to your own. */
const VisitorBar = (h: H, model: Model, visit: Visit, isFull: boolean) => {
	const word =
		visit.status === "private"
			? "private"
			: visit.status === "collapsing"
				? "falling"
				: "watching";
	const ownWorldId = model.identity.worldId;
	return h.div
		.id("visitor-bar")
		.class("flex items-center gap-3 pt-4")
		.children(
			h.span
				.id("visiting")
				.class(
					"pixel-box pixel-font flex items-center gap-2 px-3 py-2 text-[16px]",
				)
				.children(
					Icon(h, visit.status === "private" ? "lock" : "eye"),
					word,
					h.span
						.attr("aria-hidden", "true")
						.class("live-square", visit.isLive && "is-live"),
				),
			visit.status === "open" &&
				Option.isSome(visit.maybeInfo) &&
				PixelButton(h, {
					id: "copy",
					label: isFull ? "galaxy full" : "make it yours",
					onClick: Message.ClickedCopy(),
					icon: "seed",
					hint: "C",
					isPressed: visit.copyStartedAt !== null,
					className: `whitespace-nowrap ${isFull ? "is-full" : visit.copyStartedAt === null ? "copy-cta" : "is-on"}`,
				}),
			ownWorldId !== null &&
				ownWorldId !== visit.worldId &&
				PixelButton(h, {
					id: "go-home",
					label: "mine",
					onClick: Message.ClickedPlanet({ worldId: ownWorldId }),
					icon: "home",
					showLabel: "wide",
				}),
		);
};

/** The things to place, with their keys, then the eraser and undo. */
const PaletteView = (
	h: H,
	selected: Tool,
	hasCue: boolean,
	canUndo: boolean,
) =>
	h.nav
		.attrs({ id: "palette", "aria-label": "things" })
		.class("flex gap-1 pt-3 sm:gap-3")
		.children(
			TOOLS.map((tool, index) => {
				const sprite = spriteScene(tool);
				const isSelected = tool === selected;
				const key = `${index + 1}`;
				return h.button
					.attrs({
						type: "button",
						"data-kind": tool,
						"aria-label": tool,
						"aria-keyshortcuts": key,
						"aria-pressed": isSelected ? "true" : "false",
					})
					.on("click", Message.SelectedTool({ tool }))
					.style({ "--w": `${sprite.width}`, "--h": `${sprite.height}` })
					.class(
						"palette-slot relative",
						tool === "eraser" && "palette-eraser",
						isSelected && "is-selected",
						hasCue && isSelected && "cue-bounce",
						focusClass,
					)
					.children(
						Canvas.view(h, {
							width: sprite.width,
							height: sprite.height,
							shapes: sprite.shapes,
						}).class("pixel-canvas palette-sprite"),
						KeyHint(h, key),
					);
			}),
			h.button
				.attrs({ type: "button", id: "undo", "aria-label": "undo", "aria-keyshortcuts": "Z" })
				.disabled(!canUndo)
				.on("click", Message.ClickedUndo())
				.class("palette-slot palette-undo relative", focusClass)
				.children(Icon(h, "undo", 4), KeyHint(h, "Z")),
		);
