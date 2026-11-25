import { Option } from "effect";
import type { Update } from "foldkit";
import { UrlRequest } from "foldkit/navigation";
import { toString as urlToString } from "foldkit/url";
import type { Thing, WorldInfo } from "../../shared/api.ts";
import type { Services } from "./client.ts";
import {
	CollapseWorld,
	CopyLink,
	CopyWorld,
	CreateWorld,
	EraseThing,
	ExpireDeleteConfirm,
	ExpireToast,
	FinishCrumble,
	HoldPress,
	LoadExternal,
	LoadPreview,
	LoadWorld,
	Navigate,
	PlaceThing,
	PlayCues,
	SaveGalaxy,
	SaveIdentity,
	SetMuted,
	SetPrivacy,
	SignIn,
	SweepCrater,
} from "./command.ts";
import {
	FALL_SECONDS,
	POOF_KEEP_MS,
	RAIN_GAP_MS,
	RAIN_NOTES,
	RAIN_START_MS,
} from "./constant.ts";
import { moveCursor, pushEdit, TOOLS, tileKey, toolAfter } from "./controls.ts";
import {
	isGalaxyFull,
	markCollapsed,
	ownedWorlds,
	remember,
} from "./galaxy.ts";
import { Message, type Shortcut } from "./message.ts";
import {
	type Galaxy,
	isOwnerOf,
	type Model,
	NO_IDENTITY,
	type Tool,
	type Via,
	type Visit,
} from "./model.ts";
import { islandOf, type Tile } from "./pixel/island.ts";
import { thingSpot, tileOfThing } from "./pixel/scene.ts";
import {
	galaxyRouter,
	urlToAppRoute,
	worldIdOfRoute,
	worldRouter,
} from "./route.ts";
import {
	Cue,
	ERASER_PICK,
	liftOf,
	pickOf,
	placeNote,
	strokeNote,
} from "./sound/cue.ts";
import type { SpeakerService } from "./sound/speaker.ts";
import {
	newVisit,
	thingOnTile,
	tileUnder,
	visitedInfo,
	visitLand,
	visitOf,
	withVisit,
} from "./visit.ts";

type UpdateReturn = Update.Return<Model, Message, Services | SpeakerService>;
type Commands = NonNullable<UpdateReturn["commands"]>;

// HELPERS

/** Sounds to play. A muted page plays none. */
const cues = (model: Model, list: ReadonlyArray<Cue>): Commands =>
	model.isMuted || list.length === 0 ? [] : [PlayCues({ cues: list })];

const navigate = (url: string) => Navigate({ url });

const toast = (model: Model, text: string): UpdateReturn => ({
	model: { ...model, maybeToast: Option.some(text) },
	commands: [ExpireToast()],
});

/** Reads each living world in `worlds`, for its planet. */
export const previewCommands = (model: Model, worlds: Galaxy): Commands => {
	const pass = model.identity.pass;
	if (pass === null) return [];
	return worlds
		.filter((world) => world.collapsedAt === null)
		.map((world) => LoadPreview({ worldId: world.id, pass }));
};

export const loadVisit = (model: Model, worldId: string): Commands =>
	model.identity.pass === null
		? []
		: [LoadWorld({ worldId, pass: model.identity.pass })];

const withGalaxy = (model: Model, galaxy: Galaxy): UpdateReturn => ({
	model: { ...model, galaxy },
	commands: galaxy === model.galaxy ? [] : [SaveGalaxy({ galaxy })],
});

const knownWorldOf = (model: Model, info: WorldInfo, seenAt: number) => ({
	id: info.id,
	name: info.name,
	hue: info.hue,
	isMine: isOwnerOf(model, info),
	collapsedAt: null,
	seenAt,
	lineage: info.lineage,
});

/**
 * A world is gone. Your galaxy keeps a crater. If it was the world your
 * "mine" button goes to, that button goes to another of yours.
 */
const forgetWorld = (
	model: Model,
	worldId: string,
	at: number,
): UpdateReturn => {
	const galaxy = markCollapsed(model.galaxy, worldId, at);
	const identity =
		model.identity.worldId === worldId
			? {
					...model.identity,
					worldId: ownedWorlds(galaxy)[0]?.id ?? null,
				}
			: model.identity;
	return {
		model: { ...model, identity, galaxy },
		commands: [
			SaveGalaxy({ galaxy }),
			...(identity === model.identity ? [] : [SaveIdentity({ identity })]),
		],
	};
};

