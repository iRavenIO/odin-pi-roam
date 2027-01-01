import { arr, bool, int, method, obj, oneOf, Server, SessionId, type Static } from "@earendil-works/pi-roam/v1";
import { odinSignInPlugin } from "./plugin.ts";

// Saga takes at most 100 records, including the run itself.
export const MAX_STEPS = 99;
const Time = int({ min: 0, max: 8_640_000_000_000_000 });
const Step = obj({
	kind: oneOf("turn", "model", "tool"),
	parent: int({ min: 0, max: MAX_STEPS }),
	start: Time,
	end: Time,
	ok: bool(),
});
const Run = obj({
	task: int({ min: 1, max: Number.MAX_SAFE_INTEGER }),
	start: Time,
	end: Time,
	ok: bool(),
	steps: arr(Step, { max: MAX_STEPS }),
});
export type TraceStep = Static<typeof Step>;

// A worker never nominates a session or sees the credential. The server derives the session from admission.
export const TraceSink = odinSignInPlugin.remote("trace", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	methods: { record: method(Run) },
});
