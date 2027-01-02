# Changelog

## Unreleased

- People without a role in Odin no longer get a group with half a name, `odin-`.

## [0.2.0]

- The installation's keys stay out of Pi Roam: the roster and the traces go to `serviceURL`, a proxy that adds them.
  `serviceURL` is needed and replaces `keyFile`; `"saga": true` replaces `sagaKeyFile`.
- People can connect Muninn to a private session of their own, whose agents then search their notes and memory. Read only,
  and off until the device policy's `odin.sign-in.json` says `"muninn": true`.
- This device (coding tools, terminals, files, attachments, local MCP servers) is for this Pi's owner alone, unless the
  device policy's `odin.sign-in.json` says `"deviceAccess": "members"`. Earlier sessions of other people keep their
  transcripts and lose these tools; their attachments stay on the server, where the owner can reach them.
- Under that default, local MCP servers made earlier are stopped, the owner's too, until the owner gives them a program
  again. Servers from a config file go on.
- When Heimdall names another owner, every sign-in and unused link of this Pi's owner ends, linked devices included. An
  owner link made on the server afterwards is the way back in; the README says how to hand the Pi over.

## [0.1.0]

- Sign in with an Odin installation's Heimdall: a sign-in provider under `/_pi-roam/sign-in/odin/`.
- The installation's users and groups as this Pi's roster: people are made, renamed and removed with them, suspended
  users lose their sign-ins, and the groups are mirrored.
- Heimdall's owner becomes this Pi's owner at the first sign-in.
