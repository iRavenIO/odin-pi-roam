// The texts people read.

import { desktopPlugin } from "./plugin.ts";

export const messages = desktopPlugin.messages({
	en: {
		desktop: "Desktop",
		menu: "Menu",
		newChat: "New chat",
		today: "Today",
		inbox: "Inbox",
		inboxCount: (count: number) => `Inbox, ${count} waiting`,
		apps: "Apps",
		agents: "Agents",
		newAgent: "New agent",
		chats: "Chats",
		automations: "Automations",
		connections: "Connections",
		settings: "Settings and people",
		waiting: "Questions for you",
		nothingWaits: "No agent has a question for you.",
		recent: "Recent chats",
		noChats: "No chats yet.",
		intro: "Your company's place for projects, tasks, knowledge and chats with agents. Coding stays as it is beside it.",
		name: "Name",
		create: "Create Desktop",
		none: "There is no Desktop you can open yet. Ask the owner of this Pi to create one or to share it with you.",
		pick: "Choose a Desktop",
	},
});
