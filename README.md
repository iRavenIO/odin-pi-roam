# odin-pi-roam

Plugins that let an unmodified [Pi Roam](https://pi.dev/roam) run as a guest of an Odin installation: people sign in
with Odin's sign-in (Heimdall), models come from Odin's gateway (Huginn), and the chart of Odin installs and
configures it.

Pi Roam is made by Earendil and is MIT licensed. This repository changes none of its code. Everything here is a
Pi Roam plugin, installed the way Pi Roam installs any plugin, plus the image that carries them and the notes on how
the chart sets it up.

**State:** The sign-in plugin and image are tested, and the shared Helm chart is in
[Asgard](https://github.com/iRavenIO/asgard) under `charts/odin`, values key `guests.piRoam`.
See the [design](docs/design.md) for the architecture.

## The idea

Odin offers its services through standard doors (OpenID Connect, an OpenAI and Anthropic compatible API, OTLP, S3).
An open-source tool from another company should be installable from Odin's chart and use those doors without a fork.
Where the tool has an extension mechanism of its own, the missing pieces are written as its plugins. Pi Roam is the
first guest built this way.

## What is here

| Piece | What it does | Odin service | State |
|---|---|---|---|
| `plugins/odin-sign-in` | A Pi Roam sign-in provider: sign in with Heimdall, and Odin's users and groups are this Pi's roster | Heimdall | built, tested |
| `plugins/odin-desktop` | [Desktop](plugins/odin-desktop/README.md): a workspace for business work beside Coding | | built, tested |
| Model provider config | Points Pi Roam at the gateway, no plugin needed | Huginn | in the chart block |
| Image | An unmodified Pi Roam 1.12.0 with both plugins and those [below](#plugins-of-others) beside it | | `Dockerfile` |
| Chart values | Installs Pi Roam, the plugin and the locked settings | asgard | `guests.piRoam` |
| Agent execution traces | One facts-only trace per run with child spans for turns, tools and model requests | Saga | opt-in |
| Knowledge and memory | Personal and explicitly shared knowledge; does not replace Pi Roam's session store | Muninn | read only, off by default, in `plugins/odin-sign-in` |

## Develop

Needs Node 26.15.1 or later, which is the version Pi Roam asks for.

```sh
npm install --ignore-scripts
npm run check
npm test
```

The development dependencies lie in this folder's `node_modules`, never in the plugin's folder: Pi Roam refuses to
build a plugin that holds a `node_modules` of its own.

## Image

```sh
docker build -t registry.example.org/iraven/pi-roam:1.12.0-0.1.0 .
```

The image is Node 26.15.1 on Debian slim, the pinned tree of `image/package-lock.json`, and the plugin at
`/opt/odin-sign-in`, with Desktop at `/opt/odin-desktop`. It runs as user 1000 and its entrypoint is `pi-roam`; the chart passes
`server --dir /data/pi --host 0.0.0.0 --port 8080 --public-host <host>`. Pin it by digest in the chart's values.

## Plugins of others

The image carries these by SHA-256 (`image/plugins.sh`). They are unchanged but for two things: a patch to Connections (below), and
Wizards apps lacks its Organization tile on the home page, which opened a second company beside Desktop's. None is loaded until an
installation names it in `plugins.sources` of its `pi.json`, which is Asgard's value `guests.piRoam.plugins`. They are trusted server code:
read a new version before it goes in there.

| Source for `pi.json` | Plugin | Licence | Gives |
|---|---|---|---|
| `dir:/opt/odin-desktop` | Desktop, of this repository | Apache-2.0 | the workspace that shows the others |
| `dir:/opt/plugins/wizards-apps` | [Wizards apps](https://github.com/matthias/pi-roam-wizards-apps) 0.1.4 | MIT, figures CC BY 4.0 | Organization, Contacts, Offers, Invoices, Projects, Tasks, Time, Knowledge |
| `dir:/opt/plugins/wizards-themes` | [Themes](https://github.com/matthias/pi-roam-wizards-themes) 0.1.9 | MIT | colors and fonts; the setup page of the Wizards apps wants it |
| `dir:/opt/plugins/connections` | [Connections](https://github.com/matthias/pi-roam-connections) `f87a62e` | MIT | Google, Outlook, GitHub, Slack and others, each person's own accounts |
| `dir:/opt/plugins/calendar` | [Calendar](https://github.com/monk3yd/pi-roam-calendar) `2d3c40f` | MIT | a calendar with its own events and ICS feeds from the public internet |
| `dir:/opt/plugins/stack/plugins/pi-roam-automations` | [Automations](https://github.com/Yoliani/pi-roam-stack) `78f42c9` | MIT | work on a clock, and reminders |
| `dir:/opt/plugins/stack/plugins/pi-roam-captains` | Captains, same repository | MIT | long-lived agents |
| `dir:/opt/plugins/delegates` | [Delegates](https://github.com/KthKuang/pi-roam-delegates) 0.2.0 | MIT | Claude Code, Codex and other agents outside work here over MCP |

Pi Roam builds every plugin at its start. With all of these it needed 3 GiB for that and 0.4 GiB afterwards, so give the
guest a memory limit of 4Gi.

Each keeps its data in Pi Roam's own store, under its own rules. Turned off, its data stays there.

### The way back in Connections

As published, Connections sends the browser back to `127.0.0.1`, which is never the server. `image/connections-web-return.patch`
adds a second way: people come back to `https://<host>/connections/callback`. The host is the one Pi Roam was started with
(`--public-host`, Asgard's `guests.piRoam.host`), so there is nothing else to set.

| Service | What it takes |
| --- | --- |
| Google | A key of the type **Web application**. Connections shows the address to enter under the client's Authorized redirect URIs. Then give it the JSON file. A key for a desktop app works as before. |
| Services where Pi registers by itself, such as Linear and Notion | Nothing. Where a service refuses the address, Connections goes back to `127.0.0.1`. |
| Services that need an app of your own, such as Slack, HubSpot, Asana, LinkedIn and X | Connections shows the address to enter in the app, and comes back to it. |
| Microsoft | As before: paste the last page's address by hand. |

The page people come back to closes itself, or goes to Pi Roam where the browser keeps it open.

The patch also tells an agent what to do when Google Calendar refuses a whole span because of one restricted event: ask
for each day on its own.

The patch brings its tests: apply it to a clone of Connections and run `npm test`.

Calendar has a patch too, `image/calendar.patch`. A feed leads to the public internet only, also after a redirect
or a name that changes. Without it, anybody with a calendar could make the server call addresses only the server reaches.

The patch also lets each place have a calendar of its own, and the nearest applies. People need the role Editor to open one.
Pi's own calendar is for those with a role at Pi itself, no longer for everybody who shares any place in it. And an open
page follows a change at once.

### Claude Code, Codex, Pi, OpenCode and omp from outside

Desktop's sidebar and everybody's own settings have a page **Agents on your computer** that says all of this with the
address filled in. Delegates lets an agent on somebody's own computer use projects and sessions here. An owner makes the access: Settings of
Global, This Pi, Delegates, Connect a delegate. That gives a code, which works once for 10 minutes. Then, on the computer:

```sh
claude mcp add --transport http --scope user pi-room https://<host>/x/delegates
claude mcp login pi-room

codex mcp add pi-room --url https://<host>/x/delegates
codex mcp login pi-room

pi mcp add pi-room --url https://<host>/x/delegates
pi mcp login pi-room

opencode mcp add --global --url https://<host>/x/delegates pi-room
opencode mcp auth pi-room
```

omp has no such command. Put this in `~/.omp/agent/mcp.json`, start omp and type `/mcp reauth pi-room`. The `clientId` is a description of omp that
the Desktop plugin serves, since omp has none of its own and the sign-in asks for one:

```json
{"mcpServers":{"pi-room":{"type":"http","url":"https://<host>/x/delegates","oauth":{"clientId":"https://<host>/x/odin.desktop/omp.json"}}}}
```

All open a page that asks for the code. Most wait 5 minutes for it, so get the code first. The Claude app on the same computer reads the same settings as `claude`.

Such an agent is a person of its own here, with the role the owner gives it at one place. With `deviceAccess: owner`, give
it **a project of its own**. Where it is an Editor, the sessions lose files and terminals of This device, and they stay
without them after the agent is gone. Given Global, that is every session.

`image/delegates-claude-code.patch` adds the address at which Claude Code looks for the sign-in, and says the above in the form.

## Saga

Deploy this image with Asgard's optional `guests.piRoam.sagaKeySecretName` pointing to a separate Heimdall key scoped
to `saga.ingest`. Asgard keeps the key in a sidecar, out of reach of Pi Roam and its agents. The existing Odin adapter
exports run, turn, model request and tool-call timing and status to Saga.
It does not send prompts, replies, tool data, exception text or the key as span data. There is no new plugin to install.
The worker reports after a run ends; unreported runs are not replayed after a worker crash. Huginn's native spans
remain separate because Pi Roam's supported model hooks do not set request headers.

## Licence

Apache License 2.0. See [LICENSE](LICENSE).
