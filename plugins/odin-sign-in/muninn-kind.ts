// A person's consent for one private session's agents to read Muninn as them. The thing is the consent: made by that
// person in that session, gone with either, and its credential goes with it. Data only: every facet imports it.

import {
	arr,
	bool,
	editor,
	type IdOf,
	int,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import { messages } from "./messages.ts";
import { odinSignInPlugin } from "./plugin.ts";

/** The person's own space or a shared one. Another person's space cannot be asked for. */
const Space = str({ pattern: "^(me|spc_[0-9a-z]{1,64})$" });
const Question = str({ min: 1, max: 2000 });
const Count = int({ min: 1, max: 50 });
const Tags = arr(str({ min: 1, max: 200 }), { max: 16 });
const MaybeText = union([str(), nul()]);

export const Spaces = obj({
	spaces: arr(obj({ space: str(), kind: oneOf("user", "shared"), name: str() })),
});
/** What a search takes; the agents' tool adds which thing it goes through. */
export const SEARCH = {
	space: opt(Space),
	q: Question,
	k: opt(Count),
	prefix: opt(str({ max: 1000 })),
	tags: opt(Tags),
	mode: opt(oneOf("hybrid", "words", "meaning")),
};
export const SearchRequest = obj(SEARCH);
export const SearchFound = obj({
	meaning: bool(),
	incomplete: bool(),
	hits: arr(obj({ file: str(), path: str(), version: int(), heading: str(), text: str(), score: num() })),
});
/** What a recall takes. */
export const RECALL = {
	space: opt(Space),
	q: Question,
	k: opt(Count),
	kinds: opt(arr(str({ min: 1, max: 200 }), { max: 32 })),
	subject: opt(str({ max: 1000 })),
	tags: opt(Tags),
	since: opt(str({ max: 40 })),
};
export const RecallRequest = obj(RECALL);
export const Recalled = obj({
	meaning: bool(),
	incomplete: bool(),
	items: arr(
		obj({
			id: str(),
			at: str(),
			author: str(),
			kind: str(),
			subject: MaybeText,
			tags: arr(str()),
			source: MaybeText,
			expires: MaybeText,
			version: int(),
			text: str(),
			score: num(),
		}),
	),
});

/** Muninn for one session. No method writes, and no method is a person's: only the session's agents read through it. */
export const MuninnKind = odinSignInPlugin.thing("muninn", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	input: obj({ attempt: AttemptId }),
	state: {},
	methods: {
		spaces: method(obj({}), Spaces),
		search: method(SearchRequest, SearchFound),
		recall: method(RecallRequest, Recalled),
	},
	ticks: {
		read: { label: messages.message("muninnTickRead"), for: "people", atLeast: viewer },
		use: {
			label: messages.message("muninnTickUse"),
			for: "agents",
			gives: ["spaces", "search", "recall"],
			atLeast: viewer,
		},
	},
});

/** A consent's id. */
export type MuninnId = IdOf<typeof MuninnKind>;
export const MuninnId = str<MuninnId>();

/** The sign-in flow that asks Heimdall for the person's consent. */
export const MUNINN_FLOW = flowOf(MuninnKind);
