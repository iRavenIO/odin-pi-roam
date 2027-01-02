// Desktop's kind of place, its app, and the chats its sidebar lists.

import { editor, obj } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { desktopPlugin } from "./plugin.ts";

export const DesktopApp = desktopPlugin.app("app");

/** A Desktop: its people, its business apps, its chats. */
export const Desktop = desktopPlugin.workspace("desktop", {
	leaf: false,
	make: { atLeast: editor, for: "people" },
	input: obj({}),
});

/** The chats in a Desktop and in the projects and agents below it, the last used first. */
export const RecentChats = desktopPlugin.selection("recent-chats", {
	kinds: [SessionWorkspace],
	depth: "everything",
	sort: [{ by: "touchedAt", dir: "desc" }],
});

/** Kinds of other plugins that Desktop names, by name for the same reason. */
export const TASKS = "wizards.tasks.app";
export const CALENDAR = "monk3yd.calendar.hub";
export const AUTOMATIONS = "edgardo.automations.page";
export const AGENT = "edgardo.captains.captain";

/**
 * The business apps a new Desktop is made with, by the name of their kind, where this Pi has them: plugins of their own,
 * so a name that isn't installed is passed over.
 */
export const APPS: readonly { readonly kind: string; readonly name: string }[] = [
	{ kind: "wizards.projects.app", name: "Projects" },
	{ kind: TASKS, name: "Tasks" },
	{ kind: CALENDAR, name: "Calendar" },
	{ kind: "wizards.knowledge.app", name: "Knowledge" },
	{ kind: "wizards.contacts.app", name: "Contacts" },
	{ kind: "wizards.organization.app", name: "Company" },
	{ kind: "wizards.time.app", name: "Time" },
	{ kind: "wizards.setup.app", name: "Setup" },
];
