// The OpenID Connect steps on their own: the PKCE challenge, the single use of an attempt, and the check of an
// identity token against the key the stand-in publishes.

import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { Attempts, challengeOf, newVerifier, Oidc } from "../oidc.ts";
import { CLIENT_ID, type StandIn, startStandIn } from "./stand-in.ts";

let standIn: StandIn;

before(async () => {
	standIn = await startStandIn();
});

after(async () => {
	await standIn.close();
});

const now = () => Math.floor(Date.now() / 1000);

const expected = () => ({ issuer: standIn.issuer, clientId: CLIENT_ID, nonce: "the-nonce", jwks: standIn.jwks });

const claims = (over: Record<string, unknown> = {}) => ({
	iss: standIn.issuer,
	sub: "usr_1",
	aud: CLIENT_ID,
	iat: now(),
	exp: now() + 600,
	nonce: "the-nonce",
	name: "Ann",
	role: "admin",
	...over,
});

it("makes a PKCE challenge of 43 base64url characters", () => {
	const verifier = newVerifier();
	assert.match(verifier, /^[A-Za-z0-9_-]{43,128}$/);
	assert.match(challengeOf(verifier), /^[A-Za-z0-9_-]{43}$/);
});

it("keeps an attempt once, and not past its time", () => {
	const attempts = new Attempts<string>();
	const id = attempts.put("value", 1000, 0);
	assert.equal(attempts.take(id, 500), "value");
	assert.equal(attempts.take(id, 500), undefined);
	const late = attempts.put("value", 1000, 0);
	assert.equal(attempts.take(late, 1000), undefined);
});

it("drops the oldest attempt when there are too many", () => {
	const attempts = new Attempts<number>(2);
	const first = attempts.put(1, 1000, 0);
	attempts.put(2, 1000, 0);
	attempts.put(3, 1000, 0);
	assert.equal(attempts.take(first, 1), undefined);
});

it("reads the claims of a valid identity token", async () => {
	const read = await new Oidc().claims(await standIn.sign(claims()), expected());
	assert.deepEqual(read, { sub: "usr_1", name: "Ann", email: undefined, role: "admin" });
});

for (const [what, over] of [
	["another issuer", () => ({ iss: `${standIn.issuer}/other` })],
	["another client", () => ({ aud: "cli_other" })],
	["another nonce", () => ({ nonce: "another-nonce" })],
	["an expired token", () => ({ exp: now() - 10 })],
	["a token that is not valid yet", () => ({ iat: now() + 3600 })],
] as const) {
	it(`refuses an identity token of ${what}`, async () => {
		await assert.rejects(new Oidc().claims(await standIn.sign(claims(over())), expected()), /identity token/);
	});
}

it("refuses an identity token whose signature was changed", async () => {
	const parts = (await standIn.sign(claims())).split(".");
	const signature = Buffer.from(parts[2] ?? "", "base64url");
	signature[0] = (signature[0] ?? 0) ^ 0xff;
	const token = `${parts[0]}.${parts[1]}.${signature.toString("base64url")}`;
	await assert.rejects(new Oidc().claims(token, expected()), /signature/);
});

it("takes a key that was replaced under its id", async () => {
	let clock = Date.now();
	const oidc = new Oidc(() => clock);
	await oidc.claims(await standIn.sign(claims()), expected());
	await standIn.rotate();
	// The kept key is still in its ten minutes; a minute after the last look the set may be fetched again.
	clock += 61_000;
	const read = await oidc.claims(await standIn.sign(claims()), expected());
	assert.equal(read.sub, "usr_1");
});

it("keeps the endpoints and the keys of one installation only for that installation", async () => {
	const other = await startStandIn();
	try {
		const oidc = new Oidc();
		for (const one of [standIn, other, standIn]) assert.equal((await oidc.endpoints(one.origin)).issuer, one.issuer);

		// Both publish their key under one id, and every look here is within the minute and the ten minutes.
		await oidc.claims(await standIn.sign(claims()), expected());
		const there = { ...expected(), issuer: other.issuer, jwks: other.jwks };
		const forged = await standIn.sign(claims({ iss: other.issuer }));
		await assert.rejects(oidc.claims(forged, there), /signature/);
		assert.equal((await oidc.claims(await other.sign(claims({ iss: other.issuer })), there)).sub, "usr_1");
	} finally {
		await other.close();
	}
});

it("refuses an identity token that is not a JWT", async () => {
	await assert.rejects(new Oidc().claims("not.a.jwt", expected()), /identity token/);
});
