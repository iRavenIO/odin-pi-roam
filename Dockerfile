# The guest's image: an unmodified Pi Roam from npm at a pinned version, this repository's plugins and a few of others
# beside it.
# Pi Roam is made by Earendil and is MIT licensed; its licence travels inside its package. Nothing of its code is
# changed here: the plugin is a folder Pi Roam loads the way it loads any plugin.

FROM node:26.15.1-bookworm-slim AS plugins
RUN apt-get update && apt-get install -y --no-install-recommends patch
COPY image/plugins.sh image/calendar-public-only.patch image/connections-web-return.patch image/delegates-claude-code.patch /tmp/
RUN sh /tmp/plugins.sh /opt/plugins

FROM node:26.15.1-bookworm-slim

# Pi Roam starts every process of its own with this Node. It needs glibc (there is no musl build) and libatomic. Coding
# shows changes with git; the rest is what its agents and terminals reach for.
RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates curl git jq less libatomic1 openssh-client python3 ripgrep \
	&& rm -rf /var/lib/apt/lists/*

# The pinned tree of image/package-lock.json. No install script runs: esbuild's platform binary comes as a package of
# its own and the two WebAssembly modules ship in theirs.
COPY image/package.json image/package-lock.json /opt/pi-roam/
RUN cd /opt/pi-roam \
	&& npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
	&& npm cache clean --force

# Plugins of other makers, unchanged but for what image/plugins.sh says, each with its licence in its folder. An installation loads those it names in
# pi.json.
COPY --from=plugins /opt/plugins /opt/plugins

# This repository's plugins as folder sources. Nothing else may lie in those folders: Pi Roam refuses to build a plugin
# that holds a node_modules of its own.
COPY plugins/odin-sign-in /opt/odin-sign-in
COPY plugins/odin-desktop /opt/odin-desktop
COPY LICENSE /LICENSE

# The image's own user (1000) runs it. /data is where the chart mounts the volume; the data directory is /data/pi, and
# the key of Pi Roam's file vault is written beside it, on the same volume.
RUN ln -s /opt/pi-roam/node_modules/.bin/pi-roam /usr/local/bin/pi-roam \
	&& chmod 644 /LICENSE \
	&& mkdir -p /data \
	&& chown node:node /data

LABEL org.opencontainers.image.title="odin-pi-roam" \
	org.opencontainers.image.description="An unmodified Pi Roam with the Odin sign-in, Desktop and business plugins, as a guest of an Odin installation" \
	org.opencontainers.image.licenses="Apache-2.0"

ENV HOME=/home/node
USER 1000:1000
EXPOSE 8080
ENTRYPOINT ["pi-roam"]
