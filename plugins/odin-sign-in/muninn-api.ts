// Muninn's read routes, asked with one person's access token. A trust boundary: every value is checked here, and no
// error's text holds a value of an answer or the token. There is no way to name another route or method.

import type { Static } from "@earendil-works/pi-roam/v1";
import type { Recalled, RecallRequest, SearchFound, SearchRequest, Spaces } from "./muninn-kind.ts";

/** A failed read of Muninn. Its text is fixed. */
export class MuninnError extends Error {}

const REQUEST_MS = 30_000;
const BROKEN = "Muninn answered something this plugin cannot read";

export type MuninnAccess = { readonly baseURL: string; readonly token: string; readonly signal?: AbortSignal };

/** The spaces Muninn lets this token read: the person's own and the shared ones. */
export async function listSpaces(access: MuninnAccess): Promise<Static<typeof Spaces>> {
	const answer = await ask(access, "/muninn/v1/spaces");
	const spaces: Static<typeof Spaces>["spaces"] = [];
	for (const one of list(answer.spaces)) {
		if (one.read !== true) continue;
		if (one.kind === "user") spaces.push({ space: "me", kind: "user", name: text(one.name) });
		else if (one.kind === "shared") spaces.push({ space: text(one.id), kind: "shared", name: text(one.name) });
		else throw new MuninnError(BROKEN);
	}
	return { spaces };
}

export async function search(
	access: MuninnAccess,
	{ space = "me", ...question }: Static<typeof SearchRequest>,
): Promise<Static<typeof SearchFound>> {
	const answer = await ask(access, `/muninn/v1/spaces/${space}/search`, question);
	return {
		meaning: answer.meaning === true,
		incomplete: answer.incomplete === true,
		hits: list(answer.hits).map((hit) => ({
			file: text(hit.file),
			path: text(hit.path),
			version: number(hit.version),
			heading: text(hit.heading),
			text: text(hit.text),
			score: number(hit.score),
		})),
	};
}

export async function recall(
	access: MuninnAccess,
	{ space = "me", ...question }: Static<typeof RecallRequest>,
): Promise<Static<typeof Recalled>> {
	const answer = await ask(access, `/muninn/v1/spaces/${space}/memory/recall`, question);
	return {
		meaning: answer.meaning === true,
		incomplete: answer.incomplete === true,
		items: list(answer.items).map((item) => ({
			id: text(item.id),
			at: text(item.at),
			author: text(item.author),
			kind: text(item.kind),
			subject: maybe(item.subject),
			tags: Array.isArray(item.tags) ? item.tags.map(text) : [],
			source: maybe(item.source),
			expires: maybe(item.expires),
			version: number(item.version),
			text: text(item.text),
			score: number(item.score),
		})),
	};
}

async function ask(
	{ baseURL, token, signal }: MuninnAccess,
	path: string,
	question?: Record<string, unknown>,
): Promise<Record<string, unknown>> {
	const timeout = AbortSignal.timeout(REQUEST_MS);
	let answer: Response;
	try {
		answer = await fetch(new URL(path, baseURL), {
			method: question === undefined ? "GET" : "POST",
			headers: {
				authorization: `Bearer ${token}`,
				accept: "application/json",
				...(question === undefined ? {} : { "content-type": "application/json" }),
			},
			...(question === undefined ? {} : { body: JSON.stringify(question) }),
			redirect: "error",
			signal: signal === undefined ? timeout : AbortSignal.any([timeout, signal]),
		});
	} catch {
		throw new MuninnError("Muninn could not be reached");
	}
	if (!answer.ok) {
		await answer.body?.cancel();
		// Muninn gives one answer for what is not there and what this person may not see.
		if (answer.status === 403 || answer.status === 404)
			throw new MuninnError("Muninn has no such space for this person");
		if (answer.status === 401) throw new MuninnError("Muninn no longer accepts this person's consent");
		throw new MuninnError(`Muninn answered ${answer.status}`);
	}
	let value: unknown;
	try {
		value = await answer.json();
	} catch {
		throw new MuninnError(BROKEN);
	}
	if (!isRecord(value)) throw new MuninnError(BROKEN);
	return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function list(value: unknown): Record<string, unknown>[] {
	if (!Array.isArray(value) || !value.every(isRecord)) throw new MuninnError(BROKEN);
	return value;
}

function text(value: unknown): string {
	if (typeof value !== "string") throw new MuninnError(BROKEN);
	return value;
}

function maybe(value: unknown): string | null {
	return value === null || value === undefined ? null : text(value);
}

function number(value: unknown): number {
	if (typeof value !== "number") throw new MuninnError(BROKEN);
	return value;
}
