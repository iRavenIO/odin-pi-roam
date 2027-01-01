# Pi Roam as a guest of Odin: design

29 December 2026. Read for this page: Pi Roam's source at `earendil-works/pi`, commit `d5c6ac0` (`apps/roam`, version
1.12.0, and `packages/chord`), mostly the READMEs of its plugins and the contracts they export, and the npm package of
that version. Section 13 says what was run; section 14 lists what is still unchecked.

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
  plugin -- users, groups, with a key --> heimdall
  roam -- OpenAI / Anthropic API --> huginn[Huginn]
  roam -. OTLP, odin-traces plugin .-> saga[Saga]
  chart[asgard chart] -. config files, plugin, locks .-> roam
```

## 4. Sign-in with Heimdall

What Pi Roam offers (`plugins/sign-in`):

1. A registry `SignInProviders`. A plugin contributes a provider with a name, a title and routes; they are served
   under `/_pi-roam/sign-in/<name>/`. The Radius plugin signs people in this way.
2. `SignInFlow.complete({ provider, subject, name, makes, groups, label, kind })` issues a sign-in. With
   `makes: "person"` it makes the person at the first sign-in.
3. Contracts are importable by plugins as `@earendil-works/pi-roam/v1/server/<plugin>`.

The plugin `odin.sign-in` (`plugins/odin-sign-in`) contributes the provider `odin`:

1. `GET /_pi-roam/sign-in/odin/` starts an authorization code flow with PKCE (S256, which Heimdall requires) at
   Heimdall, with a state and a nonce kept in memory for ten minutes.
2. `GET /_pi-roam/sign-in/odin/callback` exchanges the code, checks the identity token against Heimdall's key set
   (ES256, issuer, audience, nonce, times) and resolves the person (sections 5 and 6).
3. The sign-in token reaches the page the way Pi Roam's own link pages hand one over: the callback answers a page
   whose script fetches the token once from `POST /_pi-roam/sign-in/odin/token` and keeps it in the origin's storage.

Pi Roam's own sign-in cannot be switched off: the server does not start without the sign-in plugin, and it keeps the
owner link, the device link and the invite page. What is done instead:

1. The owner link is made only from inside the pod (over the data directory's socket).
2. Device links stay: they sign in one more browser as a person who already came through Heimdall.
3. The invite page stays reachable. With no invite link made it refuses, and an invite link can only be made by a
   person who is already in. Closing the path at the ingress is left for the cluster's ingress controller.

## 5. People and groups

Odin is the source of this Pi's people and groups. Every five minutes, and at the start, the plugin reads Heimdall's
users and groups with a key that holds `heimdall.users.read` and reconciles one roster scope
(`{ plugin: "odin.sign-in", provider: "odin", scope: <host of the issuer> }`), as Pi Roam's Radius plugin does for
its organization:

1. `SignInFlow.syncPeople` makes a person for every user, renames them with the user's display name, and removes the
   person of a user that is gone. Pi Roam ends that person's sign-ins with the removal.
2. `People.syncPluginGroups` mirrors Heimdall's groups and keeps one group per role (`odin-admin`, `odin-owner` and
   so on) beside them. The plugin contributes its scope to `PluginGroupSources`, so a role given to a mirrored group
   follows the group.
3. A suspended user keeps the person and loses every sign-in, whatever issued it: the identity's own and a device link's
   (`SignInFlow.revokeIdentity`, then `SignIns.revokeOf` for the person).
4. The plugin never makes a person itself: a sign-in uses `makes: "none"`, so only people of the roster enter. A
   subject that is not enrolled yet asks for a pass first.

Pi Roam groups do not themselves carry a workspace role. In 1.12.0, `Workspace.setRole` is public and requires Share
authority at the target. An owner-side grant to a mirrored group was verified over WebSocket; a group member could
open a private session and a signed-in non-member was refused. Membership follows Odin, but no supported background
authority for automatically granting or replacing these roles has been established.

## 6. Administrators

Heimdall's owner becomes this Pi's owner. At the owner's first sign-in the plugin binds that Odin identity to Pi
Roam's owner (`SignInFlow.identify`) and signs the owner in. Nothing is clicked, and the owner link is only needed
when the binding must be replaced.

Limits:

1. It is one person. Other administrators of Odin enter as people of the roster and get their roles in Pi Roam.
2. A transfer of ownership in Heimdall does not move the binding by itself: Pi Roam's owner stays the identity that
   was bound, until an owner link is used. The plugin refuses to bind a second identity silently.

## 7. Models through Huginn

No plugin. Pi Roam takes an endpoint that speaks OpenAI Chat Completions, OpenAI Responses or Anthropic Messages
through its models file (`baseUrl`, `api`, `apiKey`). Huginn serves all three.

What the chart writes into `/etc/pi/models.json`:

1. One entry `huginn` with `api: openai-completions` and `baseUrl: http://127.0.0.1:8181/huginn/v1`, the sidecar that
   adds the installation's key. `apiKey: "!echo none"` is a word that is no key: Pi Roam wants one for a provider, and
   takes none written out in the device policy.
