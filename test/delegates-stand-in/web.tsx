// Stands in for the Delegates plugin: the row its owner finds in the settings of Pi, and nothing else.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { PiSettings } from "@earendil-works/pi-roam/v1/web";

export default defineFacet((_host, self) => {
	self.contribute(PiSettings, [
		{ slot: "this-pi", part: "kthkuang.delegates.delegates", order: 12, component: () => <p>Stand-in row</p> },
	]);
});
