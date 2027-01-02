// The Desktop app: its sidebar beside what the address names. Chats are Coding's own start composer and session frame,
// every other target its own view, so nothing a plugin draws is drawn again here.

import { Button, Drawer, Heading, IconButton, Sidebar, Text } from "@earendil-works/elanor-react";
import { mayMake, PI_WORKSPACE, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AppCannotShow,
	type AppProps,
	ErrorLine,
	HostedView,
	InputRow,
	MenuIcon,
	RowList,
	Settings,
	type Target,
	useAction,
	useLinks,
	useMessages,
	useNarrowViewport,
	useRolePlaces,
	useSelection,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import { SessionFrame, StartComposer } from "@earendil-works/pi-roam/v1/web/coding";
import { markOf, reasonOf, SessionMark, TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useState } from "react";
import { Desktop, DesktopApp, RecentChats, TASKS } from "./contract.ts";
import styles from "./desktop.module.css";
import { useWaiting, WaitingList } from "./inbox.tsx";
import { messages } from "./messages.ts";
import type { Screen } from "./route.ts";
import { DesktopSidebar } from "./sidebar.tsx";

const PI = ["makes"] as const;
const RECENT = 6;
const NO_PIECE: readonly string[] = [];

export function DesktopAppView(props: AppProps<Screen>) {
	const { root, focus, route } = props;
	if (root !== null) return <Frame {...props} root={root} />;
	// Home, or Switch app's pick at Pi itself: the way in. Anything else lies above every Desktop.
	return focus === null || (focus.kind === "workspace" && route.value !== "settings") ? (
		<Entry />
	) : (
		<Above {...props} focus={focus} />
	);
}

/** What belongs to all of Pi, such as a person's automations or Pi's own settings, beside the person's Desktop. */
function Above(props: AppProps<Screen> & { readonly focus: Target }) {
	const { desktops, error } = useDesktops();
	if (error !== undefined) return <ErrorLine text={error} />;
	if (desktops === undefined) return null;
	const [first] = desktops;
	if (first === undefined) return <AppCannotShow app={DesktopApp} target={props.focus} />;
	return <Frame {...props} root={first.workspace} />;
}

function Frame({ root, path, focus, route }: AppProps<Screen> & { readonly root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const [open, setOpen] = useState(false);
	const waiting = useWaiting();
	const shown = focus ?? ({ kind: "workspace", workspace: root } as const);
	const sidebar = (
		<DesktopSidebar root={root} screen={route.value} shown={shown} waiting={waiting.rows?.length ?? 0} />
	);
	const at = shown.kind === "workspace" ? path.findLast(({ workspace }) => workspace === shown.workspace) : undefined;
	const atRoot = shown.kind === "workspace" && shown.workspace === root;
	return (
		<div className={styles.app}>
			{narrow ? (
				<>
					<TitleBarItem>
						<IconButton
							aria-label={t("menu")}
							density="compact"
							hierarchy="tertiary"
							onClick={() => setOpen(true)}
						>
							<MenuIcon />
						</IconButton>
					</TitleBarItem>
					<Drawer.Root onOpenChange={setOpen} open={open} swipeDirection="left">
						<Drawer.Portal>
							<Drawer.Backdrop />
							<Drawer.Viewport>
								{/* A press on a row leaves for its screen. */}
								<Drawer.Popup className={styles.drawer} onClick={() => setOpen(false)}>
									<Drawer.Title className={styles.hidden}>{t("desktop")}</Drawer.Title>
									{sidebar}
								</Drawer.Popup>
							</Drawer.Viewport>
						</Drawer.Portal>
					</Drawer.Root>
				</>
			) : (
				<Sidebar.Root className={styles.sidebar}>
					<Sidebar.Content>{sidebar}</Sidebar.Content>
				</Sidebar.Root>
			)}
			<main className={styles.main}>
				{route.value === "settings" && shown.kind !== "person" && shown.kind !== "group" ? (
					<div className={styles.page}>
						<Settings target={shown} />
					</div>
				) : atRoot && route.value === "new" ? (
					<div className={styles.start}>
						<StartComposer place={root} />
					</div>
				) : atRoot && route.value === "inbox" ? (
					<div className={styles.page}>
						<Heading level={1} size={3}>
							{t("inbox")}
						</Heading>
						<WaitingList waiting={waiting} />
					</div>
				) : atRoot ? (
					<Today root={root} waiting={waiting} />
				) : at?.kind === SessionWorkspace.name ? (
					<SessionFrame key={at.workspace} session={sessionOf(at.workspace)} />
				) : (
					<div className={styles.hosted}>
						<HostedView
							onPiece={(piece, how) =>
								how === "push" ? route.go("focus", piece) : route.replace("focus", piece)
							}
							piece={route.inner}
							target={shown}
						/>
					</div>
				)}
			</main>
		</div>
	);
}

function Today({ root, waiting }: { readonly root: WorkspaceId; readonly waiting: ReturnType<typeof useWaiting> }) {
	const { t, locale } = useMessages(messages);
	const links = useLinks();
	const chats = useSelection(RecentChats, { workspace: root });
	const things = useThings(root);
	const tasks = things.kind === "ready" ? things.rows.find(({ kind }) => kind === TASKS)?.thing : undefined;
	return (
		<div className={styles.today}>
			<header>
				<Text className={styles.quiet} render={<p />}>
					{new Date().toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" })}
				</Text>
				<Heading level={1} size={3}>
					{t("today")}
				</Heading>
			</header>
			<section>
				<Heading level={2} size={5}>
					{t("waiting")}
				</Heading>
				<WaitingList waiting={waiting} />
			</section>
			<section>
				<Heading level={2} size={5}>
					{t("recent")}
				</Heading>
				{chats.kind !== "ready" ? null : chats.rows.length === 0 ? (
					<Text render={<p />}>{t("noChats")}</Text>
				) : (
					<ul className={styles.cards}>
						{chats.rows.slice(0, RECENT).map((row) => (
							<li key={row.row}>
								<a className={styles.card} href={links.href({ kind: "workspace", workspace: row.row })}>
									<span className={styles.cardTitle}>{row.name}</span>
									<span className={styles.quiet}>
										<SessionMark reason={reasonOf(row)} status={markOf(row)} /> <TimeAgo at={row.touchedAt} />
									</span>
								</a>
							</li>
						))}
					</ul>
				)}
			</section>
			{tasks === undefined ? null : <Tasks target={{ kind: "thing", workspace: root, thing: tasks }} />}
		</div>
	);
}

/** The Tasks app itself: what is opened in it opens on its own page. */
function Tasks({ target }: { readonly target: Target }) {
	const links = useLinks();
	return (
		<section>
			<HostedView
				onPiece={(piece) => links.open(target, { kind: "piece", piece })}
				piece={NO_PIECE}
				target={target}
			/>
		</section>
	);
}

/** The Desktops the person may open, `undefined` until they are known. Pi itself may be closed to them. */
function useDesktops() {
	const places = useRolePlaces(PI_WORKSPACE, { containers: true });
	return {
		desktops: places.kind === "ready" ? places.rows.filter(({ kind }) => kind === Desktop.name) : undefined,
		error: places.kind === "failed" ? places.error : undefined,
	};
}

/** From Home: into the person's Desktop, to a choice where there are several, or to making the first one. */
function Entry() {
	const { t } = useMessages(messages);
	const links = useLinks();
	const { desktops, error } = useDesktops();
	const pi = useWorkspace(PI_WORKSPACE, PI);
	const only = desktops?.length === 1 ? desktops[0]?.workspace : undefined;
	useEffect(() => {
		if (only !== undefined) links.replace({ kind: "workspace", workspace: only });
	}, [only, links]);
	if (error !== undefined) return <ErrorLine text={error} />;
	if (desktops === undefined || only !== undefined || pi.kind === "loading") return null;
	return (
		<div className={styles.page}>
			<Heading level={1} size={3}>
				{desktops.length > 0 ? t("pick") : t("desktop")}
			</Heading>
			{desktops.length > 0 ? (
				<ul className={styles.cards}>
					{desktops.map(({ workspace, name }) => (
						<li key={workspace}>
							<a className={styles.card} href={links.href({ kind: "workspace", workspace })}>
								<span className={styles.cardTitle}>{name}</span>
							</a>
						</li>
					))}
				</ul>
			) : pi.kind === "ready" && mayMake(pi.held.data.makes, Desktop) ? (
				<Create />
			) : (
				<Text render={<p />}>{t("none")}</Text>
			)}
		</div>
	);
}

function Create() {
	const { t } = useMessages(messages);
	const links = useLinks();
	const pi = useWorkspace(PI_WORKSPACE, []);
	const making = useAction(pi.kind === "ready" ? pi.held : undefined);
	const [name, setName] = useState("");
	return (
		<>
			<Text render={<p />}>{t("intro")}</Text>
			<RowList>
				<InputRow label={t("name")} onChange={setName} value={name} />
			</RowList>
			<Button
				disabled={name.trim() === ""}
				onClick={() =>
					void making.run(async (ctx) => {
						if (pi.kind !== "ready") return;
						const { workspace } = await pi.held.can.make!.makeWorkspace(
							{ kind: Desktop.name, name: name.trim(), input: {} },
							ctx,
						);
						links.replace({ kind: "workspace", workspace });
					})
				}
				pending={making.pending}
			>
				{t("create")}
			</Button>
			<ErrorLine text={making.error} />
		</>
	);
}