/** The world on screen crumbles. Every tab that watches it sees it fall. */
const startCrumble = (model: Model, worldId: string): UpdateReturn => ({
	model: withVisit(model, worldId, (visit) => ({
		...visit,
		status: "collapsing",
		isLive: false,
		collapseAt: model.now,
		isConfirmingDelete: false,
		copyStartedAt: null,
		stroke: null,
		press: null,
	})),
	commands: [...cues(model, [Cue.Collapse()]), FinishCrumble({ worldId })],
});

/** The galaxy is on screen. Its planets read their worlds again. */
const showGalaxy = (model: Model): UpdateReturn => ({
	model: { ...model, maybeVisit: Option.none(), isHelpOpen: false },
	commands: previewCommands(model, model.galaxy),
});

/** A world is on screen. Your own world's connection outlives the galaxy, so it reconnects only if needed. */
const showWorld = (model: Model, worldId: string): UpdateReturn => {
	if (visitOf(model, worldId) !== null) return { model };
	return {
		model: { ...model, maybeVisit: Option.some(newVisit(worldId)) },
		commands: [...loadVisit(model, worldId), ...cues(model, [Cue.Flight()])],
	};
};

/** Every slot is taken. Nothing is made, and a soft low dyad says so. */
const refuseFullGalaxy = (model: Model): UpdateReturn => {
	const shown = toast(
		{
			...model,
			isCreating: false,
			maybeVisit: Option.map(model.maybeVisit, (visit) => ({
				...visit,
				copyStartedAt: null,
			})),
		},
		"your galaxy is full",
	);
	return {
		model: shown.model,
		commands: [...(shown.commands ?? []), ...cues(model, [Cue.Refuse()])],
	};
};

/** The world opens at once from an answer that holds all of it, and its things rain in. */
const arriveAt = (
	model: Model,
	info: WorldInfo,
	at: number,
	sound: ReadonlyArray<Cue>,
): UpdateReturn => {
	const identity = { ...model.identity, worldId: info.id };
	const arrived = update(
		{
			...model,
			identity,
			isCreating: false,
			maybeVisit: Option.some(newVisit(info.id)),
		},
		Message.SucceededLoadWorld({ info, at }),
	);
	return {
		model: arrived.model,
		commands: [
			SaveIdentity({ identity }),
			navigate(worldRouter({ worldId: info.id })),
			...(arrived.commands ?? []),
			...cues(model, sound),
		],
	};
};

// MARK: Building

/** The world on screen, when you may build in it now. */
const buildable = (model: Model) => {
	const visit = Option.getOrNull(model.maybeVisit);
	const info = visitedInfo(model);
	const pass = model.identity.pass;
	if (
		visit === null ||
		info === null ||
		pass === null ||
		visit.status !== "open" ||
		visit.copyStartedAt !== null ||
		!isOwnerOf(model, info)
	) {
		return null;
	}
	return { visit, info, pass };
};

type Building = NonNullable<ReturnType<typeof buildable>>;

const thingAt = (building: Building, tile: Pick<Tile, "c" | "r">) =>
	thingOnTile(building.info.things, tile.c, tile.r);

/** Places the picked thing on a free land tile. Taken, water and pending tiles do nothing. */
const placeOn = (
	model: Model,
	building: Building,
	tile: Tile,
	kind: Exclude<Tool, "eraser">,
): UpdateReturn => {
	const key = tileKey(tile);
	if (
		tile.kind === "water" ||
		thingAt(building, tile) !== undefined ||
		building.visit.pending.includes(key)
	) {
		return { model };
	}
	return {
		model: withVisit(model, building.visit.worldId, (visit) => ({
			...visit,
			pending: [...visit.pending, key],
		})),
		commands: [
			PlaceThing({
				worldId: building.visit.worldId,
				pass: building.pass,
				kind,
				...thingSpot(tile),
				via: "do",
			}),
		],
	};
};

const eraseOn = (
	model: Model,
	building: Building,
	tile: Pick<Tile, "c" | "r">,
): UpdateReturn => {
	const thing = thingAt(building, tile);
	return thing === undefined
		? { model }
		: {
				model,
				commands: [
					EraseThing({
						worldId: building.visit.worldId,
						pass: building.pass,
						thing,
						via: "do",
					}),
				],
			};
};

/** What the picked tool does on a tile: place its thing, or erase. */
const useToolOn = (model: Model, building: Building, tile: Tile) =>
	model.tool === "eraser"
		? eraseOn(model, building, tile)
		: placeOn(model, building, tile, model.tool);

