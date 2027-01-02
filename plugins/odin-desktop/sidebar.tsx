// Desktop's sidebar: its own screens, the apps of the place, its agents and its last chats. Every row is a link that
// stays in Desktop.

import { Button, SideNavigation } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	AddThing,
	HomeIcon,
	InboxIcon,
	LinkIcon,
	SettingsIcon,
	SmartToyIcon,
	type Target,
	useLinks,
	useMessages,
	useMessageText,
	useRegistry,
	useSelection,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { MeModalRoute } from "@earendil-works/pi-roam/v1/web/chrome";
import { ThingPages, targetKey, useModalRouteHref } from "@earendil-works/pi-roam/v1/web/kit";
import { PreferenceSections } from "@earendil-works/pi-roam/v1/web/preferences";
import { markOf, reasonOf, SessionMark } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComponentType, type ReactNode, useState } from "react";
import { AGENTS_GUIDE, useDelegates } from "./agents-guide.tsx";
import { AGENT, APPS, AUTOMATIONS, CALENDAR, RecentChats } from "./contract.ts";
import styles from "./desktop.module.css";
import { messages } from "./messages.ts";
import { desktopRoute, type Screen } from "./route.ts";

const PLACE = ["children", "makes"] as const;
const CHATS = 12;
/** The section the Connections plugin adds to a person's own settings. */
const CONNECTIONS = "connections";
const ORDER = ["wizards.projects.app", "wizards.tasks.app", CALENDAR, ...APPS.map(({ kind }) => kind)];

function Row({
	href,
	current,
	icon: Icon,
	end,
	children,
}: {
	readonly href: string;
	readonly current: boolean;
	readonly icon?: ComponentType | undefined;
	readonly end?: ReactNode;
	readonly children: ReactNode;
}) {
	return (
		<SideNavigation.Item>
			<SideNavigation.Link active={current} href={href}>
				<span className={styles.row}>
					{Icon === undefined ? null : <Icon />}
					<span className={styles.rowName}>{children}</span>
					{end}
				</span>
			</SideNavigation.Link>
		</SideNavigation.Item>
	);
}

function Group({ title, children }: { readonly title?: string; readonly children: ReactNode }) {
	return (
		<section className={styles.group}>
			{title === undefined ? null : <h2 className={styles.groupTitle}>{title}</h2>}
			<SideNavigation.List>{children}</SideNavigation.List>
		</section>
	);
}

