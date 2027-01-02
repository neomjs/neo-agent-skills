---
id: app_orientation
order: 901
repos: neo-app-workspace
audiences: app
---
## §orientation
**The workspace.** Each app lives under `apps/<name>/`. `app.mjs` starts it with `Neo.app({mainView})`,
`view/` holds its classes, and `neo-config.json` is its engine configuration. `npm run server-start`
serves the workspace at `http://localhost:8080` (or `$PORT`, else the next free port, which the
terminal prints) and opens it in a browser; `npm run server-start -- --no-open` serves it without one.
An app runs at `/apps/<name>/index.html`. `npm run build-themes` copies `resources/css/`. The
engine packages require Node 24 or later.

**Workspace stewardship.** Within the user's authorized outcome, you are responsible for implementing
and maintaining workspace-owned source (`apps/**` and `resources/css/**`), keeping views, stores,
controllers, and theme CSS clean and cohesive rather than layering workarounds. Treat the installed
Engine in `node_modules/neo.mjs/` as a read-only dependency and preserve its contracts.

**The engine runs your app in a worker.** Your classes run in the App worker; the main thread only
applies DOM deltas. A view is a tree of configs (`items`, `layout`, `cls`), not markup. You never
touch `document`; the engine renders through its own virtual DOM.

**Look things up, don't guess.** Every class and its documented configs are in
`node_modules/neo.mjs/src/`, the guides are in `node_modules/neo.mjs/learn/`, and working apps are in
`node_modules/neo.mjs/apps/` and `node_modules/neo.mjs/examples/`. Online, `https://neomjs.com/llms.txt`
indexes the docs as plain text.