/** Sends the opposite of an edit: an erase for a placement, a placement for an erase. */
const reverse = (
	building: Building,
	edit: Visit["history"][number],
	via: Via,
) =>
	edit._tag === "Placed"
		? EraseThing({
				worldId: building.visit.worldId,
				pass: building.pass,
				thing: edit.thing,
				via,
			})
		: PlaceThing({
				worldId: building.visit.worldId,
				pass: building.pass,
				kind: edit.thing.kind,
				x: edit.thing.x,
				y: edit.thing.y,
				via,
			});

/** Sends an edit again. */
const repeat = (building: Building, edit: Visit["history"][number]) =>
	edit._tag === "Placed"
		? PlaceThing({
				worldId: building.visit.worldId,
				pass: building.pass,
				kind: edit.thing.kind,
				x: edit.thing.x,
				y: edit.thing.y,
				via: "redo",
			})
		: EraseThing({
				worldId: building.visit.worldId,
				pass: building.pass,
				thing: edit.thing,
				via: "redo",
			});

const undo = (model: Model): UpdateReturn => {
	const building = buildable(model);
	const last = building?.visit.history.at(-1);
	if (building === null || last === undefined) return { model };
	return {
		model: withVisit(model, building.visit.worldId, (visit) => ({
			...visit,
			history: visit.history.slice(0, -1),
		})),
		commands: [reverse(building, last, "undo")],
	};
};

const redo = (model: Model): UpdateReturn => {
	const building = buildable(model);
	const next = building?.visit.future.at(-1);
	if (building === null || next === undefined) return { model };
	return {
		model: withVisit(model, building.visit.worldId, (visit) => ({
			...visit,
			future: visit.future.slice(0, -1),
		})),
		commands: [repeat(building, next)],
	};
};

const selectTool = (model: Model, tool: Tool): UpdateReturn => ({
	model: { ...model, tool },
	commands: cues(model, [tool === "eraser" ? ERASER_PICK : pickOf(tool)]),
});

/** The island tile under the keyboard cursor. */
const cursorTile = (model: Model, visit: Visit): Tile | undefined => {
	const info = visitedInfo(model);
	const hover = Option.getOrNull(visit.maybeHover);
	if (info === null || hover === null) return undefined;
	return islandOf(visitLand(model, visit), info.hue).tiles.find(
		(tile) => tile.c === hover.c && tile.r === hover.r,
	);
};

// MARK: Actions shared by buttons and keys

const goBack = (model: Model): UpdateReturn => ({
	model,
	commands: [navigate(galaxyRouter())],
});

const togglePrivacy = (model: Model): UpdateReturn => {
	const visit = Option.getOrNull(model.maybeVisit);
	const info = visitedInfo(model);
	const pass = model.identity.pass;
	if (
		visit === null ||
		info === null ||
		pass === null ||
		!isOwnerOf(model, info)
	)
		return { model };
	return {
		model,
		commands: [
			SetPrivacy({ worldId: visit.worldId, pass, isPrivate: !info.isPrivate }),
		],
	};
};

/** A seed leaves the world on screen. When the copy is made, the view follows it there. */
const startCopy = (model: Model): UpdateReturn => {
	const visit = Option.getOrNull(model.maybeVisit);
	const pass = model.identity.pass;
	if (
		visit === null ||
		pass === null ||
		visit.status !== "open" ||
		Option.isNone(visit.maybeInfo) ||
		visit.copyStartedAt !== null
	) {
		return { model };
	}
	if (isGalaxyFull(model.galaxy)) return refuseFullGalaxy(model);
	return {
		model: withVisit(model, visit.worldId, (current) => ({
			...current,
			copyStartedAt: model.now,
			stroke: null,
			press: null,
		})),
		commands: [
			CopyWorld({ worldId: visit.worldId, pass }),
			...cues(model, [Cue.Seed()]),
		],
	};
};

/** A new world is born in the galaxy's empty slot. When it is made, the view flies into it. */
const startBirth = (model: Model): UpdateReturn => {
	const pass = model.identity.pass;
	if (pass === null || model.isCreating || Option.isSome(model.maybeVisit))
		return { model };
	if (isGalaxyFull(model.galaxy)) return refuseFullGalaxy(model);
	return {
		model: { ...model, isCreating: true },
		commands: [CreateWorld({ pass }), ...cues(model, [Cue.Birth()])],
	};
};

