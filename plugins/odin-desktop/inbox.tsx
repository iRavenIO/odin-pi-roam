// What waits for the person: the open requests of Pi's Inbox they may answer, each with the form Pi gives it,
// answered right here, with a link to that chat.

import { Text } from "@earendil-works/elanor-react";
import { type RequestId, RequestInbox, type RequestInboxPage, type Static } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	RequestSheet,
	useAction,
	useHeld,
	useLinks,
	useMe,
	useMessages,
	useRequest,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useState } from "react";
import styles from "./desktop.module.css";
import { messages } from "./messages.ts";

type Waiting = Static<typeof RequestInboxPage>["rows"];

/** Pi's Inbox takes at most this many at once. */
const MOST = 25;

/** The requests, read again whenever the Inbox says it changed; `undefined` until the first answer. */
export function useWaiting(): { readonly rows: Waiting | undefined; readonly error: string | undefined } {
	const person = useMe()?.kind === "person";
	const hold = useHeld(RequestInbox, person ? {} : undefined, ["revision"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const revision = held?.data.revision;
	const { overlap, error } = useAction(held);
	const [rows, setRows] = useState<Waiting>();
	useEffect(() => {
		if (held === undefined || revision === undefined) return;
		let gone = false;
		void overlap((ctx) => held.plain.actionablePage({ limit: MOST }, ctx)).then((reply) => {
			if (!gone && reply.kind === "done") setRows(reply.value.rows);
		});
		return () => {
			gone = true;
		};
	}, [held, revision, overlap]);
	return { rows, error };
}

export function WaitingList({ waiting }: { readonly waiting: ReturnType<typeof useWaiting> }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const { rows, error } = waiting;
	if (error !== undefined) return <ErrorLine text={error} />;
	if (rows === undefined) return null;
	if (rows.length === 0) return <Text render={<p />}>{t("nothingWaits")}</Text>;
	return (
		<ul className={styles.cards}>
			{rows.map(({ request, workspace, place }) => (
				<li className={styles.request} key={request}>
					<Request
						from={
							<a className={styles.source} href={links.href({ kind: "workspace", workspace })}>
								{place.split(" › ").slice(1).join(" › ") || place}
							</a>
						}
						request={request}
					/>
				</li>
			))}
		</ul>
	);
}

function Request({ request, from }: { readonly request: RequestId; readonly from: ReactNode }) {
	return <RequestSheet requester={from} state={useRequest(request)} />;
}
