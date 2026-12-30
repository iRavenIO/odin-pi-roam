// The texts people read: the provider's title on the signed-out page and the lines of the page a sign-in ends on.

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
	},
});
