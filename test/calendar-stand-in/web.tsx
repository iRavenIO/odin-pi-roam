import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { thingPage } from "@earendil-works/pi-roam/v1/web";
import { Calendar, CalendarView, messages } from "./contract.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, Calendar, {
		title: messages.message("title"),
		icon: () => <svg aria-hidden="true" />,
		views: [
			{ id: CalendarView, title: messages.message("title"), area: "main", component: () => <p>Stand-in month</p> },
		],
	});
});
