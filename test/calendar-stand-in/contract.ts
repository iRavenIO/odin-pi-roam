// Stands in for the Calendar plugin: its kind alone, which one place may have instead of the calendar of all of Pi.
import { admin, bool, editor, obj, plugin, viewer } from "@earendil-works/pi-roam/v1";

const calendar = plugin("monk3yd.calendar");
export const messages = calendar.messages({ en: { title: "Calendar", read: "Read calendar" } });
export const CalendarView = calendar.view("hub");
export const Calendar = calendar.thing("hub", {
	version: 1,
	state: { open: bool() },
	ticks: { read: { label: messages.message("read"), gives: ["open"], atLeast: { people: editor, agents: viewer } } },
	override: true,
	make: { atLeast: editor, for: "people" },
	placeAtLeast: admin,
	input: obj({}),
	seed: { name: "Calendar", input: {} },
});
