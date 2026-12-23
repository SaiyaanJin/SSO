import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import DateRangeCalendar from "../DateRangeCalendar";
import LeaveCalendar from "../LeaveCalendar";
import { leaveApi } from "../api";
import { buildCalendarFile } from "../calendarFile";
import { addMonthsISO, leaveStretches } from "../utils";
import { breaksOn, breakSides, findLongBreaks, holidaysByDate, listBreaks } from "../useHolidays";

let mockQuery = "";
// Jest 27 cannot resolve react-router-dom 7, so keep the address in state
jest.mock("react-router-dom", () => ({
	useSearchParams: () => {
		const [params, setParams] = require("react").useState(() => new URLSearchParams(mockQuery));
		return [params, (next) => setParams(new URLSearchParams(next))];
	},
}), { virtual: true });
jest.mock("../api", () => ({ leaveApi: { getHolidays: jest.fn(), getCalendar: jest.fn() } }));

const HOLIDAYS = [
	{ holiday_date: "2027-03-10", name: "Eid'Ul Fitr", holiday_type: "Subject to moon sighting" },
	{ holiday_date: "2027-03-26", name: "Good Friday", holiday_type: "General" },
];

beforeEach(() => {
	leaveApi.getCalendar.mockClear();
	mockQuery = "";
	leaveApi.getHolidays.mockResolvedValue(HOLIDAYS);
	leaveApi.getCalendar.mockResolvedValue({ events: [], concentration_alerts: [] });
});

