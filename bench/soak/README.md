# Load and hostile input

Two scripts that test a built app the way it is hosted. They use only Node 24.11 or later, and the
starter app, whose notes they add and remove. Run them on a machine with nothing else to do.

Make the app once, outside this repository:

```sh
npx auwla-create@latest soak-app --template fullstack --runtime node --yes
cd soak-app
npm run build
```

The commands below run in that folder, with this repository beside it.

## Under load

```sh
# 24 hours, 1,000 open tabs
node ../memo-exp/bench/soak/load.mjs --minutes 1440 --tabs 1000

# The server killed every 5 minutes, without warning
node ../memo-exp/bench/soak/load.mjs --minutes 60 --tabs 300 --kill-every 5
```

It starts the server itself. Each tab is a live read that closes after half a minute to two minutes
and comes back. Notes are added and removed all the time, and each must reach the tabs.

| Look at | Good |
| --- | --- |
| `heap` | Level after the first minutes. It is measured after a clean-up, so if it climbs for hours, something is kept |
| `missed` | 0. A change reached fewer than 95% of the open tabs within 5 seconds |
| `failed` | 0. Requests that failed, not counting those while the server was killed |
| `after every tab closed` | Near `before any tab`. The rest was not let go |

A test of a few minutes finds mistakes in the test, not a slow leak. It opens the live reads one by one,
as `curl` would; a browser puts a page's reads on one connection.

## Hostile input

```sh
PORT=4501 node dist/server.js
# in a second terminal
node ../memo-exp/bench/soak/hostile.mjs http://127.0.0.1:4501
```

It sends input of the wrong shape, calls from another website, paths to files outside the public
folder, bodies and headers that are too large, 2,000 connections that never finish, and HTML in a note.
Only point it at a server of your own.

The starter answers 500 to `{"text":7}`: its `addNote` has no `input` schema, so a number reaches
`text.trim()`. The answer says nothing about the code, and a function with a schema answers 400
(`docs-next/server-functions.md`, "Arguments and validation").
