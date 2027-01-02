// Stands in for the Calendar plugin: its kind alone, which one place may have instead of the calendar of all of Pi.
import { bool, editor, obj, plugin } from "@earendil-works/pi-roam/v1";

const calendar = plugin("monk3yd.calendar");
export const messages = calendar.messages({ en: { title: "Calendar", read: "Read calendar" } });
export const CalendarView = calendar.view("hub");
export const Calendar = calendar.thing("hub", {
	version: 1,
	state: { open: bool() },
	ticks: { read: { label: messages.message("read"), gives: ["open"], atLeast: editor } },
	override: true,
	make: { atLeast: editor, for: "people" },
	input: obj({}),
	seed: { name: "Calendar", input: {} },
});