/** What a key does where you are. */
const onShortcut = (model: Model, shortcut: Shortcut): UpdateReturn => {
	if (shortcut === "help")
		return { model: { ...model, isHelpOpen: !model.isHelpOpen } };
	const visit = Option.getOrNull(model.maybeVisit);
	if (shortcut === "escape") {
		if (model.isHelpOpen) return { model: { ...model, isHelpOpen: false } };
		if (visit?.isConfirmingDelete === true) {
			return {
				model: withVisit(model, visit.worldId, (current) => ({
					...current,
					isConfirmingDelete: false,
				})),
			};
		}
		return visit === null ? { model } : goBack(model);
	}
	if (model.isHelpOpen) return { model };

	if (visit === null) {
		return shortcut === "new-world" ? startBirth(model) : { model };
	}
	switch (shortcut) {
		case "back":
			return goBack(model);
		case "privacy":
			return togglePrivacy(model);
		case "copy":
			return startCopy(model);
		case "undo":
			return undo(model);
		case "redo":
			return redo(model);
		case "new-world":
			return { model };
		case "tool-prev":
		case "tool-next": {
			if (buildable(model) === null) return { model };
			return selectTool(
				model,
				toolAfter(model.tool, shortcut === "tool-next" ? 1 : -1),
			);
		}
		case "up":
		case "down":
		case "left":
		case "right": {
			const building = buildable(model);
			if (building === null) return { model };
			const info = building.info;
			const island = islandOf(visitLand(model, visit), info.hue);
			const tile = moveCursor(
				island,
				Option.getOrNull(visit.maybeHover),
				shortcut,
			);
			if (tile === undefined) return { model };
			return {
				model: withVisit(model, visit.worldId, (current) => ({
					...current,
					maybeHover: Option.some({ c: tile.c, r: tile.r }),
				})),
			};
		}
		case "place":
		case "erase": {
			const building = buildable(model);
			const tile = cursorTile(model, visit);
			if (building === null || tile === undefined) return { model };
			return shortcut === "erase"
				? eraseOn(model, building, tile)
				: useToolOn(model, building, tile);
		}
	}
};

// UPDATE

