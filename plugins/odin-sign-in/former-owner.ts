// The sign-ins of this Pi's owner once Heimdall names somebody else, or nobody, as its own.
//
// Pi Roam signs its owner in three ways: as the Odin identity bound to them, by a device link they made on a page, and
// by an owner link, which only somebody with a shell on the server can make. All of them end, and so do the links not
// used yet. What stays is the way back for whoever runs the server: an owner link made afterwards signs in, and that
// sign-in lasts.

import {
	BACKGROUND_CONTEXT,
	type EpochMs,
	epochNow,
	type FacetHost,
	int,
	method,
	obj,
	type PersonId,
	type PiRoamPrincipal,
	str,
} from "@earendil-works/pi-roam/v1";
import { People, ServerCommands, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { MySignIns } from "@earendil-works/pi-roam/v1/sign-in";
import { odinSignInPlugin } from "./plugin.ts";

/** Pi Roam's provider and command of the owner link (its sign-in plugin's `owner.ts`). */
const OWNER_LINKS = { provider: "owner", command: "owner-link" } as const;

/** When the owner's sign-ins were ended, while Heimdall's owner is not this Pi's: one row, or none. */
const Ended = odinSignInPlugin.table("former-owner", {
	version: 1,
	columns: { person: str<PersonId>(), at: int<EpochMs>() },
	key: ["person"],
});

export const FormerOwner = odinSignInPlugin.local("former-owner", {
	version: 1,
	params: {},
	members: {
		/** Ends every sign-in of this Pi's owner but those by an owner link made since the first call. */
		end: method(obj({})),
		/** Heimdall's owner is this Pi's again. */
		clear: method(obj({})),
	},
});

export function serveFormerOwner(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(FormerOwner, (_params, self) => {
		const rows = self.table(Ended);
		const people = self.get(People, {});
		const signIns = self.get(SignIns, {});
		const runtime = self.registry(ServerRuntime);
		const commands = self.registry(ServerCommands);
		return {
			end: async (_args, ctx) => {
				const { person } = await people.owner({}, ctx);
				let at = (await self.tx((tx) => tx.get(rows, { person }), ctx))?.at;
				if (at === undefined) {
					// A new link of either kind takes the place of the one before, and nobody is told these two.
					await commands.value.get(OWNER_LINKS.command)?.run(ctx);
					const port = runtime.value.listening()?.port;
					await runtime.value.host.root(
						async (own) =>
							(await own.get(MySignIns, {})).linkDevice({ origin: `http://127.0.0.1:${port ?? 80}` }, own),
						ctx,
						{ principal: { kind: "person", person, name: "" } },
					);
					await signIns.revokeOf({ persons: [person] }, ctx);
					const ended = epochNow();
					at = ended;
					await self.tx(async (tx) => tx.put(rows, { person, at: ended }), BACKGROUND_CONTEXT);
				}
				const found = [];
				let after: string | undefined;
				do {
					const page = await signIns.rows.ofPersonByLastUse.page(
						{ person },
						100,
						ctx,
						after === undefined ? {} : { after },
					);
					found.push(...page.items);
					after = page.next;
				} while (after !== undefined);
				for (const { signIn, provider, createdAt } of found) {
					if (provider !== OWNER_LINKS.provider || createdAt <= at) await signIns.revoke({ person, signIn }, ctx);
				}
				return null;
			},
			clear: async (_args, ctx) => {
				const { person } = await people.owner({}, ctx);
				await self.tx(async (tx) => tx.delete(rows, { person }), ctx);
				return null;
			},
		};
	});
}