export function DesktopSidebar({
	root,
	shown,
	screen,
	waiting,
}: {
	readonly root: WorkspaceId;
	readonly shown: Target | null;
	readonly screen: Screen;
	readonly waiting: number;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const modal = useModalRouteHref();
	const connections = useRegistry(PreferenceSections)?.some(({ name }) => name === CONNECTIONS) ?? false;
	const delegates = useDelegates();
	const here = { kind: "workspace", workspace: root } as const;
	const at = (to: Screen) => links.href(here, { kind: "piece", piece: desktopRoute.format(to) });
	const current = shown === null ? undefined : targetKey(shown);
	const atRoot = current === targetKey(here);
	return (
		<SideNavigation.Root aria-label={t("desktop")} className={styles.navigation}>
			<Group>
				<Row current={atRoot && screen === "new"} href={at("new")} icon={AddIcon}>
					{t("newChat")}
				</Row>
				<Row current={atRoot && screen === "focus"} href={at("focus")} icon={HomeIcon}>
					{t("today")}
				</Row>
				<Row
					current={atRoot && screen === "inbox"}
					end={waiting > 0 ? <span className={styles.count}>{waiting}</span> : null}
					href={at("inbox")}
					icon={InboxIcon}
				>
					{waiting > 0 ? <span title={t("inboxCount", waiting)}>{t("inbox")}</span> : t("inbox")}
				</Row>
			</Group>
			<Apps current={current} root={root} />
			<Agents current={current} root={root} />
			<Chats current={current} root={root} />
			<Group>
				{connections ? (
					<Row current={false} href={modal(MeModalRoute, [CONNECTIONS])} icon={LinkIcon}>
						{t("connections")}
					</Row>
				) : null}
				{delegates ? (
					<Row current={false} href={modal(MeModalRoute, [AGENTS_GUIDE])} icon={SmartToyIcon}>
						{t("guide")}
					</Row>
				) : null}
				<Row current={atRoot && screen === "settings"} href={at("settings")} icon={SettingsIcon}>
					{t("settings")}
				</Row>
			</Group>
		</SideNavigation.Root>
	);
}

/** Every thing with a page of its own that is in the place or comes down to it: a plugin added later shows by itself. */
function Apps({ root, current }: { readonly root: WorkspaceId; readonly current: string | undefined }) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const links = useLinks();
	const pages = useRegistry(ThingPages);
	const things = useThings(root);
	if (things.kind !== "ready" || pages === undefined) return null;
	const rank = (kind: string) => (ORDER.indexOf(kind) + ORDER.length + 1) % (ORDER.length + 1);
	// The nearest comes last. Pi has a calendar too, and the Desktop's own takes its place.
	const calendar = things.rows.findLast(({ kind }) => kind === CALENDAR)?.thing;
	const rows = things.rows
		.filter(({ kind, thing }) => kind !== CALENDAR || thing === calendar)
		.flatMap((row) => {
			const page = pages.get(row.kind)?.value;
			const shows = page !== undefined && page.views.length > 0;
			return shows && (!page.configuration || row.kind === AUTOMATIONS) ? [{ ...row, page }] : [];
		})
		.sort((a, b) => rank(a.kind) - rank(b.kind));
	return (
		<Group title={t("apps")}>
			{rows.map(({ thing, kind, name, page }) => {
				const target = { kind: "thing", workspace: root, thing } as const;
				return (
					<Row current={current === targetKey(target)} href={links.href(target)} icon={page.icon} key={thing}>
						{kind === AUTOMATIONS ? t("automations") : kind === CALENDAR && page.title ? text(page.title) : name}
					</Row>
				);
			})}
		</Group>
	);
}

/** The place's long-lived agents, and the way to make one. Nothing where the plugin for them isn't there. */
function Agents({ root, current }: { readonly root: WorkspaceId; readonly current: string | undefined }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const [adding, setAdding] = useState(false);
	const place = useWorkspace(root, PLACE);
	if (place.kind !== "ready") return null;
	const { children, makes } = place.held.data;
	const agents = children.rows.filter(({ kind }) => kind === AGENT);
	const kind = makes.find((name) => name === AGENT);
	if (agents.length === 0 && kind === undefined) return null;
	return (
		<Group title={t("agents")}>
			{agents.map(({ workspace, name }) => {
				const target = { kind: "workspace", workspace } as const;
				return (
					<Row
						current={current === targetKey(target)}
						href={links.href(target)}
						icon={SmartToyIcon}
						key={workspace}
					>
						{name}
					</Row>
				);
			})}
			{kind === undefined ? null : (
				<SideNavigation.Item>
					<Button
						className={styles.add}
						hierarchy="tertiary"
						iconStart={<AddIcon />}
						onClick={() => setAdding(true)}
					>
						{t("newAgent")}
					</Button>
				</SideNavigation.Item>
			)}
			{adding && kind !== undefined ? (
				<AddThing
					onAdded={(added) => {
						setAdding(false);
						if (added.kind === "workspace") links.open({ kind: "workspace", workspace: added.workspace });
					}}
					onClose={() => setAdding(false)}
					start={{ kind }}
					workspace={root}
				/>
			) : null}
		</Group>
	);
}

function Chats({ root, current }: { readonly root: WorkspaceId; readonly current: string | undefined }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const chats = useSelection(RecentChats, { workspace: root });
	if (chats.kind !== "ready" || chats.rows.length === 0) return null;
	return (
		<Group title={t("chats")}>
			{chats.rows.slice(0, CHATS).map((row) => {
				const target = { kind: "workspace", workspace: row.row } as const;
				return (
					<Row
						current={current === targetKey(target)}
						end={<SessionMark reason={reasonOf(row)} status={markOf(row)} />}
						href={links.href(target)}
						key={row.row}
					>
						{row.name}
					</Row>
				);
			})}
		</Group>
	);
}
