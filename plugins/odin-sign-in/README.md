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

The plugin never makes a person itself: only people in Odin's roster can enter.

What it cannot do: Pi Roam 1.12.0 lets no plugin give a role to a group. The owner grants a role to a mirrored group
once, in Pi Roam; from then on membership follows Odin.

## Settings

The plugin reads `odin.sign-in.json` from the Pi's config folder and from the device policy folder (`/etc/pi`). The
device policy's file is the one in force. It holds no secret: the Heimdall key is named by its path.

```json
{
  "baseURL": "https://north.example.org",
  "clientId": "cli_pi_roam",
  "keyFile": "/run/odin/key",
  "ownerBinding": "heimdall-owner",
  "roleGroups": true,
  "refreshMinutes": 5
}
```

| Field | Meaning |
|---|---|
| `baseURL` | the installation's base address. Heimdall's OpenID Connect surface is found at `<baseURL>/heimdall/.well-known/openid-configuration` |
| `clientId` | the public client Heimdall knows this Pi by. Its redirect address is `https://<this Pi's host>/_pi-roam/sign-in/odin/callback` |
| `keyFile` | a file with a Heimdall key that holds `heimdall.users.read`, to read the users and the groups |
| `ownerBinding` | `heimdall-owner` (the default): Heimdall's owner becomes this Pi's owner. `none`: nobody is bound |
| `roleGroups` | `true` (the default): also keep one group per Heimdall role |
| `refreshMinutes` | how often the roster is read again, 1 to 60, 5 by default |

## Install

As a folder source: put the folder where the Pi can read it and name it in `pi.json`.

```json
{ "plugins": { "sources": ["dir:/opt/odin-sign-in"] } }
```

The plugin has no dependencies, so nothing has to be installed for it. Pi Roam 1.12.0 or later.

## Develop

Development happens from the repository root, which holds the development dependencies in its own `node_modules`:

```sh
npm install --ignore-scripts
npm run check
npm test
```

Never install anything into this folder. Pi Roam refuses to build a plugin whose own folder holds a `node_modules` with
the running Pi Roam in it, and the image copies this folder as it stands.
