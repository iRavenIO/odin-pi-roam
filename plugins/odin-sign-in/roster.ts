// Odin as the source of this Pi's people and groups. Every pass reads Heimdall's users and groups and reconciles one
// roster scope: Pi Roam makes, renames and removes the people, mirrors the groups, ends the sign-ins of suspended
// users, and keeps the group source connected only while a pass succeeds.

import { type Context, type Reference, reportError, sleep, type Writable } from "@earendil-works/pi-roam/v1";
import type { People, PluginGroupSource, PluginRosterScope } from "@earendil-works/pi-roam/v1/server";
import type { SignInFlow, SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import type { OdinSettings } from "./config.ts";
import { listGroups, listUsers, type OdinGroup, type OdinUser, readKey } from "./heimdall.ts";
import type { Oidc } from "./oidc.ts";
import { odinSignInPlugin } from "./plugin.ts";

/** The provider's name: the identities and the sign-ins of the people who came through Heimdall. */
export const PROVIDER = "odin";

/** How long a successful pass is fresh enough for a sign-in that asks for one. */
const FRESH_MS = 10_000;
/** How long to wait after a failed pass, and while no settings are there. */
const RETRY_MS = 60_000;
/** How long to wait for the settings at the start, and how often. */
const WARMUP_MS = 250;
const WARMUP_TRIES = 40;

type Pass = { readonly ok: true } | { readonly ok: false; readonly stage: "people" | "groups" };

export type RosterDeps = {
	readonly settings: () => OdinSettings | undefined;
	readonly oidc: Oidc;
	readonly flow: Reference<typeof SignInFlow>;
	readonly signIns: Reference<typeof SignIns>;
	readonly people: Reference<typeof People>;
	readonly groupSource: Writable<PluginGroupSource | null>;
};

/** The roster of one Pi: its passes, one at a time. */
export class RosterSync {
	readonly #deps: RosterDeps;
	#lastOkAt = 0;
	#running: Promise<Pass> | undefined;

	constructor(deps: RosterDeps) {
		this.#deps = deps;
	}

	/** A pass now, unless one is running or one succeeded in the last ten seconds; whether the roster is fresh. */
	async syncNow(context: Context): Promise<boolean> {
		const pass = await (this.#running ?? this.#start(context));
		return pass.ok || Date.now() - this.#lastOkAt < FRESH_MS;
	}

	/** The passes of this Pi's life: one at once, then every `refreshMinutes`, a minute after a failure. */
	async loop(context: Context): Promise<void> {
		let failures = 0;
		let warmups = 0;
		for (;;) {
			const settings = this.#deps.settings();
			let pass: Pass = { ok: false, stage: "people" };
			if (settings === undefined) {
				// The settings file is read as this object goes live; a short wait keeps the first pass near the start.
				if (warmups < WARMUP_TRIES) {
					warmups += 1;
					if (!(await pause(WARMUP_MS, context))) return;
					continue;
				}
			} else {
				pass = await (this.#running ?? this.#start(context));
			}
			if (pass.ok) failures = 0;
			else if (settings !== undefined && ++failures === 2)
				reportError(
					`odin: the ${pass.stage} sync still fails`,
					"Heimdall could not be read or the roster could not be applied",
					context,
				);
			const wait = pass.ok ? (settings?.refreshMinutes ?? 5) * 60_000 : RETRY_MS;
			if (!(await pause(wait, context))) return;
		}
	}

	#start(context: Context): Promise<Pass> {
		const running = this.#run(context).finally(() => {
			if (this.#running === running) this.#running = undefined;
		});
		this.#running = running;
		return running;
	}

	async #run(context: Context): Promise<Pass> {
		const settings = this.#deps.settings();
		if (settings === undefined) return { ok: false, stage: "people" };
		try {
			return await this.#pass(settings, context);
		} catch {
			// A thrown value may hold data of an answer: only a fixed text leaves here.
			this.#deps.groupSource.set(null);
			return { ok: false, stage: "people" };
		}
	}

	async #pass(settings: OdinSettings, context: Context): Promise<Pass> {
		const { flow, signIns, people, groupSource, oidc } = this.#deps;
		const key = await readKey(settings.keyFile);
		const endpoints = await oidc.endpoints(settings.baseURL);
		const source: PluginRosterScope = {
			plugin: odinSignInPlugin.name,
			provider: PROVIDER,
			scope: hostOf(endpoints.issuer),
		};
		const users = await listUsers(settings.baseURL, key);
		// The groups first: a list that cannot be read suspends group access before people are enrolled, so that a
		// pass never takes grants away because the group list was missing.
		let groups: OdinGroup[] | undefined;
		try {
			groups = await listGroups(settings.baseURL, key);
		} catch {
			groups = undefined;
		}
		if (groups === undefined) groupSource.set(null);
		const owner =
			settings.ownerBinding === "heimdall-owner" ? users.find((user) => user.role === "owner") : undefined;
		await flow.syncPeople(
			{
				source,
				members: users.map((user) => ({ subject: user.id, name: user.name })),
				...(owner === undefined ? {} : { exclude: owner.id }),
			},
			context,
		);
		// A suspended user keeps their person and loses every sign-in: the ones of this identity, and the ones another
		// provider issued for the same person (a device link).
		for (const user of users) {
			if (user.status !== "suspended") continue;
			await flow.revokeIdentity({ provider: PROVIDER, subject: user.id }, context);
			const person = await flow.personOf({ provider: PROVIDER, subject: user.id }, context);
			if (person !== null) await signIns.revokeOf({ persons: [person] }, context);
		}
		if (groups === undefined) return { ok: false, stage: "groups" };
		if (groupSource.value === null) groupSource.set({ kind: "connected", source });
		await people.syncPluginGroups({ source, groups: groupsOf(groups, users, settings.roleGroups) }, context);
		if (groupSource.value?.kind !== "verified") groupSource.set({ kind: "verified", source });
		this.#lastOkAt = Date.now();
		return { ok: true };
	}
}

/** The groups of the roster: Heimdall's own, and one per role when `roleGroups` is on. */
function groupsOf(
	groups: readonly OdinGroup[],
	users: readonly OdinUser[],
	roleGroups: boolean,
): { subject: string; name: string; members: string[] }[] {
	const wanted = new Map<string, { subject: string; name: string; members: string[] }>();
	for (const group of groups) wanted.set(group.id, { subject: group.id, name: group.name, members: [] });
	for (const user of users) {
		for (const id of user.groups) wanted.get(id)?.members.push(user.id);
	}
	if (roleGroups) {
		const byRole = new Map<string, string[]>();
		for (const user of users) {
			const members = byRole.get(user.role) ?? [];
			members.push(user.id);
			byRole.set(user.role, members);
		}
		for (const [role, members] of byRole) {
			wanted.set(`role:${role}`, { subject: `role:${role}`, name: `odin-${role}`, members });
		}
	}
	return [...wanted.values()];
}

/** The host of an issuer, which names the installation the roster belongs to. */
function hostOf(issuer: string): string {
	try {
		return new URL(issuer).host;
	} catch {
		return issuer;
	}
}

/** Waits `ms`; false when the context ended while waiting. */
async function pause(ms: number, context: Context): Promise<boolean> {
	try {
		await sleep(ms, context);
		return true;
	} catch {
		return false;
	}
}
