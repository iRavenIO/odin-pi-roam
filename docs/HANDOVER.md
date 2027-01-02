# Handover

State on 2 January 2027. This repository makes one image: an unmodified Pi Roam with the plugins an Odin installation
needs. [README.md](../README.md) says what each part does, [design.md](design.md) why it is built this way.

## State

- The last release is `0.3.11`. It carries Pi Roam 1.12.0. `main` and the release hold the same code. The tags `0.3.7` and
  `0.3.8` have no image: their builds were stopped for a later one.
- It runs in production with every plugin of the README's table turned on.
- Claude Code works in Pi Roam over Delegates. It listed its project, made a session, sent a message, read the answer,
  and renamed and archived the session.
- Codex works the same way. Pi and OpenCode bring their own description for the sign-in. omp has none, so the Desktop plugin serves one at
  `/x/odin.desktop/omp.json`, and omp's settings name it as `oauth.clientId`.
- Codex is set up the same way, but nobody has signed in with it yet, so no call of its was seen.

## What to know before a change

- **Pi Roam's code stays as published.** Write plugins, configuration or policy. Three plugins of others carry a patch
  each, in `image/`. A new version of one of them needs its patch tried again and its code read.
- **There is no CI here.** Run `npm run check` and `npm test` by hand before a merge.
- **An image is built from a tag**, not from a push. Commits that only change documents need no tag.
- **The start needs 3 GiB of memory.** Use a limit of 4Gi.
- **Test a new image against a copy of real data**, since a new version may change the tables. Going back to an older
  image needs the older data too.

## The guard on This device

With `deviceAccess: owner`, `plugins/odin-sign-in/device.ts` lets only the owner use files and terminals of the server.
A session where somebody else is an Editor loses them for good, also after that person has left. An agent from Delegates
counts as somebody else.

So give such an agent a project of its own, never Global. Its sessions then have no server files and no terminal. This was
tried in production: the agent found no shell or file tool. With Admin on its own session it could make the terminal
tools, but opening a terminal still failed.

To let these agents write code on the server, this guard has to change. That is the owner's decision, since whoever
reaches the agent then reaches the server's files.

## More than one person

- A person with no role at Pi sees only the places shared with them. Home shows them two tiles, because Desktop replaces
  Pi's list of apps (`home-tiles.tsx`). That list is also on the page that says an app can't show a place.
- A new Desktop has an agent network and a calendar of its own. Having its own is not enough: a chat's agents reach whatever
  lies above by its id. So the plugin switches both of all of Pi off in the new Desktop, after it is made, as the owner.
- A Desktop made before `0.3.10` keeps both open. Make a new one to share, rather than sharing an old one.
- `image/calendar.patch` lets a place have a calendar of its own, closes the one above to the people of the place below, and
  asks for Admin to switch it on again. Its feeds reach public addresses only.
- MCP servers and model providers call any address a person names. Nothing in this image stops that: close the way into
  the private network around the container.

## Not tried yet

- Slack and the other services that need an app of one's own: the way back is covered by tests only.
- Microsoft's sign-in, which still asks people to paste the last page's address.
- Desktop on a phone.

## Open issues

| Issue | State |
|---|---|
| [2](https://github.com/iRavenIO/odin-pi-roam/issues/2) A shared text room | Can start: the tests that private sessions stay private are in `plugins/odin-sign-in/test/isolation.test.ts` |
| [3](https://github.com/iRavenIO/odin-pi-roam/issues/3) Posts from Claude Code and Codex in that room | Waits for 2. Both can already reach sessions over Delegates, which is not the room |
| [4](https://github.com/iRavenIO/odin-pi-roam/issues/4) One trace for a run and its model calls | Pi Roam's model hooks set no request headers, so the two are still apart |
| [5](https://github.com/iRavenIO/odin-pi-roam/issues/5) Muninn | Reading is built and off by default. What to write, and for how long, is undecided |
