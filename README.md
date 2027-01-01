# odin-pi-roam

Plugins that let an unmodified [Pi Roam](https://pi.dev/roam) run as a guest of an Odin installation: people sign in
with Odin's sign-in (Heimdall), models come from Odin's gateway (Huginn), and the chart of Odin installs and
configures it.

Pi Roam is made by Earendil and is MIT licensed. This repository changes none of its code. Everything here is a
Pi Roam plugin, installed the way Pi Roam installs any plugin, plus the image that carries it and the notes on how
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
| Model provider config | Points Pi Roam at the gateway, no plugin needed | Huginn | in the chart block |
| Image | An unmodified Pi Roam 1.12.0 with the plugin beside it | | `Dockerfile` |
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
`/opt/odin-sign-in`. It runs as user 1000 and its entrypoint is `pi-roam`; the chart passes
`server --dir /data/pi --host 0.0.0.0 --port 8080 --public-host <host>`. Pin it by digest in the chart's values.

## Saga

Deploy this image with Asgard's optional `guests.piRoam.sagaKeySecretName` pointing to a separate Heimdall key scoped
to `saga.ingest`. Asgard keeps the key in a sidecar, out of reach of Pi Roam and its agents. The existing Odin adapter
exports run, turn, model request and tool-call timing and status to Saga.
It does not send prompts, replies, tool data, exception text or the key as span data. There is no new plugin to install.
The worker reports after a run ends; unreported runs are not replayed after a worker crash. Huginn's native spans
remain separate because Pi Roam's supported model hooks do not set request headers.

## Licence

Apache License 2.0. See [LICENSE](LICENSE).
