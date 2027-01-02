// The section of a person's own settings that says how the agents on their computer, such as Claude Code and Codex, come to work here. The
// way in is the Delegates plugin's, and only the owner can open it; this says so where everybody looks.

import { ButtonLink, CopyButton, Heading, Stack } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, PublicBase } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	PiSettings,
	RowList,
	RowNote,
	useHeld,
	useLinks,
	useMessages,
	useRegistry,
	useWorkspace,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import { OMP_CLIENT_PATH } from "./plugin.ts";

export const AGENTS_GUIDE = "outside-agents";

/** The Delegates plugin's row in the owner's settings, and the path its agents come to. */
const DELEGATES = "kthkuang.delegates.delegates";
const MCP_PATH = "/x/delegates";
/** What the agents call this Pi. */
const SERVER = "pi-room";

const HOST = ["host"] as const;
const PI = ["info"] as const;

/** Whether this Pi lets agents in from outside. */
export const useDelegates = (): boolean => useRegistry(PiSettings)?.some(({ part }) => part === DELEGATES) ?? false;

/** What to type for each agent, for a Pi at `origin`. */
export function commandsFor(origin: string) {
	const address = new URL(MCP_PATH, origin).href;
	return {
		claude: [`claude mcp add --transport http --scope user ${SERVER} ${address}`, `claude mcp login ${SERVER}`],
		codex: [`codex mcp add ${SERVER} --url ${address}`, `codex mcp login ${SERVER}`],
		pi: [`pi mcp add ${SERVER} --url ${address}`, `pi mcp login ${SERVER}`],
		openCode: [`opencode mcp add --global --url ${address} ${SERVER}`, `opencode mcp auth ${SERVER}`],
		omp: [
			JSON.stringify({
				mcpServers: {
					[SERVER]: { type: "http", url: address, oauth: { clientId: new URL(OMP_CLIENT_PATH, origin).href } },
				},
			}),
			`/mcp reauth ${SERVER}`,
		],
	} as const;
}

export function AgentsGuide() {
	const { t } = useMessages(messages);
	const links = useLinks();
	const delegates = useDelegates();
	const base = useHeld(PublicBase, {}, HOST);
	const pi = useWorkspace(PI_WORKSPACE, PI);
	if (!delegates) return <RowNote>{t("guideNone")}</RowNote>;
	if (base.kind === "failed") return <ErrorLine text={base.error} />;
	if (base.kind !== "ready") return null;
	const { claude, codex, pi: piLines, openCode, omp } = commandsFor(base.held.data.host ?? location.origin);
	const info = pi.kind === "ready" ? pi.held.data.info : undefined;
	return (
		<Stack gap="medium">
			<RowNote>{t("guideWhat")}</RowNote>
			<Heading level={3}>{t("guideCode")}</Heading>
			<RowNote>{t("guideCodeOwner")}</RowNote>
			<RowNote>{t("guideCodeOther")}</RowNote>
			{info?.present ? (
				<ButtonLink
					hierarchy="secondary"
					href={links.href({ kind: "workspace", workspace: info.workspace }, { kind: "settings" })}
				>
					{t("guideOpen")}
				</ButtonLink>
			) : null}
			<Commands title={t("guideClaude")} lines={claude} />
			<RowNote>{t("guideClaudeApp")}</RowNote>
			<Commands title={t("guideCodex")} lines={codex} />
			<Commands title={t("guidePi")} lines={piLines} />
			<Commands title={t("guideOpenCode")} lines={openCode} />
			<Commands title={t("guideOmp")} lines={omp} labels={[t("guideOmpFile"), t("guideOmpSignIn")]} />
			<RowNote>{t("guideOmpMerge")}</RowNote>
			<RowNote>{t("guideEnter")}</RowNote>
			<Heading level={3}>{t("guideTry")}</Heading>
			<RowNote>{t("guideTryWhat")}</RowNote>
			<Heading level={3}>{t("guideTrouble")}</Heading>
			<RowNote>{t("guideNoCode")}</RowNote>
			<RowNote>{t("guideLate")}</RowNote>
			<RowNote>{t("guideFiles")}</RowNote>
		</Stack>
	);
}

function Commands({
	title,
	lines,
	labels,
}: {
	readonly title: string;
	readonly lines: readonly string[];
	readonly labels?: readonly string[];
}) {
	const { t } = useMessages(messages);
	return (
		<>
			<Heading level={3}>{title}</Heading>
			<RowList>
				{lines.map((line, at) => (
					<ValueRow
						control={<CopyButton aria-label={t("guideCopy", line)} copiedLabel={t("guideCopied")} value={line} />}
						description={<code>{line}</code>}
						key={line}
						label={labels?.[at] ?? t(at === 0 ? "guideAdd" : "guideSignIn")}
					/>
				))}
			</RowList>
		</>
	);
}