2. The model names Huginn offers (`GET /huginn/v1/models`), given in the chart's values. A compatible endpoint has no
   catalogue of its own, and an entry without models is refused.

Known limits:

1. The calls carry one key for the installation of Pi Roam, so Huginn counts usage and ceilings for the guest as a
   whole, not for each person.
2. The key is not in Pi Roam's container, but every agent that can run a command there can make model calls through the
   sidecar, outside Pi Roam's own record of a session.

## 8. Traces in Saga

Not started. What was read:

1. Pi Roam's own telemetry is off unless the program that starts the server hands it a recorder, and no exporter
   ships with it. There is no setting for it, so Pi Roam's internal spans are out of reach without changing its code.
2. Its harness takes extensions from plugins for every conversation, but the hooks run in the session's worker, which
   holds no secrets, and no hook receives or returns the headers of a model request. Spans would go from the worker to
   the plugin's server code over a contract of the plugin, and the server would send them to Saga.

Without the plugin, Saga still shows every model call, because Huginn traces them. They stand alone, not grouped by
session or run.

## 9. Data

1. Pi Roam keeps one SQLite file for the server and one for each session, opened from a local path with
   `node:sqlite`. There is no setting that puts them elsewhere. rqlite and a table of Muninn cannot stand in for them.
2. So the guest gets a volume. One replica.
3. The guest runs as `--dir /data/pi`. Pi Roam writes the key of its file vault beside the data directory
   (`/data/.pi.secrets-key-...`), so the volume holds both.
4. Pi Roam refuses to start when an ancestor of the data directory can be changed by other users (a volume root with
   mode 0777), and it wants a home folder that exists.
5. Later, optional: a plugin could add a backup target once Pi Roam exports the registry of backup targets. A backup
   is whole or nothing and only secrets are encrypted in it. Today the registry is not exported to plugins.

## 10. The chart

A block in Odin's chart, `guests.piRoam`, off by default:

1. The image at a pinned digest, a volume, a service, an ingress on the guest's own host, a network policy.
2. `/etc/pi/pi.json` with the plugin as a folder source (`dir:/opt/odin-sign-in`), `/etc/pi/models.json` for Huginn,
   and `/etc/pi/odin.sign-in.json` for the plugin, all from values.
3. A client for it in Heimdall (`appClients`), with its redirect address.
4. The guest's own host name: Pi Roam answers 403 to any `Host` it does not know, so it is started with
   `--public-host <host>` and its probes send that host.

## 11. Risks

1. Pi Roam is an alpha. Its plugin API can change, so the plugin pins the version it was tested with.
2. No official container image exists. The image is built here from the npm package, pinned by a lockfile.
3. Everything in section 4 rests on contracts that are exported but were built for Earendil's own plugins.
4. The device policy's folder must be root's alone on the whole path. A ConfigMap mounted at `/etc/pi` should satisfy
   that; it was not tried in a cluster (section 14).
