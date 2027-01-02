#!/bin/sh
# Fetches the plugins of other makers below the folder $1. Each is one commit or release, and another content than the
# one reviewed stops the build. It asks nothing of the builder, whose Docker may be too old for ADD --checksum.
set -eu
get() {
	node -e 'fetch(process.argv[1]).then(async (r) => { if (!r.ok) throw new Error(`${r.status} ${r.url}`); require("fs").writeFileSync(process.argv[2], Buffer.from(await r.arrayBuffer())); })' "$3" "/tmp/$2.tgz"
	echo "$4  /tmp/$2.tgz" | sha256sum -c -
	mkdir -p "$1/$2"
	tar -xzf "/tmp/$2.tgz" -C "$1/$2" --strip-components=1 --no-same-owner
	rm "/tmp/$2.tgz"
}
get "$1" wizards-apps https://github.com/matthias/pi-roam-wizards-apps/releases/download/v0.1.4/wizards-apps.tar.gz \
	0b4692a9098f1c3219be1c4a2dddfa6b6c97c7f38f573a6fbd64f3236c9d6313
# Without its tile on the home page: that opens a second organization, with its own workspace, beside Desktop's. Pi Roam
# refuses to start when a policy denies one plugin of a source it names, so the list of the package leaves it out.
grep -q '"plugins/home",' "$1/wizards-apps/package.json"
sed -i '/"plugins\/home",/d' "$1/wizards-apps/package.json"
rm -r "$1/wizards-apps/plugins/home"
get "$1" connections https://codeload.github.com/matthias/pi-roam-connections/tar.gz/f87a62e905e7f7724a6a8325f79ebe575e54405e \
	22405d7d6128f8a8530b3b91c69f80126e2723c255a06f8a015e06cf950a7610
# Ours until its maker takes it: a key made for a web page brings people back to this Pi's host name.
patch -p1 --forward --fuzz=0 -d "$1/connections" < "$(dirname "$0")/connections-web-return.patch"
get "$1" stack https://codeload.github.com/Yoliani/pi-roam-stack/tar.gz/78f42c98cf34acb06f05b41e220d4f9df22a2676 \
	d1a9f63d2c09214c4f6bcf30ea4e31621ab5f173aebd7b9a21fca9e8ea2de51a
get "$1" calendar https://codeload.github.com/monk3yd/pi-roam-calendar/tar.gz/2d3c40f48c1b0de5553173d86e06e4a7d7083cbf \
	1d721c6a6a613baab1745c56516b55ac44edd59cc72c7cfea268e67495940640
# Ours until its maker takes it: a feed leads to the public internet only, not to what this server alone can reach.
patch -p1 --forward --fuzz=0 -d "$1/calendar" < "$(dirname "$0")/calendar-public-only.patch"
get "$1" wizards-themes https://codeload.github.com/matthias/pi-roam-wizards-themes/tar.gz/de34e913bb52f83dea3e1e087e44bba30de64623 \
	825931012886c226f7f9d970662681374f6ae78afea96ca5f126af363041b5c1
get "$1" delegates https://registry.npmjs.org/@kthkuang/pi-roam-delegates/-/pi-roam-delegates-0.2.0.tgz \
	9c3e75b881c2d669358c57b070d52d12d7a083eaa58817dd1c7106638e73679a
# Ours until its maker takes it: Claude Code finds the sign-in, and the form says what a delegate does to This device.
patch -p1 --forward --fuzz=0 -d "$1/delegates" < "$(dirname "$0")/delegates-claude-code.patch"
