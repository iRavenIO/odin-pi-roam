# odin-pi-roam

Plugins that let an unmodified [Pi Roam](https://pi.dev/roam) run as a guest of an Odin installation: people sign in
with Odin's sign-in (Heimdall), models come from Odin's gateway (Huginn), and the chart of Odin installs and
configures it.

Pi Roam is made by Earendil and is MIT licensed. This repository changes none of its code. Everything here is a
Pi Roam plugin, installed the way Pi Roam installs any plugin, plus the notes on how the chart sets it up.

**State: design only.** Nothing is built. [docs/design.md](docs/design.md) holds the plan, what was read in Pi Roam's
source to support it, and what is still unchecked.

## The idea

Odin offers its services through standard doors (OpenID Connect, an OpenAI and Anthropic compatible API, OTLP, S3).
An open-source tool from another company should be installable from Odin's chart and use those doors without a fork.
Where the tool has an extension mechanism of its own, the missing pieces are written as its plugins. Pi Roam is the
first guest built this way.

## What is planned

| Piece | What it does | Odin service |
|---|---|---|
| `odin-sign-in` | A Pi Roam sign-in provider: sign in with Heimdall, groups follow | Heimdall |
| Model provider config | Points Pi Roam at the gateway, no plugin needed | Huginn |
| Chart values | Installs Pi Roam, the plugins and the locked settings | asgard |
| `odin-traces` | Sends each agent run, turn and tool call as a trace | Saga |
| `odin-backup` (later) | A backup target that writes to a space | Muninn |

## Licence

Apache License 2.0. See [LICENSE](LICENSE).
