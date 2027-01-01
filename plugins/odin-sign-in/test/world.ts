// A Pi with the plugin beside a stand-in for Heimdall: the settings file in a device policy folder of the test's own.

import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, type TestServer, testServer } from "@earendil-works/pi-roam/v1/testing";
import { CLIENT_ID, type StandIn, type StandInGroup, type StandInUser, startStandIn } from "./stand-in.ts";

const PLUGIN = fileURLToPath(new URL("..", import.meta.url));

export type World = {
	readonly standIn: StandIn;
	readonly server: TestServer;
	readonly context: Context;
	/** The address of the Pi. */
	readonly pi: string;
	/** The device policy's folder. */
	readonly admin: string;
	/** Writes the device policy's settings file again, as a deployment does; the running Pi reads it. */
	configure(settings: Record<string, unknown>): Promise<void>;
	/**
	 * Starts the Pi again on its data: a new pass of the roster runs at once. With `settings`, the device policy's file is
	 * written again while the Pi is down.
	 */
	restart(settings?: Record<string, unknown>): Promise<TestServer>;
	close(): Promise<void>;
};

/** A Pi with the plugin, its settings in a device policy folder of its own, and the users the stand-in lists. */
export async function startWorld(
	roster: { users?: StandInUser[]; groups?: StandInGroup[] } = {},
	settings: Record<string, unknown> = {},
): Promise<World> {
	const standIn = await startStandIn();
	standIn.users = roster.users ?? [];
	standIn.groups = roster.groups ?? [];
	const admin = await mkdtemp(join(tmpdir(), "odin-sign-in-"));
	const configure = (own: Record<string, unknown>) =>
		writeFile(
			join(admin, "odin.sign-in.json"),
			JSON.stringify({
				baseURL: standIn.origin,
				serviceURL: standIn.serviceURL,
				clientId: CLIENT_ID,
				...own,
			}),
		);
	await configure(settings);
	const options = { plugins: [PLUGIN, TEST_MODEL_PROVIDER], admin: { folder: admin } };
	let server = await testServer(options, BACKGROUND_CONTEXT);
	return {
		standIn,
		get server() {
			return server;
		},
		context: BACKGROUND_CONTEXT,
		admin,
		configure,
		get pi() {
			return `http://127.0.0.1:${server.port}`;
		},
		restart: async (own) => {
			if (own !== undefined) {
				await server.stop(BACKGROUND_CONTEXT);
				await configure(own);
			}
			server = await server.restart(BACKGROUND_CONTEXT);
			return server;
		},
		close: async () => {
			await server.close(BACKGROUND_CONTEXT);
			await standIn.close();
		},
	};
}

/** What a sign-in through Heimdall came to: the page of the callback, and the sign-in token when one was issued. */
export type SignedIn = {
	/** The status of the callback's answer and its page. */
	readonly status: number;
	readonly page: string;
	/** The address of the callback, to ask it a second time. */
	readonly callback?: string;
	/** The hand-over id the page was given, spent by `token`. */
	readonly handover?: string;
	/** The sign-in token, once the page fetched it. */
	readonly token?: string;
};

/** Signs in at `world.pi` through the stand-in, as a browser would: start, Heimdall, callback, hand-over. */
export async function signIn(
	world: World,
	identity?: { sub: string; name?: string; email?: string; role?: string },
): Promise<SignedIn> {
	if (identity !== undefined) world.standIn.next = identity;
	const start = await fetch(`${world.pi}/_pi-roam/sign-in/odin/`, { redirect: "manual" });
	if (start.status !== 302) return { status: start.status, page: await start.text() };
	const back = await fetch(start.headers.get("location") ?? "", { redirect: "manual" });
	if (back.status !== 302) return { status: back.status, page: await back.text() };
	const callback = back.headers.get("location") ?? "";
	const answer = await fetch(callback, { redirect: "manual" });
	const page = await answer.text();
	const handover = /handover: "([A-Za-z0-9_-]+)"/.exec(page)?.[1];
	if (answer.status !== 200 || handover === undefined) return { status: answer.status, page, callback };
	const token = await fetch(`${world.pi}/_pi-roam/sign-in/odin/token`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ handover }),
	});
	const held = (await token.json()) as { token?: string };
	return {
		status: answer.status,
		page,
		callback,
		handover,
		...(held.token === undefined ? {} : { token: held.token }),
	};
}

/** Whether `token` still signs in at the Pi. */
export async function signedIn(world: World, token: string): Promise<boolean> {
	const answer = await fetch(`${world.pi}/_pi-roam/signed-in`, { headers: { authorization: `Bearer ${token}` } });
	return answer.status === 200;
}

/** Waits for `what` to answer something `done` accepts. */
export async function until<T>(what: () => Promise<T>, done: (value: T) => boolean, ms = 30_000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const value = await what();
		if (done(value)) return value;
		if (Date.now() > end) throw new Error("timed out");
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}
