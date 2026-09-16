import { expandEventsToDays, getInitials, statusLabel, dayTypeLabel } from "../utils";

describe("expandEventsToDays (calendar split-cell source data)", () => {
	test("a single employee on one date produces exactly one band that day", () => {
		const events = [{ application_id: "a1", employee_id: "1", from_date: "2026-09-18", to_date: "2026-09-18" }];
		const byDate = expandEventsToDays(events, "2026-09-01", "2026-09-30");
		expect(byDate["2026-09-18"]).toHaveLength(1);
		expect(byDate["2026-09-18"][0].application_id).toBe("a1");
	});

	test("two employees overlapping on the same date both appear that day, in order", () => {
		const events = [
			{ application_id: "a1", employee_id: "1", from_date: "2026-09-18", to_date: "2026-09-20" },
			{ application_id: "a2", employee_id: "2", from_date: "2026-09-19", to_date: "2026-09-19" },
		];
		const byDate = expandEventsToDays(events, "2026-09-01", "2026-09-30");
		expect(byDate["2026-09-18"]).toHaveLength(1);
		expect(byDate["2026-09-19"]).toHaveLength(2);
		expect(byDate["2026-09-19"].map((e) => e.employee_id)).toEqual(["1", "2"]);
		expect(byDate["2026-09-20"]).toHaveLength(1);
	});

	test("three employees overlapping on the same date all appear that day", () => {
		const events = [
			{ application_id: "a1", employee_id: "1", from_date: "2026-09-18", to_date: "2026-09-18" },
			{ application_id: "a2", employee_id: "2", from_date: "2026-09-18", to_date: "2026-09-18" },
			{ application_id: "a3", employee_id: "3", from_date: "2026-09-18", to_date: "2026-09-18" },
		];
		const byDate = expandEventsToDays(events, "2026-09-01", "2026-09-30");
		expect(byDate["2026-09-18"]).toHaveLength(3);
	});

	test("events are clipped to the requested grid range", () => {
		const events = [{ application_id: "a1", employee_id: "1", from_date: "2026-08-28", to_date: "2026-09-03" }];
		const byDate = expandEventsToDays(events, "2026-09-01", "2026-09-30");
		expect(byDate["2026-08-31"]).toBeUndefined();
		expect(byDate["2026-09-01"]).toHaveLength(1);
		expect(byDate["2026-09-03"]).toHaveLength(1);
		expect(byDate["2026-09-04"]).toBeUndefined();
	});
});

describe("small formatting helpers", () => {
	test("getInitials handles multi-word and single-word names", () => {
		expect(getInitials("Tapobrata Paul")).toBe("TP");
		expect(getInitials("Cher")).toBe("CH");
		expect(getInitials("")).toBe("?");
	});

	test("statusLabel falls back to the raw status for unknown values", () => {
		expect(statusLabel("APPROVED")).toMatch(/Approved/);
		expect(statusLabel("SOMETHING_ELSE")).toBe("SOMETHING_ELSE");
	});

	test("dayTypeLabel maps half-day codes to readable text", () => {
		expect(dayTypeLabel("FIRST_HALF")).toBe("First Half");
		expect(dayTypeLabel("FULL")).toBe("Full Day");
	});
});
