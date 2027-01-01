// The page's part: the consent form of Muninn. Nothing else of this plugin draws on a signed-in page.

import { defineFacet, type InputOf, Translations } from "@earendil-works/pi-roam/v1";
import type { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import {
	DataObjectIcon,
	type MakeProps,
	RowNote,
	thingPage,
	useMakeState,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { useState } from "react";
import { messages } from "./messages.ts";
import { MUNINN_FLOW, MuninnKind } from "./muninn-kind.ts";

export default defineFacet((_host, self) => {
	thingPage(self, MuninnKind, {
		title: messages.message("muninnTitle"),
		icon: DataObjectIcon,
		views: [],
		configuration: true,
		make: { component: MuninnMake },
	});
	self.contribute(Translations, messages.translations);
});

/** Says who will see what, then asks at Heimdall. Only a consent started in this form counts. */
function MuninnMake({ onState, blocked }: MakeProps<InputOf<typeof MuninnKind>>) {
	const { t } = useMessages(messages);
	const [attempt, setAttempt] = useState<AttemptId | undefined>(undefined);
	useMakeState(
		onState,
		() =>
			attempt === undefined ? { kind: "missing", line: t("muninnFinish") } : { kind: "ready", input: { attempt } },
		[attempt, t],
	);
	return (
		<div inert={blocked}>
			<RowNote>{t("muninnExplain")}</RowNote>
			<RowNote>{t("muninnWhoSees")}</RowNote>
			<SignInResume value="started-here">
				<SignInForm
					flow={MUNINN_FLOW}
					name="Odin"
					onDone={setAttempt}
					onUndone={() => setAttempt(undefined)}
					press="choices"
				/>
			</SignInResume>
		</div>
	);
}
