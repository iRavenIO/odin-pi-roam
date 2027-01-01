// The texts people read: the provider's title on the signed-out page, the lines of the page a sign-in ends on, and
// the consent to read Muninn.

import { odinSignInPlugin } from "./plugin.ts";

export const messages = odinSignInPlugin.messages({
	en: {
		signInWithOdin: "Sign in with Odin",
		signingIn: "Signing in...",
		refused: "This Odin account may not enter this Pi.",
		notOwner: "This Pi's owner is another Odin account. Ask an administrator of this Pi.",
		failed: "The sign-in could not be finished. Try again.",
		notConfigured: "Sign-in with Odin is not set up on this Pi.",
		backToPi: "Back to Pi",
		muninnTitle: "Muninn",
		muninnTickRead: "See that it is connected",
		muninnTickUse: "Read Muninn",
		muninnConsent: "Allow with Odin",
		muninnExplain:
			"This session's agents will be able to search your Muninn notes and memory, and the shared spaces Muninn lets you read here. They cannot change anything. What they find is written in this session.",
		muninnWhoSees:
			"The session has to be private and yours alone. An owner of this Pi can open every session, so an owner can read it too. Reading stops as soon as anyone else can open the session.",
		muninnFinish: "Allow it with Odin first.",
		muninnReceived: "Odin answered. Go back to the tab with Pi to finish.",
		muninnDenied: "Odin did not allow this Pi to read Muninn.",
		muninnOff: "Muninn is not set up on this Pi.",
		muninnNotPrivate: "Muninn can only be connected by a person, in a private session that nobody else can open.",
		muninnOtherAccount: "You allowed it with another Odin account than the one you are signed in to this Pi with.",
	},
});
