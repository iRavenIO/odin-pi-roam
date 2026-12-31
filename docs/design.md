# Pi Roam as a guest of Odin: design

This is the original design, based on Pi Roam 1.12.0 (`earendil-works/pi`, commit `d5c6ac0`, `apps/roam` and
`packages/chord`). The open questions below describe what had not been checked when it was written.
See the [Phase 1 handoff](phase-1.md) for what is implemented, current verification, and remaining work.

## 1. Goal

Install Pi Roam from Odin's chart, unchanged, so that:

1. People enter it with their Odin account. Odin gives the users; Pi Roam keeps none of its own to manage.
2. Its model calls go through Huginn.
3. What its agents do is traced in Saga.
4. An administrator of Odin administers it, from the chart's values and the console.

It is a guest behind Odin, not a part of Odin. Its data stays on its own volume. Nothing in Odin is changed for it.

## 2. The rule for guests

1. No fork and no patch of the guest. Only its own configuration and its own extension points.
2. What the guest lacks is written as a plugin of the guest, in a public repository of ours.
3. The chart installs the guest, its plugins and its settings. Off by default.
4. If a guest cannot do something through its own doors, it is left out. No writing into its database.

## 3. How it fits together

```mermaid
flowchart LR
  person[Person's browser] --> proxy[Odin's ingress]
  proxy --> roam[Pi Roam server]
  subgraph pod[Pi Roam pod]
    roam --> plugin[odin-sign-in plugin]
    roam --> disk[(volume: SQLite stores)]
  end
  plugin -- OpenID Connect --> heimdall[Heimdall]
  roam -- OpenAI / Anthropic API --> huginn[Huginn]
  roam -- OTLP, odin-traces plugin --> saga[Saga]
  chart[asgard chart] -. config file, plugins, locks .-> roam
```

## 4. Sign-in with Heimdall

What Pi Roam offers (`plugins/sign-in`):

1. A registry `SignInProviders`. A plugin contributes a provider with a name, a title and routes; they are served
   under `/_pi-roam/sign-in/<name>/`. The Radius plugin signs people in this way.
2. `SignInFlow.complete({ provider, subject, name, makes, groups, label, kind })` issues a sign-in. With
   `makes: "person"` it makes the person at the first sign-in. `groups` sets the groups that this provider manages;
   nobody else can change them.
3. Contracts are importable by plugins as `@earendil-works/pi-roam/v1/server/<plugin>`.

The plugin `odin-sign-in`:

1. `GET /_pi-roam/sign-in/odin/` starts an authorization code flow with PKCE at Heimdall.
2. The callback checks the answer, reads the subject, the name and the groups, and calls `SignInFlow.complete`.
3. A person removed or blocked in Heimdall must lose their sign-ins here. Pi Roam ends a sign-in only after 400 days
   unused, so the plugin has to end them itself.

Pi Roam's own sign-in cannot be switched off: the server does not start without the sign-in plugin, and it keeps the
owner link, the device link and the invite page. What is done instead:

1. The owner link is made only from inside the pod (over the data directory's socket). The installer uses it once.
2. The ingress refuses `/_pi-roam/invite/`, so nobody joins from outside Heimdall.
3. Device links stay: they sign in one more browser as a person who already came through Heimdall.

## 5. Administrators

The wish: an administrator of Odin is an administrator in Pi Roam, with nothing set by hand.

A Pi has one owner, and roles at its root (Global). The plan is that the plugin passes Heimdall's administrators as a
group, and that group holds Admin at Global. How the group gets that role without a person clicking (the config
file's `kinds`, or the owner's first sign-in done by the installer) is open.

An owner and an Admin at Global see every place, the private ones too. One Pi for a whole organization therefore
gives its administrators sight of everything. One Pi per team is the smaller unit.

## 6. Models through Huginn

No plugin. Pi Roam takes an endpoint that speaks OpenAI Chat Completions, OpenAI Responses or Anthropic Messages
through its models file (`baseUrl`, `api`, `apiKey`). Huginn serves all three.

Known limit: the calls carry one key for the installation of Pi Roam, so Huginn counts usage and ceilings for the
guest as a whole, not for each person.

## 7. Traces in Saga

What Pi Roam has:

1. Its own telemetry is off unless the program that starts the server hands it a recorder (`src/server.ts`,
   `telemetry`: "none by default"), and no exporter ships with it. There is no setting for it, so Pi Roam's internal
   spans are out of reach without changing its code.
2. Its harness takes extensions from plugins for every conversation:
   `self.contribute(HarnessPlugins, [defineExtension({ name, hooks, sections })])`. The hooks are Pi Durable's:
   around a model request, around a tool call, after a run.

The plugin `odin-traces`:

1. Contributes one extension whose hooks record a run, its turns and its tool calls as spans, with the session, the
   place and the person who started it.
2. Sends them to Saga as OpenTelemetry (`POST /saga/v1/otlp/v1/traces`) with a key of the guest that holds
   `saga.ingest`.
3. Puts Huginn's own trace of each model call inside the run's trace by sending the headers `odin-trace-id` and
   `odin-parent-id` on the call, if a hook may set a header on a request.

Without the plugin, Saga still shows every model call, because Huginn traces them. They stand alone, not grouped by
session or run.

## 8. Data

1. Pi Roam keeps one SQLite file for the server and one for each session, opened from a local path with
   `node:sqlite` (`src/files.ts`, `openPrivateStore`). There is no setting that puts them elsewhere. rqlite and a
   table of Muninn cannot stand in for them.
2. So the guest gets a volume. One replica.
3. Later, optional: Pi Roam has a registry of backup targets (`BackupTargets`) that plugins may add to. A plugin
   `odin-backup` could write to a space of Muninn once Muninn has its S3 door. A backup is whole or nothing: it holds
   every person's sessions together, and only secrets are encrypted in it. That space must belong to the guest alone.
   Today the backup switch is read-only in Pi Roam's pages and can be set only from its config file.

## 9. The chart

A block in Odin's chart, off by default:

1. The image of Pi Roam at a pinned version, a volume, a service, a route on the ingress.
2. Pi Roam's config file from values: the plugins to install (this repository at a pinned commit), the model
   endpoint, and locks on the fields a person must not change.
3. A client for it in Heimdall, with its redirect address.
4. The rule on the ingress that closes the invite page.

## 10. Risks

1. Pi Roam is an alpha. Its plugin API can change, so each plugin is pinned to a version of Pi Roam and tested
   against it before the pin moves.
2. No official container image was found. The one seen is a community image of the unmodified release.
3. Everything in section 4 rests on contracts that are exported but were built for Earendil's own plugins.

## 11. Order

1. `odin-sign-in`, tried by hand against a local Pi Roam and the development stack of Odin.
2. The model endpoint through Huginn.
3. The chart block.
4. `odin-traces`.
5. Administrators as a group.
6. `odin-backup`, only when Muninn's S3 door exists.

## 12. Not checked

1. Whether a plugin outside Earendil's tree can contribute to `SignInProviders` and call `SignInFlow.complete`, or
   whether something restricts that to shipped plugins.
2. Whether a plugin can end another person's sign-ins.
3. Whether a role at Global can be given to a group from the config file.
4. Whether the config file can install a plugin from a git address at a pinned commit without a person.
5. Whether Heimdall puts groups in the token or the userinfo answer for a client of this kind.
6. Whether the backup itself is encrypted. The backup's README does not say so.
7. Whether a hook runs where it can send to Saga. Hooks run in a session's worker, and a worker cannot read
   secrets, so the spans may have to go through the plugin's server code.
8. Whether a hook can add a header to a model request.
9. Whether a guest's key can hold `saga.ingest` in Heimdall as it stands.