test("date picker marks and lists the month's holidays", async () => {
	render(<DateRangeCalendar fromDate="2027-03-01" toDate="" onChange={() => {}} />);
	expect(await screen.findByText(/Eid'Ul Fitr \(Subject to moon sighting\)/)).toBeInTheDocument();
	expect(screen.getByTitle(/^Holiday: Good Friday/)).toHaveTextContent("26");
});

test("leave calendar shows holiday names on their dates", async () => {
	jest.useFakeTimers().setSystemTime(new Date("2027-03-15T06:00:00Z"));
	try {
		render(<LeaveCalendar me={{ employee_id: "1", role: "EMPLOYEE" }} />);
		const label = await screen.findByTitle("Holiday: Good Friday"); // the banner names the next holiday too
		expect(label.closest(".lv-calendar-cell")).toHaveTextContent(/^26/);
		const off = [...document.querySelectorAll(".lv-calendar-cell--off:not(.lv-calendar-cell--outside) .lv-calendar-cell__date")].map((el) => Number(el.textContent));
		// March 2027: Saturdays, Sundays, plus the 10th and 26th
		expect(off).toEqual([6, 7, 10, 13, 14, 20, 21, 26, 27, 28]);
	} finally {
		jest.useRealTimers();
	}
});

test("festival names are plain text and do not make a day off", async () => {
	mockQuery = "view=month&date=2027-08-15";
	render(<LeaveCalendar me={{ employee_id: "1", role: "EMPLOYEE" }} />);
	const cell = (await screen.findByText("Raksha Bandhan")).closest(".lv-calendar-cell");
	expect(cell).toHaveTextContent(/^17/);
	expect(cell).not.toHaveClass("lv-calendar-cell--off");
	expect(cell).not.toHaveClass("lv-calendar-cell--holiday");
});

test.each(["month", "week", "day", "agenda", "year"])("holidays only: the %s view has no leave and no way to apply", async (view) => {
	mockQuery = `view=${view}&date=2027-03-26`;
	const { container } = render(<LeaveCalendar holidaysOnly />);
	await screen.findByText("Good Friday");
	expect(leaveApi.getCalendar).not.toHaveBeenCalled();
	fireEvent.click(screen.getByText("Good Friday"));
	expect(container.querySelector(".lv-selection, .lv-plan-btn, .lv-legend, select, input")).toBeNull();
	expect(container).not.toHaveTextContent(/apply|approved|pending/i);
});

test("holidays only: says so when the holidays cannot be loaded", async () => {
	leaveApi.getHolidays.mockRejectedValue(new Error("Your session has expired."));
	render(<LeaveCalendar holidaysOnly />);
	expect(await screen.findByRole("alert")).toHaveTextContent("Your session has expired.");
});

test("finds the long breaks of 2027", () => {
	const dates = ["01-26", "02-11", "03-10", "03-22", "03-26", "04-14", "04-19", "05-17", "08-25", "10-07", "10-08", "10-15", "10-29"];
	const holidays = holidaysByDate(dates.map((d) => ({ holiday_date: `2027-${d}`, name: d })));
	const breaks = findLongBreaks("2027-01-01", "2027-12-31", holidays);
	const found = listBreaks(breaks, "2027-01-01", "2027-12-31").map((b) => [b.from, b.to, b.days, b.leaveDays]);
	expect(found).toEqual([
		["2027-01-23", "2027-01-26", 4, 1],
		["2027-02-11", "2027-02-14", 4, 1],
		["2027-03-20", "2027-03-28", 9, 3],
		["2027-03-20", "2027-03-22", 3, 0],
		["2027-03-26", "2027-03-28", 3, 0],
		["2027-04-17", "2027-04-19", 3, 0],
		["2027-05-15", "2027-05-17", 3, 0],
		["2027-10-02", "2027-10-10", 9, 3],
		["2027-10-07", "2027-10-10", 4, 0],
		["2027-10-15", "2027-10-17", 3, 0],
		["2027-10-29", "2027-10-31", 3, 0],
	]);

	// Same break when only its last day is in view
	expect(findLongBreaks("2027-03-28", "2027-04-03", holidays).week["2027-03-28"].from).toBe("2027-03-20");

	// top, right, bottom, left in the March month grid
	const sides = (d, kind) => breakSides(d, breaks[kind], "2027-02-28", "2027-04-10").map(Number).join("");
	expect(sides("2027-03-20", "week")).toBe("1101");
	expect(sides("2027-03-21", "week")).toBe("1001");
	expect(sides("2027-03-24", "week")).toBe("1010");
	expect(sides("2027-03-28", "week")).toBe("0111");
	expect(sides("2027-03-22", "weekend")).toBe("1110");

	const kinds = (d) => breaksOn(d, breaks).map((b) => b.kind);
	expect(kinds("2027-01-25")).toEqual(["bridge"]);
	expect(kinds("2027-02-12")).toEqual(["bridge"]);
	expect(kinds("2027-03-22")).toEqual(["week", "weekend"]);
	expect(kinds("2027-03-24")).toEqual(["week"]);
	expect(kinds("2027-04-19")).toEqual(["weekend"]);
	expect(kinds("2027-08-25")).toEqual([]);
});

test("nests and de-duplicates overlapping breaks", () => {
	const find = (...dates) => {
		const breaks = findLongBreaks("2027-06-01", "2027-06-30", holidaysByDate(dates.map((d) => ({ holiday_date: d, name: d }))));
		return listBreaks(breaks, "2027-06-01", "2027-06-30").map((b) => [b.kind, b.from.slice(8), b.to.slice(8), b.leaveDays]);
	};
	// Monday and Wednesday
	expect(find("2027-06-14", "2027-06-16")).toEqual([["week", "12", "20", 3], ["bridge", "12", "16", 1], ["weekend", "12", "14", 0]]);
	// Tuesday and Thursday: bridging every gap is the week-long break itself
	expect(find("2027-06-15", "2027-06-17")).toEqual([["week", "12", "20", 3]]);
	// Wednesday alone gives nothing
	expect(find("2027-06-16")).toEqual([]);
});

const renderCalendar = (query, props) => {
	mockQuery = query;
	return render(<LeaveCalendar me={{ employee_id: "1", role: "EMPLOYEE" }} {...props} />);
};

test("picking two days shows who is away and applies for that range", async () => {
	leaveApi.getCalendar.mockResolvedValue({
		events: [{ application_id: "a", employee_id: "2", employee_name: "Bob Roy", from_date: "2099-03-10", to_date: "2099-03-11", leave_type_code: "CL", is_pending: true }],
	});
	const onPlan = jest.fn();
	const onSelectApplication = jest.fn();
	renderCalendar("view=month&date=2099-03-15", { onPlan, onSelectApplication });

	fireEvent.click((await screen.findAllByRole("button", { name: /Bob Roy/ }))[0]);
	expect(onSelectApplication).toHaveBeenCalledWith("a");
	expect(screen.queryByText("Apply for leave")).toBeNull(); // opening leave does not select the day

	fireEvent.click(screen.getByLabelText(/Select .*12 March,? 2099/));
	fireEvent.click(screen.getByLabelText(/Select .*10 March,? 2099/));
	expect(await screen.findByText(/Also away: Bob Roy/)).toBeInTheDocument();
	fireEvent.click(screen.getByText("Apply for leave"));
	expect(onPlan).toHaveBeenCalledWith({ from: "2099-03-10", to: "2099-03-12" });
});

test("casual leave is not drawn on weekends and holidays; other leave is", async () => {
	leaveApi.getHolidays.mockResolvedValue([{ holiday_date: "2027-01-26", name: "Republic Day", holiday_type: "General" }]);
	const event = (id, name, code) => ({ application_id: id, employee_id: id, employee_name: name, from_date: "2027-01-25", to_date: "2027-01-31", leave_type_code: code, is_pending: true });
	leaveApi.getCalendar.mockResolvedValue({ events: [event("2", "Bob Roy", "CL"), event("3", "Eva Sen", "EL")] });
	const { container } = renderCalendar("view=month&date=2027-01-15");
	await screen.findByTitle("Holiday: Republic Day");
	await screen.findAllByRole("button", { name: /Bob Roy/ });
	const daysOf = (name) => [...container.querySelectorAll(".lv-calendar-cell")]
		.filter((c) => c.textContent.includes(name)).map((c) => parseInt(c.textContent, 10));
	await waitFor(() => expect(daysOf("Bob Roy")).toEqual([25, 27, 28, 29]));
	expect(daysOf("Eva Sen")).toEqual([25, 26, 27, 28, 29, 30, 31]);
});

test("casual leave is exported in stretches around days off", () => {
	const isDayOff = (d) => d === "2027-01-26";
	const leave = { from_date: "2027-01-25", to_date: "2027-01-28", leave_type_code: "CL" };
	expect(leaveStretches(leave, isDayOff)).toEqual([{ from: "2027-01-25", to: "2027-01-25" }, { from: "2027-01-27", to: "2027-01-28" }]);
	expect(leaveStretches({ ...leave, leave_type_code: "EL" }, isDayOff)).toEqual([{ from: "2027-01-25", to: "2027-01-28" }]);
});

test("year view plans a bridge holiday; shortcuts switch views", async () => {
	leaveApi.getHolidays.mockResolvedValue([{ holiday_date: "2099-06-16", name: "Sample", holiday_type: "General" }]); // a Tuesday
	const onPlan = jest.fn();
	renderCalendar("view=year&date=2099-06-01", { onPlan });
	fireEvent.click(await screen.findByRole("button", { name: /Apply: Bridge holiday/ }));
	expect(onPlan).toHaveBeenCalledWith({ from: "2099-06-15", to: "2099-06-15" });

	fireEvent.keyDown(document.body, { key: "m" });
	expect(await screen.findByRole("heading", { name: /June 2099/ })).toBeInTheDocument();
	fireEvent.keyDown(document.body, { key: "ArrowRight" });
	expect(await screen.findByRole("heading", { name: /July 2099/ })).toBeInTheDocument();
	await waitFor(() => expect(leaveApi.getCalendar).toHaveBeenLastCalledWith({ from: "2099-06-28", to: "2099-08-08" }));
});

test.each([
	["2027-04-15", "17 Apr", "26 Mar"], // April's grid starts on 28 March
	["2027-09-15", null, "02 Oct"], // September's grid ends on 9 October
])("month view suggests only that month's breaks (%s)", async (date, shown, hidden) => {
	leaveApi.getHolidays.mockResolvedValue(["03-26", "04-19", "10-07", "10-08"].map((d) => ({ holiday_date: `2027-${d}`, name: `H${d}`, holiday_type: "General" })));
	mockQuery = `view=month&date=${date}`;
	const { container } = render(<LeaveCalendar holidaysOnly />);
	await screen.findAllByText(/H0/);
	const cards = () => [...container.querySelectorAll(".lv-hol-card__dates")].map((el) => el.textContent).join(" | ");
	if (shown) await waitFor(() => expect(cards()).toContain(shown));
	expect(cards()).not.toContain(hidden);
});

test("month steps stay on the next month", () => {
	expect(addMonthsISO("2027-01-31", 1)).toBe("2027-02-28");
	expect(addMonthsISO("2027-12-31", 2)).toBe("2028-02-29");
	expect(addMonthsISO("2027-03-15", -3)).toBe("2026-12-15");
});

test("calendar file has all-day entries with an exclusive end", () => {
	const text = buildCalendarFile([{ id: "x", title: "Durga Puja, Navami", from: "2027-10-08", to: "2027-10-08" }]);
	expect(text).toContain("DTSTART;VALUE=DATE:20271008\r\nDTEND;VALUE=DATE:20271009\r\nSUMMARY:Durga Puja\\, Navami\r\n");
});
