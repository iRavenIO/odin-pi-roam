# The guest's image: an unmodified Pi Roam from npm at a pinned version, this repository's plugins and a few of others
# beside it.
# Pi Roam is made by Earendil and is MIT licensed; its licence travels inside its package. Nothing of its code is
# changed here: the plugin is a folder Pi Roam loads the way it loads any plugin.

FROM node:26.15.1-bookworm-slim

# Pi Roam starts every process of its own with this Node. It needs glibc (there is no musl build) and libatomic.
RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates libatomic1 \
	&& rm -rf /var/lib/apt/lists/*

# The pinned tree of image/package-lock.json. No install script runs: esbuild's platform binary comes as a package of
# its own and the two WebAssembly modules ship in theirs.
COPY image/package.json image/package-lock.json /opt/pi-roam/
RUN cd /opt/pi-roam \
	&& npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
	&& npm cache clean --force

# Plugins of other makers, unchanged, each with its licence in its folder. An installation loads those it names in
# pi.json. Each is one commit or release, and another content than the one reviewed fails the build.
ADD --checksum=sha256:0b4692a9098f1c3219be1c4a2dddfa6b6c97c7f38f573a6fbd64f3236c9d6313 \
	https://github.com/matthias/pi-roam-wizards-apps/releases/download/v0.1.4/wizards-apps.tar.gz /tmp/plugins/wizards-apps.tgz
ADD --checksum=sha256:22405d7d6128f8a8530b3b91c69f80126e2723c255a06f8a015e06cf950a7610 \
	https://codeload.github.com/matthias/pi-roam-connections/tar.gz/f87a62e905e7f7724a6a8325f79ebe575e54405e /tmp/plugins/connections.tgz
ADD --checksum=sha256:d1a9f63d2c09214c4f6bcf30ea4e31621ab5f173aebd7b9a21fca9e8ea2de51a \
	https://codeload.github.com/Yoliani/pi-roam-stack/tar.gz/78f42c98cf34acb06f05b41e220d4f9df22a2676 /tmp/plugins/stack.tgz
ADD --checksum=sha256:1d721c6a6a613baab1745c56516b55ac44edd59cc72c7cfea268e67495940640 \
	https://codeload.github.com/monk3yd/pi-roam-calendar/tar.gz/2d3c40f48c1b0de5553173d86e06e4a7d7083cbf /tmp/plugins/calendar.tgz
RUN for plugin in wizards-apps connections stack calendar; do \
		mkdir -p "/opt/plugins/$plugin" \
		&& tar -xzf "/tmp/plugins/$plugin.tgz" -C "/opt/plugins/$plugin" --strip-components=1 --no-same-owner || exit 1; \
	done \
	&& rm -r /tmp/plugins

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
