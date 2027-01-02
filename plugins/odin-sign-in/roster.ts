// Odin as the source of this Pi's people and groups. Every pass reads Heimdall's users and groups and reconciles one
// roster scope: Pi Roam makes, renames and removes the people, mirrors the groups, ends the sign-ins of suspended
// users, and keeps the group source connected only while a pass succeeds.

import {
	type Context,
	type PersonId,
	type Reference,
	reportError,
	sleep,
	type Writable,
} from "@earendil-works/pi-roam/v1";
import type { People, PluginGroupSource, PluginRosterScope } from "@earendil-works/pi-roam/v1/server";
import type { SignInFlow, SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { type OdinSettings, sameInstallation } from "./config.ts";
import type { DeviceGuard } from "./device.ts";
import type { FormerOwner } from "./former-owner.ts";
import { listGroups, listUsers, type OdinGroup, type OdinUser } from "./heimdall.ts";
import type { Oidc } from "./oidc.ts";
import { odinSignInPlugin } from "./plugin.ts";

/** The provider's name: the identities and the sign-ins of the people who came through Heimdall. */
export const PROVIDER = "odin";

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
	readonly device: DeviceGuard;
	readonly formerOwner: Reference<typeof FormerOwner>;
};

/** The roster of one Pi: its passes, one at a time. */
export class RosterSync {
	readonly #deps: RosterDeps;
	#running: { readonly settings: OdinSettings; readonly pass: Promise<Pass> } | undefined;

	constructor(deps: RosterDeps) {
		this.#deps = deps;
	}

	/** A pass under the settings in force: the one that runs, or a new one once a pass under earlier ones has ended. */
	async syncNow(context: Context): Promise<Pass> {
		for (;;) {
			const settings = this.#deps.settings();
			if (settings === undefined) return { ok: false, stage: "people" };
			if (this.#running === undefined) return this.#start(settings, context);
			if (sameInstallation(this.#running.settings, settings)) return this.#running.pass;
			await this.#running.pass;
		}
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
				pass = await this.syncNow(context);
				// Dropped, or of settings that are no longer in force: the next one is due now.
				if (!sameInstallation(this.#deps.settings(), settings)) continue;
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

	#start(settings: OdinSettings, context: Context): Promise<Pass> {
		const pass = this.#run(settings, context).finally(() => {
			this.#running = undefined;
		});
		this.#running = { settings, pass };
		return pass;
	}

	async #run(settings: OdinSettings, context: Context): Promise<Pass> {
		try {
			return await this.#pass(settings, context);
		} catch {
			// A thrown value may hold data of an answer: only a fixed text leaves here.
			this.#deps.groupSource.set(null);
			return { ok: false, stage: "people" };
		}
	}

	async #pass(settings: OdinSettings, context: Context): Promise<Pass> {
		const { flow, signIns, people, groupSource, oidc, device, formerOwner } = this.#deps;
		// What Heimdall answered counts for the settings it was asked under. Every wait may outlast them, so this comes
		// right before whatever changes people, groups or sign-ins; a stale pass ends there.
		const stillAsked = () => {
			if (!sameInstallation(this.#deps.settings(), settings))
				throw new Error("the settings changed during the pass");
		};
		const endpoints = await oidc.endpoints(settings.baseURL);
		const source: PluginRosterScope = {
			plugin: odinSignInPlugin.name,
			provider: PROVIDER,
			scope: hostOf(endpoints.issuer),
		};
		const users = await listUsers(settings.serviceURL);
		// The groups first: a list that cannot be read suspends group access before people are enrolled, so that a
		// pass never takes grants away because the group list was missing.
		let groups: OdinGroup[] | undefined;
		try {
			groups = await listGroups(settings.serviceURL);
		} catch {
			groups = undefined;
		}
		if (groups === undefined) groupSource.set(null);
		const owner =
			settings.ownerBinding === "heimdall-owner" ? users.find((user) => user.role === "owner") : undefined;
		// This Pi's owner stays who they are when Heimdall names another: enrolling their identity as a person of the
		// roster would leave the ownership to the next one who signs in as Heimdall's owner.
		const machineOwner = (await people.owner({}, context)).person;
		const bound = await boundTo(flow, machineOwner, context);
		const unbound = settings.ownerBinding === "none";
		const held = owner?.status === "active" ? owner.id : undefined;
		const rightful = held !== undefined && bound.includes(held);
		stillAsked();
		device.ownerIs(unbound || rightful);
		if (bound.length === 0 || rightful) await formerOwner.clear({}, context);
		else await formerOwner.end({}, context);
		for (const subject of bound) {
			if (subject === held) continue;
			stillAsked();
			await flow.revokeIdentity({ provider: PROVIDER, subject }, context);
		}
		const members = users
			.filter((user) => unbound || !bound.includes(user.id))
			.map((user) => ({ subject: user.id, name: user.name }));
		// The handover: an identity leaves this Pi's owner by becoming a person of its own. One that Heimdall deleted
		// becomes one too, and the roster below removes that person again.
		const gone = unbound ? bound.filter((subject) => !users.some((user) => user.id === subject)) : [];
		if (gone.length > 0) {
			stillAsked();
			const detached = gone.map((subject) => ({ subject, name: subject.slice(0, 200) }));
			await flow.syncPeople({ source, members: [...members, ...detached] }, context);
		}
		stillAsked();
		await flow.syncPeople({ source, members, ...(owner === undefined ? {} : { exclude: owner.id }) }, context);
		// A suspended user keeps their person and loses every sign-in: the ones of this identity, and the ones another
		// provider issued for the same person (a device link). Which of this Pi's owner's end was settled above.
		for (const user of users) {
			if (user.status !== "suspended") continue;
			stillAsked();
			await flow.revokeIdentity({ provider: PROVIDER, subject: user.id }, context);
			const person = await flow.personOf({ provider: PROVIDER, subject: user.id }, context);
			stillAsked();
			if (person !== null && person !== machineOwner) await signIns.revokeOf({ persons: [person] }, context);
		}
		if (groups === undefined) return { ok: false, stage: "groups" };
		stillAsked();
		if (groupSource.value === null) groupSource.set({ kind: "connected", source });
		await people.syncPluginGroups({ source, groups: groupsOf(groups, users, settings.roleGroups) }, context);
		stillAsked();
		if (groupSource.value?.kind !== "verified") groupSource.set({ kind: "verified", source });
		return { ok: true };
	}
}

/** The subjects of provider `odin` that are identities of person `person`. */
export async function boundTo(
	flow: Reference<typeof SignInFlow>,
	person: PersonId,
	context: Context,
): Promise<string[]> {
	const found = await flow.identities.ofPerson.page({ person }, 100, context);
	return found.items.filter((identity) => identity.provider === PROVIDER).map((identity) => identity.subject);
}

/** The groups of the roster: Heimdall's own, and one per role somebody has when `roleGroups` is on. */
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
			if (user.role === "") continue;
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
