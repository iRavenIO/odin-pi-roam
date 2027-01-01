import { createHash } from "node:crypto";
import { allow, constant, deny, type FacetHost, type PiRoamPrincipal, reportError } from "@earendil-works/pi-roam/v1";
import type { SagaSettings } from "./config.ts";
import { TraceSink } from "./trace.ts";

const MAX_DURATION = 86_400_000;

export function serveSaga(host: FacetHost<PiRoamPrincipal>, settings: () => SagaSettings | undefined): void {
	host.serve(
		TraceSink,
		(_params, _principal, { session }) => ({
			record: async (run, context) => {
				const target = settings();
				if (!target) return null;

				const trace = createHash("sha256").update(`${session}:${run.task}`).digest("hex").slice(0, 32);
				const record = (
					index: number,
					kind: string,
					name: string,
					start: number,
					end: number,
					ok: boolean,
					parent?: number,
				) => ({
					trace,
					span: `${trace}:${index}`,
					...(parent === undefined ? {} : { parent: `${trace}:${parent}` }),
					kind,
					name,
					session,
					at: new Date(start).toISOString(),
					ms: Math.min(MAX_DURATION, Math.max(0, end - start)),
					status: ok ? "ok" : "error",
				});
				const spans = [record(0, "agent", "agent.run", run.start, run.end, run.ok)];
				for (const [offset, part] of run.steps.entries()) {
					const parent = part.kind === "turn" ? 0 : part.parent;
					if (part.kind !== "turn" && (parent > offset || run.steps[parent - 1]?.kind !== "turn")) continue;
					const name = part.kind === "turn" ? "agent.turn" : part.kind === "model" ? "model.request" : "tool.call";
					spans.push(
						record(
							offset + 1,
							part.kind === "tool" ? "tool" : "step",
							name,
							part.start,
							part.end,
							part.ok,
							parent,
						),
					);
				}

				try {
					const timeout = AbortSignal.timeout(5_000);
					const signal = context.abortSignal ? AbortSignal.any([timeout, context.abortSignal]) : timeout;
					const response = await fetch(new URL("/saga/v1/spans", target.serviceURL), {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ spans }),
						redirect: "error",
						signal,
					});
					await response.body?.cancel();
					if (response.status !== 202) {
						reportError("Saga did not accept the Odin run trace", new Error(`HTTP ${response.status}`), context);
					}
				} catch {
					// Network errors can include raw endpoint and request data. Report no upstream text.
					reportError("Cannot export Odin run trace", new Error("Saga exporter unavailable"), context);
				}
				return null;
			},
		}),
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ granted: [], session: principal.session })
						: deny("Only session workers may report run traces"),
				),
		},
	);
}
