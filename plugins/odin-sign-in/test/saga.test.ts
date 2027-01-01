import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { isChordError } from "@earendil-works/pi-roam/v1";
import { person, testHarness } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { TraceSink } from "../trace.ts";
import { startWorld, until } from "./world.ts";

const PLUGIN = fileURLToPath(new URL("..", import.meta.url));
type Span = {
	trace: string;
	span: string;
	parent?: string;
	name: string;
	session: string;
	at: string;
	ms: number;
	status: string;
};

function isSpan(value: unknown): value is Span {
	return (
		value !== null &&
		typeof value === "object" &&
		"trace" in value &&
		typeof value.trace === "string" &&
		"span" in value &&
		typeof value.span === "string" &&
		(!("parent" in value) || typeof value.parent === "string") &&
		"name" in value &&
		typeof value.name === "string" &&
		"session" in value &&
		typeof value.session === "string" &&
		"at" in value &&
		typeof value.at === "string" &&
		"ms" in value &&
		typeof value.ms === "number" &&
		"status" in value &&
		typeof value.status === "string"
	);
}

function spansFrom(body: string): Span[] {
	const value: unknown = JSON.parse(body);
	assert.ok(value && typeof value === "object" && "spans" in value && Array.isArray(value.spans));
	assert.ok(value.spans.every(isSpan));
	return value.spans;
}

it("reports a facts-only Saga trace for each successful or failed agent run", async () => {
	const world = await startWorld({}, { saga: true });
	try {
		const member = await person(world.server, { name: "Ordinary user" }, world.context);
		const page = await world.server.client(member, world.context);
		await assert.rejects(page.get(TraceSink, {}, world.context), (error) => isChordError(error, "forbidden"));
		const harness = await testHarness(world.server, { plugins: [PLUGIN] }, world.context);
		try {
			harness.respond([
				fauxAssistantMessage(fauxToolCall("codemode", { code: 'return "private tool output";' }), {
					stopReason: "toolUse",
				}),
				fauxAssistantMessage("private answer"),
			]);
			await harness.ask("private agent prompt", world.context);
			assert.ok(harness.results().some(({ isError, text }) => !isError && text.includes("private tool output")));
			const [posted] = await until(
				async () => world.standIn.traces,
				(traces) => traces.length > 0,
			);
			assert.ok(posted);
			assert.doesNotMatch(posted, /private|"(?:input|output|arguments)"/);
			const spans = spansFrom(posted);
			const [root, firstTurn, firstModel, tool, secondTurn, secondModel] = spans;
			assert.ok(root && firstTurn && firstModel && tool && secondTurn && secondModel, JSON.stringify(spans));
			assert.deepEqual(
				spans.map(({ name, parent }) => [name, parent]),
				[
					["agent.run", undefined],
					["agent.turn", root.span],
					["model.request", firstTurn.span],
					["tool.call", firstTurn.span],
					["agent.turn", root.span],
					["model.request", secondTurn.span],
				],
			);
			assert.ok(spans.every((span) => span.trace === root.trace && span.session === harness.session));
			assert.ok(spans.every((span) => span.ms >= 0 && Number.isFinite(Date.parse(span.at)) && span.status === "ok"));
			assert.equal(world.standIn.traces.length, 1);

			harness.respond([fauxAssistantMessage("", { stopReason: "error", errorMessage: "private rejection detail" })]);
			await harness.ask("private failed request", world.context);
			const [, failed] = await until(
				async () => world.standIn.traces,
				(traces) => traces.length > 1,
			);
			assert.ok(failed);
			assert.doesNotMatch(failed, /private/);
			const failure = spansFrom(failed);
			assert.deepEqual(
				failure.map(({ name, status }) => [name, status]),
				[
					["agent.run", "error"],
					["agent.turn", "error"],
					["model.request", "error"],
				],
			);
			assert.notEqual(failure[0]?.trace, root.trace, "a later run has its own trace");
		} finally {
			await harness.close(world.context);
		}
	} finally {
		await world.close();
	}
});
