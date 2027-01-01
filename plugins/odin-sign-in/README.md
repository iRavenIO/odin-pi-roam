# Sign in with Odin

The Pi Roam plugin `odin.sign-in`: it makes an Odin installation the source of this Pi's people and groups.

- **Sign in with Odin.** People sign in through the installation's Heimdall (OpenID Connect, authorization code with
  PKCE). Opening the homepage while signed out starts Odin sign-in automatically. The direct sign-in address is
  `/_pi-roam/sign-in/odin/`.
- **People and groups follow Odin.** Every few minutes the plugin reads Heimdall's users and groups and reconciles one
  roster scope: Pi Roam makes a person for every user, renames them with the user, and removes the person of a user
  that is gone (which ends that person's sign-ins). Suspended users keep their person and lose every sign-in. Heimdall's
  groups are mirrored, and one group per role (`odin-admin`, `odin-owner`, and so on) is kept beside them.
- **Heimdall's owner is this Pi's owner.** At the owner's first sign-in the plugin binds that Odin identity to Pi Roam's
  owner. Nobody has to open an owner link.
- **Muninn in a private session.** Off unless device policy turns it on. A person can let the agents of one private
  session search their Muninn notes and memory. See [Muninn](#muninn).

The plugin never makes a person itself: only people in Odin's roster can enter.

What it cannot do: Pi Roam 1.12.0 lets no plugin give a role to a group. The owner grants a role to a mirrored group
once, in Pi Roam; from then on membership follows Odin.

## Settings

The plugin reads `odin.sign-in.json` from the Pi's config folder and from the device policy folder (`/etc/pi`). The
device policy's file is the one in force. It holds no secret, and names none: see [The installation's keys](#the-installations-keys).

```json
{
  "baseURL": "https://north.example.org",
  "serviceURL": "http://127.0.0.1:8181",
  "clientId": "cli_pi_roam",
  "ownerBinding": "heimdall-owner",
  "roleGroups": true,
  "refreshMinutes": 5,
  "saga": false,
  "muninn": false
}
```

| Field | Meaning |
|---|---|
| `baseURL` | the installation's public base address, which people's browsers and the issuer of identity tokens use. Heimdall's OpenID Connect surface is found at `<baseURL>/heimdall/.well-known/openid-configuration` |
| `clientId` | the public client Heimdall knows this Pi by. Its redirect address is `https://<this Pi's host>/_pi-roam/sign-in/odin/callback` |
| `serviceURL` | the address of the proxy that adds the installation's keys: the users and the groups are read there, and traces are sent there |
| `ownerBinding` | `heimdall-owner` (the default): Heimdall's owner becomes this Pi's owner. `none`: nobody is bound |
| `deviceAccess` | who may use This device, the machine this Pi runs on. `owner` (the default): this Pi's owner alone. `members`: everyone Pi Roam's own roles give it to. Read from the device policy's file only. See [This device](#this-device) |
| `roleGroups` | `true` (the default): also keep one group per Heimdall role |
| `refreshMinutes` | how often the roster is read again, 1 to 60, 5 by default |
| `saga` | `true`: every run of an agent is reported to Saga, timing and status only. Off by default, and read from the device policy's file only |
| `muninn` | `true`: people may connect Muninn to a private session. Off by default, and read from the device policy's file only |

## The installation's keys

This plugin never holds a key of the installation. What an agent runs on This device runs as the server's own user and
reads whatever the server can read, so a key in Pi Roam's container is a key in every agent's hands. The plugin sends the
requests that need one to `serviceURL`, without a key. There a proxy outside that container adds it, and lets through:

| Request | The key's scope |
|---|---|
| `GET /heimdall/v1/users?limit=…&cursor=…`, `GET /heimdall/v1/groups` | `heimdall.users.read` |
| `POST /saga/v1/spans`, with `saga` | `saga.ingest` |
| `POST /huginn/v1/chat/completions`, for the provider in `models.json` | `huginn.call` |

Odin's chart runs this proxy beside Pi Roam. An agent can still send these requests through it, but cannot take the key
away or use it for anything else.

## This device

Everything Pi Roam does on the server's machine runs as the server's own user, in one file system: the coding tools,
terminals, Files, file mentions, attachments, local MCP servers and the agents' plugin tools. Whoever has one of them can
read the server's files and every other person's attachments.

**`"deviceAccess": "owner"`**, also when the field is left out, keeps This device to this Pi's owner. Everybody else
chats with the models, without coding tools, terminals, files or attachments.

- The plugin keeps a None role on This device for every other person, and for the agents of every session that is not the
  owner's alone. A session's worker starts only after its session was checked.
- The owner's session is closed to its agents as soon as anybody else, a group or another session's agents can open it, or
  while anybody else is an Editor or Admin of a workspace above it, whose instructions its agents would follow. It stays
  closed when they leave, because what they said is still in it. To work with tools again, the owner starts a new session.
  Give people their roles on a workspace of theirs, not on the whole Pi.
- Agent to agent is switched off in the owner's sessions that hold This device, so that no other session's agents can
  send to them.
- Local MCP servers that were there before are stopped before any session's agents start, whoever made them: under
  `members` any Editor may have changed what the owner's run. The log names each by its id and who made it. A stopped
  server leads to `https://stopped-by-device-access.invalid/`; what it ran is kept and given back under `members`.
- The owner approves a local MCP server by giving it a program again, or by making a new one, while `owner` is in force.
  The approval is for that very command, its arguments and its folder: if a start finds anything else there, the server
  is stopped again. Going to `members` ends every approval. Servers from a config file go on.
- A server in an archived workspace is stopped only once the workspace is restored: if somebody opens it at that very
  moment, what it ran can run one more time before that.
- An Admin of the whole Pi who is not an owner is made an Editor: Pi Roam lets nothing keep such an Admin out.
- Without a Heimdall owner bound to this Pi's owner, no session's agents get This device. When Heimdall names another
  owner, the new one does not become this Pi's by itself: see [When the owner changes](#when-the-owner-changes).
- If who may use This device cannot be checked, a session is stopped, and goes on once it can be checked again. One that
  somebody stopped by hand stays stopped.

**`"deviceAccess": "members"`** is wider than it sounds: it gives everyone with a role in some workspace, through a
session's agents, the server's files and the attachments of all other users. Do not use it with people who may not see
each other's files until Pi Roam keeps each user's storage apart.

A value the plugin does not know refuses the whole file, and This device stays with the owner. No page and no role
changes the setting; a deployment does.

## When the owner changes

With `ownerBinding` at `heimdall-owner`, the plugin compares Heimdall's owner with the one bound to this Pi at every
reading of the roster. Once they differ, every sign-in of this Pi's owner ends, devices they linked included, and device
and owner links not used yet are void. Sessions' agents lose This device. If Heimdall names the bound owner again, they
sign in as before.

**The way back.** Whoever has a shell on the server can make a new owner link there. It signs in as this Pi's owner, and
that sign-in lasts while the two owners differ, or while the bound one is suspended. Devices linked from it do not last.

**Handing this Pi to the new owner.** Everything this Pi's owner has goes with it, their sessions and files included.

1. Set `"ownerBinding": "none"` in the device policy and wait for one reading of the roster (`refreshMinutes`). The old
   owner's Odin identity is then a person of its own, or gone if Heimdall deleted the account.
2. Set it back to `heimdall-owner`. The next Heimdall owner to sign in becomes this Pi's owner.

## Muninn

A person opens a private session, chooses **+ New**, **Muninn**, and allows it at Heimdall with their own account. The
session's agents then have three tools, and no others:

| Tool | Muninn's route |
|---|---|
| `spaces` | `GET /muninn/v1/spaces` |
| `search` | `POST /muninn/v1/spaces/{space}/search` |
| `recall` | `POST /muninn/v1/spaces/{space}/memory/recall` |

**Whose data.** A session's worker proves which session it is, not who ordered the run. So the person is never taken from
the worker or from a tool's arguments: it is the person who consented, on their own page, in that session. Heimdall's
identity token has to name the same Odin user that person signs in to this Pi with.

**Who can see it.** What the agent finds is written in the session. Connecting is refused, and every read is refused,
while anyone but that person can open the session or its agent: another person, a group or another session's agents. This
is checked before Muninn is asked and again before its answer is given to the agent. The one exception is an owner of
this Pi. Pi Roam lets an owner open every session, private ones too, and the consent form says so; if the Pi gets another
owner, the person has to connect again. Sharing the session later stops new reads, but does not take back what is in the
transcript already.

**The tokens** are kept in Pi Roam's vault, bound to the connection, and never leave the server. Heimdall's `muninn.user`
also allows writing: that only reads happen is this plugin's doing, which has no call that writes. Removing the connection
or the session ends its session at Heimdall, when Heimdall can be reached, and removes the tokens.

**What the installation has to allow.** In Heimdall, the client in `clientId` needs `muninn.user` in its scopes. That opens
a person's own space. Muninn gives another application no shared space, whatever the person's groups, unless Heimdall's owner marks the
client as the installation's own (`own_app`), which also needs the client's direct sign-in. The mark gives the client's
tokens more than Muninn: with it they also reach the person's own account, sessions and passkeys at Heimdall. Without
it, `spaces` lists the person's own space alone.

**Do not turn it on where agents may work on This device.** A command an agent runs there runs as the server's own user,
which can read the vault's key file and the database. That is so for every secret Pi Roam keeps.

## Huginn: no calls in a person's name

Model calls go to Huginn with the one key of the installation, and Huginn counts them for the guest as a whole. Pi Roam
1.12.0 has no supported way to make them in the name of the person who ordered the run:

- **The request has no person in it.** A model provider is asked for a request's credential through `authorize`, which
  gets a model and a revision and is called as the session's agents (`plugins/providers/contract.ts`, `ModelProvider`;
  `plugins/providers/held-provider.ts`). In a session more than one person may write to, nothing tells whose run it is.
- **The credential goes to the worker.** What `authorize` answers (`RequestAuth`: key, headers, address) is used by the
  session's worker, which sends the request itself. The installation's key does not go that way, because the proxy at
  `serviceURL` adds it. But a person's own Heimdall token with `huginn.call` would be handed to the worker, and so would
  a key with `act_for_user`, which can name any user.
- **A hook cannot add the person.** `beforeProviderRequest` may replace a request's payload only, not its headers
  (`pi-durable`, `harness/types.d.ts`), and Huginn takes the user from the header `odin-user` or from the token.

So nothing is attributed to a person. It would take a Pi Roam that sends model requests from the server, or that gives
`authorize` the verified sender of the run and keeps the credential from the worker. The installation key must not get
`act_for_user` in the meantime.

## Install

As a folder source: put the folder where the Pi can read it and name it in `pi.json`.

```json
{ "plugins": { "sources": ["dir:/opt/odin-sign-in"] } }
```

The plugin needs Pi Roam's built-in `pi.auth` and `pi.secrets`. It has no other dependencies, so nothing has to be installed for it. Pi Roam 1.12.0 or later.

## Develop

Development happens from the repository root, which holds the development dependencies in its own `node_modules`:

```sh
npm install --ignore-scripts
npm run check
npm test
```

Never install anything into this folder. Pi Roam refuses to build a plugin whose own folder holds a `node_modules` with
the running Pi Roam in it, and the image copies this folder as it stands.