export const update = (model: Model, message: Message): UpdateReturn =>
	Message.match<UpdateReturn>(message, {
		// Page

		ClickedLink: ({ request }) =>
			UrlRequest.match<UpdateReturn>(request, {
				Internal: ({ url }) => ({
					model,
					commands: [navigate(urlToString(url))],
				}),
				External: ({ href }) => ({ model, commands: [LoadExternal({ href })] }),
			}),

		// The URL says what is on screen. Back and forward move between the galaxy and worlds.
		ChangedUrl: ({ url }) => {
			const worldId = worldIdOfRoute(urlToAppRoute(url));
			return worldId === null ? showGalaxy(model) : showWorld(model, worldId);
		},

		CompletedNavigate: () => ({ model }),

		Resized: ({ viewport }) => ({ model: { ...model, viewport } }),

		// The scene clock. Poofs end.
		Ticked: ({ deltaTime }) => {
			const now = model.now + deltaTime;
			const visit = Option.getOrNull(model.maybeVisit);
			const withPoofs =
				visit !== null && visit.poofs.length > 0
					? withVisit(model, visit.worldId, (current) => ({
							...current,
							poofs: current.poofs.filter(({ at }) => now - at < POOF_KEEP_MS),
						}))
					: model;
			return { model: { ...withPoofs, now } };
		},

		CompletedSaveIdentity: () => ({ model }),
		CompletedSaveGalaxy: () => ({ model }),

		ChangedIdentityInOtherTab: ({ identity }) => ({
			model: { ...model, identity },
		}),

		ChangedGalaxyInOtherTab: ({ galaxy }) => ({
			model: { ...model, galaxy },
			commands: previewCommands(
				model,
				galaxy.filter(({ id }) => model.previews[id] === undefined),
			),
		}),

		ExpiredToast: () => ({ model: { ...model, maybeToast: Option.none() } }),

		Failed: ({ error }) => ({
			model: {
				...model,
				isCreating: false,
				maybeError: Option.some(error),
				maybeVisit: Option.map(model.maybeVisit, (visit) => ({
					...visit,
					copyStartedAt: null,
					pending: [],
				})),
			},
			commands: cues(model, [Cue.Refuse()]),
		}),

		// Sound

		InteractedWithPage: () => ({ model: { ...model, hasInteracted: true } }),
		AcquiredSpeaker: () => ({ model: { ...model, isSpeakerReady: true } }),
		ReleasedSpeaker: () => ({
			model: { ...model, isSpeakerReady: false, soundLevel: 0 },
		}),
		// Sound is optional, so the page works on without it.
		FailedAcquireSpeaker: () => ({ model }),

		ClickedSound: () => {
			const next = { ...model, isMuted: !model.isMuted, soundLevel: 0 };
			return {
				model: next,
				commands: [
					SetMuted({ isMuted: next.isMuted }),
					...cues(next, [Cue.Clear()]),
				],
			};
		},

		CompletedSetMuted: () => ({ model }),
		CompletedPlayCues: () => ({ model }),
		MeasuredSoundLevel: ({ level }) => ({
			model: { ...model, soundLevel: level },
		}),

		// Keys

		PressedShortcut: ({ shortcut }) => onShortcut(model, shortcut),

		PressedToolKey: ({ index }) => {
			const tool = TOOLS[index - 1];
			if (tool === undefined || model.isHelpOpen || buildable(model) === null)
				return { model };
			return selectTool(model, tool);
		},

		ClickedHelp: () => ({ model: { ...model, isHelpOpen: !model.isHelpOpen } }),

		// Identity

		// A new visitor starts with an empty galaxy, and keeps watching the world they came for.
		SucceededSignIn: ({ user, pass }) => {
			const identity = { user, pass, worldId: null };
			const next = { ...model, identity };
			const visit = Option.getOrNull(model.maybeVisit);
			return {
				model: next,
				commands: [
					SaveIdentity({ identity }),
					...(visit === null ? [] : loadVisit(next, visit.worldId)),
				],
			};
		},

		// The server no longer knows this pass. Start over as a new visitor.
		ExpiredPass: () => ({
			model: { ...model, identity: NO_IDENTITY, isCreating: false },
			commands: [SaveIdentity({ identity: NO_IDENTITY }), SignIn()],
		}),

		// Galaxy

		ClickedNewWorld: () => startBirth(model),

		SucceededCreateWorld: ({ info, at }) =>
			arriveAt(model, info, at, [Cue.Flight()]),

		RefusedFullGalaxy: () => refuseFullGalaxy(model),

		ClickedPlanet: ({ worldId }) => ({
			model,
			commands: [navigate(worldRouter({ worldId }))],
		}),

		// A thing placed in another tab plays its note here too, softly.
		SucceededLoadPreview: ({ worldId, preview, maybeLook }) => {
			const before = model.previews[worldId];
			const fresh =
				Array.isArray(before) &&
				Array.isArray(preview) &&
				Option.isNone(model.maybeVisit)
					? preview.filter((thing) => !before.some(({ id }) => id === thing.id))
					: [];
			// The planet takes the world's own name and color from its answer.
			const known = model.galaxy.find(({ id }) => id === worldId);
			const look = Option.getOrNull(maybeLook);
			const galaxy =
				known !== undefined &&
				look !== null &&
				(known.name !== look.name || known.hue !== look.hue)
					? model.galaxy.map((world) =>
							world.id === worldId ? { ...world, ...look } : world,
						)
					: model.galaxy;
			const saved = withGalaxy(
				{ ...model, previews: { ...model.previews, [worldId]: preview } },
				galaxy,
			);
			return {
				model: saved.model,
				commands: [
					...(saved.commands ?? []),
					...cues(
						model,
						fresh
							.slice(0, 1)
							.map((thing) =>
								placeNote(thing.kind, model.melody, { velocity: 0.3 }),
							),
					),
				],
			};
		},

		MissedPreview: ({ worldId, at }) => {
			const known = model.galaxy.find(({ id }) => id === worldId);
			if (known === undefined || known.collapsedAt !== null) return { model };
			const forgotten = forgetWorld(model, worldId, at);
			return {
				model: forgotten.model,
				commands: [
					...(forgotten.commands ?? []),
					...cues(model, [Cue.Lift({ step: 2 })]),
				],
			};
		},

		FailedLoadPreview: () => ({ model }),

		// You clear a crater from your galaxy. It is swept away, then forgotten.
		ClickedClearCrater: ({ worldId }) => {
			const known = model.galaxy.find(({ id }) => id === worldId);
			if (
				known === undefined ||
				known.collapsedAt === null ||
				model.sweeping.includes(worldId)
			) {
				return { model };
			}
			return {
				model: { ...model, sweeping: [...model.sweeping, worldId] },
				commands: [SweepCrater({ worldId }), ...cues(model, [Cue.Sweep()])],
			};
		},

		SweptCrater: ({ worldId }) => {
			const galaxy = model.galaxy.filter(({ id }) => id !== worldId);
			const { [worldId]: _gone, ...previews } = model.previews;
			return {
				model: {
					...model,
					galaxy,
					previews,
					sweeping: model.sweeping.filter((id) => id !== worldId),
				},
				commands: [SaveGalaxy({ galaxy })],
			};
		},

		// World

		ClickedBack: () => goBack(model),

		ClickedShare: () => {
			const visit = Option.getOrNull(model.maybeVisit);
			if (visit === null) return { model };
			return {
				model,
				commands: [
					CopyLink({ worldId: visit.worldId }),
					...cues(model, [Cue.Clear()]),
				],
			};
		},

		CopiedLink: ({ text }) => toast(model, text),

		// The pointer moves over the island. A stroke places or erases on each new tile it crosses.
		PointedAtIsland: ({ x, y }) => {
			const visit = Option.getOrNull(model.maybeVisit);
			if (visit === null) return { model };
			const tile = tileUnder(model, x, y);
			const isSameTile =
				tile !== null &&
				visit.press !== null &&
				visit.press.c === tile.c &&
				visit.press.r === tile.r;
			const hovered = withVisit(model, visit.worldId, (current) => ({
				...current,
				maybeHover:
					tile === null
						? current.maybeHover
						: Option.some({ c: tile.c, r: tile.r }),
				press: isSameTile ? current.press : null,
			}));
			const stroke = visit.stroke;
			const building = buildable(hovered);
			if (stroke === null || tile === null || building === null)
				return { model: hovered };
			const key = tileKey(tile);
			if (stroke.visited.includes(key)) return { model: hovered };
			const marked = withVisit(hovered, visit.worldId, (current) => ({
				...current,
				stroke:
					current.stroke === null
						? null
						: { ...current.stroke, visited: [...current.stroke.visited, key] },
			}));
			if (stroke.mode === "erase") return eraseOn(marked, building, tile);
			return stroke.tool === "eraser"
				? { model: marked }
				: placeOn(marked, building, tile, stroke.tool);
		},

		// A press starts a stroke. On a taken tile it may also become a long press, which erases.
		PressedIsland: ({ x, y, button, isShift }) => {
			const building = buildable(model);
			const tile = tileUnder(model, x, y);
			if (building === null || tile === null) return { model };
			const isErasing = button === 2 || isShift || model.tool === "eraser";
			const key = tileKey(tile);
			const taken = thingAt(building, tile);
			const pressId = building.visit.presses + 1;
			const isLongPress = !isErasing && taken !== undefined;
			const started = withVisit(model, building.visit.worldId, (visit) => ({
				...visit,
				maybeHover: Option.some({ c: tile.c, r: tile.r }),
				stroke: {
					mode: isErasing ? "erase" : "place",
					tool: model.tool,
					visited: [key],
					notes: 0,
				},
				presses: pressId,
				press: isLongPress ? { id: pressId, c: tile.c, r: tile.r } : null,
			}));
			if (isLongPress)
				return { model: started, commands: [HoldPress({ id: pressId })] };
			return isErasing
				? eraseOn(started, building, tile)
				: useToolOn(started, building, tile);
		},

		ReleasedPointer: () => {
			const visit = Option.getOrNull(model.maybeVisit);
			if (visit === null || (visit.stroke === null && visit.press === null))
				return { model };
			return {
				model: withVisit(model, visit.worldId, (current) => ({
					...current,
					stroke: null,
					press: null,
				})),
			};
		},

		// Held long enough on a thing: it is erased, as a long press on a touch screen.
		HeldPress: ({ id }) => {
			const building = buildable(model);
			const press = building?.visit.press;
			if (
				building === null ||
				press === null ||
				press === undefined ||
				press.id !== id
			)
				return { model };
			const released = withVisit(model, building.visit.worldId, (visit) => ({
				...visit,
				press: null,
				stroke: null,
			}));
			return eraseOn(released, building, press);
		},

		BlockedMenu: () => ({ model }),

		ClickedUndo: () => undo(model),

		// Your own edits go into the history. Undoing one moves it to redo, and the other way.
		SucceededPlace: ({ worldId, thing, via }) => ({
			model: withVisit(model, worldId, (visit) => {
				const key = tileKey(tileOfThing(thing));
				const pending = visit.pending.filter((each) => each !== key);
				const edit = { _tag: "Placed" as const, thing };
				if (via === "undo")
					return {
						...visit,
						pending,
						future: pushEdit(visit.future, { _tag: "Erased", thing }),
					};
				return {
					...visit,
					pending,
					history: pushEdit(visit.history, edit),
					future: via === "do" ? [] : visit.future,
				};
			}),
		}),

		SucceededErase: ({ worldId, thing, via }) => ({
			model: withVisit(model, worldId, (visit) => {
				if (via === "undo")
					return {
						...visit,
						future: pushEdit(visit.future, { _tag: "Placed", thing }),
					};
				return {
					...visit,
					history: pushEdit(visit.history, { _tag: "Erased", thing }),
					future: via === "do" ? [] : visit.future,
				};
			}),
		}),

		SelectedTool: ({ tool }) => selectTool(model, tool),

		ClickedPrivacy: () => togglePrivacy(model),

		// The first press asks "sure?". The second, within a moment, deletes.
		ClickedDelete: () => {
			const visit = Option.getOrNull(model.maybeVisit);
			const pass = model.identity.pass;
			if (visit === null || pass === null || visit.status !== "open") {
				return { model };
			}
			if (!visit.isConfirmingDelete) {
				return {
					model: withVisit(model, visit.worldId, (current) => ({
						...current,
						isConfirmingDelete: true,
					})),
					commands: [ExpireDeleteConfirm(), ...cues(model, [Cue.Refuse()])],
				};
			}
			const crumble = startCrumble(model, visit.worldId);
			return {
				model: crumble.model,
				commands: [
					CollapseWorld({ worldId: visit.worldId, pass }),
					...(crumble.commands ?? []),
				],
			};
		},

		ExpiredDeleteConfirm: () => {
			const visit = Option.getOrNull(model.maybeVisit);
			if (visit === null) return { model };
			return {
				model: withVisit(model, visit.worldId, (current) => ({
					...current,
					isConfirmingDelete: false,
				})),
			};
		},

		// The island has fallen. Back to the galaxy, where a crater is left.
		FinishedCrumble: ({ worldId, at }) => {
			const forgotten = forgetWorld(model, worldId, at);
			const isOnScreen = visitOf(model, worldId) !== null;
			return {
				model: isOnScreen
					? { ...forgotten.model, maybeVisit: Option.none() }
					: forgotten.model,
				commands: [
					...(forgotten.commands ?? []),
					...(isOnScreen ? [navigate(galaxyRouter())] : []),
				],
			};
		},

		ClickedCopy: () => startCopy(model),

		// The copy is yours. It opens at once from the answer, and its things rain in.
		SucceededCopyWorld: ({ info, at }) =>
			arriveAt(model, info, at, [Cue.Sprout(), Cue.Flight()]),

		// Things this tab has not seen yet fall in. On arrival they rain in one by one.
		SucceededLoadWorld: ({ info, at }) => {
			const visit = visitOf(model, info.id);
			if (visit === null || visit.status === "collapsing") return { model };
			const seen = new Set(visit.drops.map(({ id }) => id));
			const fresh = info.things.filter(({ id }) => !seen.has(id));
			const rainAt = (index: number) => RAIN_START_MS + index * RAIN_GAP_MS;
			const drops = fresh.map(({ id }, index) => ({
				id,
				at: model.now + rainAt(index),
			}));
			const notes = fresh.slice(0, RAIN_NOTES).map((thing, index) =>
				placeNote(thing.kind, model.melody + index, {
					delay: rainAt(index) / 1000 + FALL_SECONDS,
					velocity: index > 5 ? 0.3 : 0.5,
				}),
			);
			const galaxy = remember(model.galaxy, knownWorldOf(model, info, at));
			const next = withVisit(
				{ ...model, galaxy, melody: model.melody + notes.length },
				info.id,
				(current) => ({
					...current,
					status: "open",
					maybeInfo: Option.some(info),
					drops: [...current.drops, ...drops],
				}),
			);
			return {
				model: {
					...next,
					previews: { ...next.previews, [info.id]: info.things },
				},
				commands: [SaveGalaxy({ galaxy }), ...cues(model, notes)],
			};
		},

		FoundWorldPrivate: ({ worldId }) => {
			const visit = visitOf(model, worldId);
			const isNew = visit !== null && visit.status !== "private";
			return {
				model: withVisit(model, worldId, (current) => ({
					...current,
					status: "private",
					copyStartedAt: null,
				})),
				commands: isNew ? cues(model, [Cue.Fog()]) : [],
			};
		},

		// The world on screen no longer exists, even behind fog: it crumbles and
		// leaves a crater in your galaxy.
		FoundWorldGone: ({ worldId }) => {
			const visit = visitOf(model, worldId);
			if (visit === null || visit.status === "collapsing") return { model };
			return startCrumble(model, worldId);
		},

		CompletedWorldChange: () => ({ model }),

		// Live world

		// Changes sent while the connection was down are lost, so read again.
		OpenedWorld: ({ worldId }) => ({
			model: withVisit(model, worldId, (visit) => ({ ...visit, isLive: true })),
			commands: loadVisit(model, worldId),
		}),

		// A thing lands. Its note is the next of the walk, or of the stroke that placed it.
		ArrivedThing: ({ worldId, thing }) => {
			const visit = Option.getOrNull(model.maybeVisit);
			// In the galaxy, your own world's planet shows the thing and plays it softly.
			if (visit === null) {
				const before = model.previews[worldId];
				const things = Array.isArray(before) ? before : [];
				return {
					model: {
						...model,
						melody: model.melody + 1,
						previews: {
							...model.previews,
							[worldId]: [...things.filter(({ id }) => id !== thing.id), thing],
						},
					},
					commands: cues(model, [
						placeNote(thing.kind, model.melody, { velocity: 0.3 }),
					]),
				};
			}
			const isNew =
				visit.worldId === worldId &&
				!visit.drops.some(({ id }) => id === thing.id);
			const stroke = visit.stroke;
			const isStroke =
				stroke !== null &&
				stroke.mode === "place" &&
				stroke.tool === thing.kind;
			const note = isStroke
				? strokeNote(thing.kind, stroke.notes, FALL_SECONDS)
				: placeNote(thing.kind, model.melody, { delay: FALL_SECONDS });
			const landed = withVisit(
				{
					...model,
					melody: isNew && !isStroke ? model.melody + 1 : model.melody,
				},
				worldId,
				(current) => ({
					...current,
					maybeInfo: Option.map(current.maybeInfo, (info) =>
						info.things.some(({ id }) => id === thing.id)
							? info
							: { ...info, things: [...info.things, thing] },
					),
					drops: isNew
						? [...current.drops, { id: thing.id, at: model.now }]
						: current.drops,
					stroke:
						isNew && isStroke && current.stroke !== null
							? { ...current.stroke, notes: current.stroke.notes + 1 }
							: current.stroke,
				}),
			);
			// The note plays when the thing lands, in every tab that watches.
			return {
				model: landed,
				commands: isNew ? cues(model, [note]) : [],
			};
		},

		// A thing goes poof in every tab that watches.
		ErasedThing: ({ worldId, id }) => {
			const before = model.previews[worldId];
			const previews = Array.isArray(before)
				? {
						...model.previews,
						[worldId]: before.filter((thing) => thing.id !== id),
					}
				: model.previews;
			const visit = visitOf(model, worldId);
			const erased: Thing | undefined = visitedInfo(model)?.things.find(
				(thing) => thing.id === id,
			);
			if (visit === null || erased === undefined) {
				// In the galaxy, your own planet loses the thing with a soft lift.
				const gone = Array.isArray(before)
					? before.find((thing) => thing.id === id)
					: undefined;
				const isInGalaxy = Option.isNone(model.maybeVisit);
				return {
					model: { ...model, previews },
					commands:
						isInGalaxy && gone !== undefined
							? cues(model, [liftOf(gone.kind)])
							: [],
				};
			}
			return {
				model: withVisit({ ...model, previews }, worldId, (current) => ({
					...current,
					maybeInfo: Option.map(current.maybeInfo, (info) => ({
						...info,
						things: info.things.filter((thing) => thing.id !== id),
					})),
					poofs: [...current.poofs, { thing: erased, at: model.now }],
				})),
				commands: cues(model, [liftOf(erased.kind)]),
			};
		},

		ChangedPrivacy: ({ worldId, isPrivate }) => {
			const info = visitedInfo(model);
			const isOwner = info !== null && isOwnerOf(model, info);
			return {
				model: withVisit(model, worldId, (visit) => ({
					...visit,
					status:
						isPrivate && !isOwner && visit.status !== "collapsing"
							? "private"
							: visit.status,
					maybeInfo: Option.map(visit.maybeInfo, (known) => ({
						...known,
						isPrivate,
					})),
				})),
				commands: cues(model, [isPrivate ? Cue.Fog() : Cue.Clear()]),
			};
		},

		// The world told everyone watching that it is going: deleted or expired.
		HeardCollapse: ({ worldId, at }) => {
			const visit = visitOf(model, worldId);
			if (visit !== null) {
				return visit.status === "collapsing"
					? { model }
					: startCrumble(model, worldId);
			}
			if (Option.isSome(model.maybeVisit)) return { model };
			const forgotten = forgetWorld(model, worldId, at);
			return {
				model: forgotten.model,
				commands: [
					...(forgotten.commands ?? []),
					...cues(model, [Cue.Lift({ step: 2 })]),
				],
			};
		},

		RefusedVisit: ({ worldId }) => {
			const visit = visitOf(model, worldId);
			const isNew = visit !== null && visit.status === "open";
			return {
				model: withVisit(model, worldId, (current) =>
					current.status === "collapsing"
						? current
						: { ...current, status: "private", isLive: false },
				),
				commands: isNew ? cues(model, [Cue.Fog()]) : [],
			};
		},

		LostWorld: ({ worldId }) => ({
			model: withVisit(model, worldId, (visit) => ({
				...visit,
				isLive: false,
			})),
			commands: loadVisit(model, worldId),
		}),
	});
