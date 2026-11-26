# Tiny Worlds

![Making a world, building on it with the keyboard, and a second browser copying it](media/demo.gif)

Grow tiny pixel islands, share them by link, and copy anyone's. Every island is its own Rivet Actor with its own SQLite database, written with `@rivetkit/effect` and an [Effect UI](https://ui.effect.website) frontend.

## What it shows

- **A database per world:** each island is a `World` actor with its own SQLite. There is no shared table or global list.
- **Live edits:** every tab on a world sees things land and vanish, through actor events.
- **Private worlds:** `canSubscribe` lets only the owner watch a private world, so visitors see fog.
- **Copies:** "make it yours" forks the actor, SQLite included. `onFork` sets the new owner, and `forkChain` draws the trail back to the source.
- **Cleanup:** an empty world destroys itself after an hour through its own `schedule`. Deleting a world leaves a crater.
- **A cap per user:** an `Owner` actor holds each user's 8 world slots, claimed in one SQL statement.

<p>
  <img src="media/world.png" width="49%" alt="An island with trees, houses and flowers, and a ghost of the picked thing on the hovered tile">
  <img src="media/galaxy.png" width="49%" alt="The galaxy: your worlds, a copy with a trail to its source's crater, and an empty slot">
</p>

## Controls

`1`–`7` pick · click or Space place · drag paint · right-click or `X` erase · arrows move · `Z` undo · `N` new world · `C` copy · `P` private · `G` galaxy · `?` all keys

## Run

```sh
pnpm install
pnpm dev   # http://localhost:8132
```

`pnpm test` runs end-to-end tests against a real local engine.

On `localhost`, or with `?devtools` in the URL, the page shows the Effect UI devtools overlay. For agents, run `pnpm dev:web` beside `pnpm dev` (it serves http://localhost:8134 and proxies the API to 8132), and point an agent's MCP client at `http://127.0.0.1:4774/mcp`.

## Deploy

The `Dockerfile` builds a runner image for Rivet Cloud. Set `PUBLIC_RIVET_ENDPOINT`, `PUBLIC_RIVET_NAMESPACE`, and the secrets `RIVET_ADMIN_TOKEN` and `PASS_SECRET`. The cluster sets the rest.

## Layout

```
shared/        contracts: World actor and HttpApi
server/        World and Owner actors, HTTP API, passes
web/src/       Effect UI app: model, update, commands, subscriptions, views
web/src/pixel/ palette, sprites, island generator
web/src/sound/ one instrument in C major pentatonic (Tone.js)
test/          end-to-end tests
```

`rivetkit-effect-3.1.2-rc.7.tgz` is a prerelease of `@rivetkit/effect` with the fork API.

`@effect/ui` is in public preview and not on npm yet. `package.json` pins a [pkg.pr.new](https://pkg.pr.new/~/Effect-TS/ui) snapshot of one commit (`87a704b`), so `pnpm install` needs network access.