5. A person who leaves Pi Roam's roster loses their sessions and everything attached to their person. That is what
   "Odin manages the users" means here; it is not reversible by an undo in Pi Roam.
6. The key set of Heimdall is kept for ten minutes. Heimdall gives a new id to a rotated key, which is fetched at once;
   a key replaced under the same id is taken at most a minute later.

## 12. Original implementation sequence

This and the following sections describe the original proof.

1. `odin-sign-in`, tried by hand against a local Pi Roam and a stand-in for Heimdall. Done.
2. The model endpoint through Huginn. In the chart block; not tried against Huginn.
3. The chart block. Done; rendered and checked, not installed.
4. The image. Written; not built (no container engine was running).
5. The installation on a cluster.
6. `odin-traces`.
7. `odin-backup`, only when Pi Roam exports its backup targets and Muninn has its S3 door.

## 13. What was run

On this machine, with Node 26.15.1 and the npm package of Pi Roam 1.12.0:

1. Pi Roam started with `--dir ... --host 0.0.0.0 --port 8080 --public-host <name>`; a folder-source plugin loaded
   with no npm and no git; the guest's host answered 200, an unknown host 403, and loopback with a forwarded header
   403; the file vault's key was written beside the data directory; a parent directory with mode 0777 was refused and
   one with mode 1777 accepted; `models.json` with a `!cat` key and a custom model was kept; an owner link was
   redeemed with `curl`.
2. The plugin's tests (`npm test`, 24 tests): the PKCE challenge and the single use of a state; the check of an
   identity token (issuer, audience, nonce, expiry, signature, a key replaced under its id); the roster (people made,
   groups and role groups mirrored, a removed user's person and sign-ins gone, a suspended user's sign-ins ended, the
   group source withdrawn while Heimdall is away); the sign-in (redirect with PKCE, a full sign-in with a working
   token, a spent state, a subject outside the roster, Heimdall's owner bound to Pi Roam's owner).
3. The image, built with Docker on this machine and started as the chart starts it (`server --dir /data/pi --host
   0.0.0.0 --port 8080 --public-host <name>`, a volume at `/data`, a read-only root, `/tmp` and the home as empty
   folders, the three files in `/etc/pi` as root's, the key at `/run/odin/key`), beside a stand-in for Heimdall:
   - the guest answered its own host with 200, another host with 403, and a loopback host from outside with 403;
   - the plugin redirected to Heimdall with PKCE, a user of the roster signed in and the token worked, a subject outside
     the roster was refused, Heimdall's owner signed in, and a suspended user's sign-in ended at the next pass;
   - `/etc/pi` was accepted as plain files and in the layout of a ConfigMap mount (real files in a timestamped folder,
     `..data`, one symlink per key); `pi-roam config check` read all three files from the device policy;
   - a restart on the same volume started again with the plugin loaded.

The original local proof did not run the chart in a cluster, make a Huginn model call, or sign in against a real Heimdall.

## 14. Checks left open by the original proof

1. Whether a ConfigMap mounted at `/etc/pi` passes Pi Roam's ownership check in a cluster. Locally the three files were
   accepted as root's plain files and in the layout of a ConfigMap mount; a volume mounted by kubelet was not tried.
2. Whether a `subPath` mount with `fsGroup` gives the data directory's parent the modes Pi Roam accepts. The volume's
   root was 0755 in the local run. Pi Roam refuses a data directory whose parent others may change (seen on a plain
   directory with mode 0777), and it did not refuse in the container only because the root was not 0777 by then.
2. Whether Huginn's `openai-completions` door serves Pi Roam's streaming and tools; the alternative is
   `anthropic-messages` with `baseUrl: <baseURL>/huginn`.
3. Whether the cluster's ingress passes the browser's `Host`, streams and the websocket at `/chord`.
4. Whether a key with `huginn.call` and `heimdall.users.read` can be made by the roles the installation has, and
   whether the guest reaches the base address from its pod.
5. Whether the Heimdall consent page is shown to the guest's client on the first sign-in (it is shown for a client
   that is not first-party).
