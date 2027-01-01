// Heimdall's users and groups, read through the proxy that adds the installation's key. A trust boundary: every value is
// checked here, and no error's text holds a value of an answer.

/** A user of the installation, as the roster needs it. */
export type OdinUser = {
	readonly id: string;
	readonly name: string;
	readonly status: string;
	readonly role: string;
	readonly groups: readonly string[];
};

/** A group of the installation. */
export type OdinGroup = {
	readonly id: string;
	readonly name: string;
};

/** A failed read of Heimdall. Its text is fixed. */
export class OdinError extends Error {}

const REQUEST_MS = 10_000;
const PAGE = 200;
const MOST_PAGES = 50;

/**
 * Every user the installation lists (the deleted ones are left out by Heimdall), page after page. The proxy of the chart
 * lets through no other query than this one: `limit`, then `cursor`.
 */
export async function listUsers(serviceURL: string): Promise<OdinUser[]> {
	const users: OdinUser[] = [];
	let cursor: string | undefined;
	for (let page = 0; page < MOST_PAGES; page += 1) {
		const query = new URLSearchParams({ limit: String(PAGE) });
		if (cursor !== undefined) query.set("cursor", cursor);
		const answer = await get(`${serviceURL.replace(/\/+$/, "")}/heimdall/v1/users?${query.toString()}`);
		if (!isRecord(answer) || !Array.isArray(answer.users)) throw new OdinError("Heimdall answered no list of users");
		for (const entry of answer.users) users.push(userOf(entry));
		cursor = typeof answer.next_cursor === "string" && answer.next_cursor !== "" ? answer.next_cursor : undefined;
		if (cursor === undefined) return users;
	}
	throw new OdinError("the list of users did not end");
}

/** Every group of the installation. */
export async function listGroups(serviceURL: string): Promise<OdinGroup[]> {
	const answer = await get(`${serviceURL.replace(/\/+$/, "")}/heimdall/v1/groups`);
	if (!isRecord(answer) || !Array.isArray(answer.groups)) throw new OdinError("Heimdall answered no list of groups");
	const groups: OdinGroup[] = [];
	for (const entry of answer.groups) {
		if (!isRecord(entry) || typeof entry.id !== "string" || entry.id === "" || typeof entry.name !== "string")
			throw new OdinError("Heimdall answered a group without an id or a name");
		groups.push({ id: entry.id, name: entry.name });
	}
	return groups;
}

function userOf(entry: unknown): OdinUser {
	if (!isRecord(entry) || typeof entry.id !== "string" || entry.id === "")
		throw new OdinError("Heimdall answered a user without an id");
	const groups: string[] = [];
	for (const group of Array.isArray(entry.groups) ? entry.groups : []) {
		if (typeof group === "string" && group !== "") groups.push(group);
	}
	return {
		id: entry.id,
		name: typeof entry.display_name === "string" && entry.display_name !== "" ? entry.display_name : entry.id,
		status: typeof entry.status === "string" ? entry.status : "active",
		role: typeof entry.role === "string" ? entry.role : "",
		groups,
	};
}

async function get(url: string): Promise<unknown> {
	let answer: Response;
	try {
		answer = await fetch(url, {
			headers: { accept: "application/json" },
			signal: AbortSignal.timeout(REQUEST_MS),
		});
	} catch {
		throw new OdinError("Heimdall could not be reached");
	}
	if (!answer.ok) throw new OdinError(`Heimdall answered ${answer.status}`);
	try {
		return await answer.json();
	} catch {
		throw new OdinError("Heimdall answered something that is not JSON");
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
