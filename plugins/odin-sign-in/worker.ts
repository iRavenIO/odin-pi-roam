import { contribute, defineFacet, reportError } from "@earendil-works/pi-roam/v1";
import { defineExtension, GenerationTask, hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { MuninnKind } from "./muninn-kind.ts";
import { MUNINN_TOOLS } from "./muninn-tools.ts";
import { odinSignInPlugin } from "./plugin.ts";
import { MAX_STEPS, TraceSink, type TraceStep } from "./trace.ts";

type Step = Omit<TraceStep, "end" | "ok"> & { end?: number; ok: boolean };
type Run = {
	start: number;
	steps: Step[];
	turn?: number;
	model?: number;
	tools: Map<number, number>;
};

// The index on the wire is one-based; zero is the run itself.
function step(run: Run, kind: Step["kind"], parent: number, start: number): number | undefined {
	if (run.steps.length === MAX_STEPS) return undefined;
	return run.steps.push({ kind, parent, start, ok: true });
}

function finish(run: Run, index: number | undefined, end: number, ok: boolean): void {
	if (index === undefined) return;
	const current = run.steps[index - 1];
	if (!current || current.end !== undefined) return;
	current.end = end;
	current.ok &&= ok;
	const parent = run.steps[current.parent - 1];
	if (parent && !ok) parent.ok = false;
}

export default defineFacet((host, self) => {
	thingTools(self, MuninnKind, MUNINN_TOOLS);
	contribute(host, odinSignInPlugin.id("traces"), (self) => {
		const sink = self.get(TraceSink, {});
		// Generation task IDs change between turns. The run-end observer clears this conversation before a later run.
		const runs = new Map<number, Run>();
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: odinSignInPlugin.id("traces"),
				hooks: [
					hook(GenerationTask, {
						beforeRequest: (_request, api) => {
							const start = api.now();
							let run = runs.get(api.conversationId);
							if (run) {
								finish(run, run.model, start, false);
								finish(run, run.turn, start, true);
							} else {
								run = { start, steps: [], tools: new Map() };
								runs.set(api.conversationId, run);
							}
							run.turn = step(run, "turn", 0, start);
							run.model = run.turn === undefined ? undefined : step(run, "model", run.turn, start);
							return undefined;
						},
						afterResponse: (response, api) => {
							const run = runs.get(api.conversationId);
							if (run) {
								finish(
									run,
									run.model,
									api.now(),
									response.stopReason !== "aborted" && response.stopReason !== "error",
								);
							}
						},
						onRunEnd: async (result, api, context) => {
							const end = api.now();
							const run = runs.get(api.conversationId);
							if (run) runs.delete(api.conversationId);
							const ok = result.kind === "answered" && result.cut === undefined;
							if (run) {
								finish(run, run.model, end, false);
								for (const index of run.tools.values()) finish(run, index, end, false);
								finish(run, run.turn, end, ok);
							}
							try {
								await sink.record(
									{
										task: result.taskId,
										start: run?.start ?? end,
										end,
										ok,
										steps: run?.steps.map((part) => ({ ...part, end: part.end ?? end })) ?? [],
									},
									context,
								);
							} catch {
								reportError("Cannot send Odin run trace", new Error("Trace sink unavailable"), context);
							}
						},
					}),
					hook(ToolTask, {
						beforeTool: (_call, api) => {
							const run = runs.get(api.conversationId);
							if (run?.turn !== undefined && !run.tools.has(api.taskId)) {
								const index = step(run, "tool", run.turn, api.now());
								if (index !== undefined) run.tools.set(api.taskId, index);
							}
							return undefined;
						},
						afterTool: (_call, result, api) => {
							const run = runs.get(api.conversationId);
							if (run) {
								finish(run, run.tools.get(api.taskId), api.now(), !result.isError);
								run.tools.delete(api.taskId);
							}
							return undefined;
						},
					}),
				],
			}),
		]);
	});
});
