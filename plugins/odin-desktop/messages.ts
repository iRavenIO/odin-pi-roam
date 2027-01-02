// The texts people read.

import { desktopPlugin } from "./plugin.ts";

export const messages = desktopPlugin.messages({
	en: {
		desktop: "Desktop",
		coding: "Coding",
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
		guide: "Claude Code and Codex",
		guideNone: "This Pi lets no agents in from outside: it has no Delegates plugin.",
		guideWhat:
			"Claude Code and Codex on your own computer can work here: they see the projects you give them, start chats, send messages and read the answers.",
		guideCode: "1. Get a code",
		guideCodeOwner:
			"You own this Pi: open the settings of Global, scroll to This Pi, then Delegates, Connect a delegate. Name it after the agent, choose a project made for it, the role Editor, and press Get a code. The settings of a Desktop or a project don't have this row.",
		guideCodeOther:
			"Somebody else owns it: ask them for a code, and say which project you need. Whoever has the code gets in, so let them send it to you alone.",
		guideOpen: "Open the settings of Global",
		guideClaude: "2. Claude Code, in a terminal",
		guideClaudeApp: "The Code tab of the Claude app on the same computer uses this too. Start a new chat there.",
		guideCodex: "2. Or Codex, in a terminal",
		guideAdd: "Add this Pi, once",
		guideSignIn: "Sign in",
		guideEnter: "Signing in opens a page in your browser. Enter the code there.",
		guideCopy: (line: string) => `Copy ${line}`,
		guideCopied: "Copied",
		guideTry: "3. Try it",
		guideTryWhat: "Start a new chat in Claude Code or Codex and ask: which projects do you see in pi-room?",
		guideTrouble: "If it doesn't work",
		guideNoCode: "“No code is waiting”: get the code first, then reload that page.",
		guideLate: "“Timed out”: sign in again. A code works once, for 10 minutes, and Codex waits only 5.",
		guideFiles:
			"Chats in its project have no files or terminal of the server. Your agent's own files stay on your computer.",
	},
});
