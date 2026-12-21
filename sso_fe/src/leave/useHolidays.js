import { useEffect, useState } from "react";
import { leaveApi } from "./api";
import { addDaysISO, formatDateCompact, startOfWeekISO } from "./utils";

const MAX_WORKING_DAYS_FOR_LONG_BREAK = 3;

/** Declared office holidays as { "YYYY-MM-DD": { label, note } }. onError must be stable. */
export function useHolidays(onError) {
	const [holidays, setHolidays] = useState({});

	useEffect(() => {
		let active = true;
		leaveApi.getHolidays()
			.then((rows) => { if (active) setHolidays(holidaysByDate(rows)); })
			.catch((err) => { if (active) onError?.(err.message); });
		return () => { active = false; };
	}, [onError]);

	return holidays;
}

export function holidaysByDate(rows) {
	return Object.fromEntries((rows || []).map((h) => {
		const note = h.holiday_type && h.holiday_type !== "General" ? h.holiday_type : "";
		return [h.holiday_date, { label: h.name, note }];
	}));
}

/** Saturdays, Sundays and declared holidays. */
export function isNonWorkingDay(date, holidays) {
	const weekday = new Date(`${date}T00:00:00`).getDay();
	return weekday === 0 || weekday === 6 || Boolean(holidays[date]);
}

/** Kinds of break, outermost first when they overlap. */
const BREAK_LABELS = {
	week: "Longest possible break",
	bridge: "Bridge holiday",
	weekend: "Long weekend",
};
const BREAK_KINDS = Object.keys(BREAK_LABELS);

/**
 * Long breaks around from..to: for each kind, { date: { kind, from, to, days, leaveDays, leaveFrom, leaveTo } }.
 * - weekend: 3+ days off in a row, no leave needed.
 * - bridge: a single working day between days off is taken as leave, such as
 *   the Monday before a Tuesday holiday or the Friday after a Thursday one.
 * - week: a Monday-Friday with at most 3 working days is taken off entirely.
 */
export function findLongBreaks(from, to, holidays) {
	// Pad by whole weeks so a break crossing the edge of the view is complete
	const start = addDaysISO(startOfWeekISO(from), -21);
	const end = addDaysISO(to, 21);
	const isOff = (d) => isNonWorkingDay(d, holidays);
	const off = new Set();
	const bridged = new Set();
	const weekOff = new Set();
	for (let sunday = start; sunday <= end; sunday = addDaysISO(sunday, 7)) {
		const week = [0, 1, 2, 3, 4, 5, 6].map((n) => addDaysISO(sunday, n));
		const working = week.filter((d) => !isOff(d));
		week.forEach((d) => {
			if (isOff(d)) off.add(d);
			if (isOff(d) || (isOff(addDaysISO(d, -1)) && isOff(addDaysISO(d, 1)))) bridged.add(d);
			if (isOff(d) || working.length <= MAX_WORKING_DAYS_FOR_LONG_BREAK) weekOff.add(d);
		});
	}

	const runs = (kind, dates, keep) => {
		const result = {};
		for (let day = start; day <= end; day = addDaysISO(day, 1)) {
			const run = [];
			for (; dates.has(day); day = addDaysISO(day, 1)) run.push(day);
			const leave = run.filter((d) => !off.has(d));
			const info = {
				kind,
				from: run[0],
				to: run[run.length - 1],
				days: run.length,
				leaveDays: leave.length,
				leaveFrom: leave[0],
				leaveTo: leave[leave.length - 1],
			};
			if (keep(info)) run.forEach((d) => { result[d] = info; });
		}
		return result;
	};
	const week = runs("week", weekOff, (b) => b.leaveDays > 0);
	return {
		week,
		// More than 3 days leaves out Tuesday-Thursday, which has no weekend in it
		bridge: runs("bridge", bridged, (b) => b.leaveDays > 0 && b.days > 3 && week[b.from]?.days !== b.days),
		weekend: runs("weekend", off, (b) => b.days >= 3),
	};
}

/** The breaks a day belongs to, outermost first. */
export function breaksOn(date, breaks) {
	return BREAK_KINDS.map((kind) => breaks[kind][date]).filter(Boolean);
}

/** The breaks touching from..to, in date order, longest first. */
export function listBreaks(breaks, from, to) {
	return [...new Set(BREAK_KINDS.flatMap((kind) => Object.values(breaks[kind])))]
		.filter((b) => b.from <= to && b.to >= from)
		.sort((a, b) => a.from.localeCompare(b.from) || b.days - a.days);
}

/** Which sides of a day (top, right, bottom, left) are on the outline of its
 * break, in a 7-column grid that shows from..to. */
export function breakSides(date, byDate, from, to) {
	const joined = (other) => other >= from && other <= to && byDate[other] === byDate[date];
	const weekday = new Date(`${date}T00:00:00`).getDay();
	return [
		!joined(addDaysISO(date, -7)),
		weekday === 6 || !joined(addDaysISO(date, 1)),
		!joined(addDaysISO(date, 7)),
		weekday === 0 || !joined(addDaysISO(date, -1)),
	];
}

export function breakTooltip(info) {
	const leave = info.leaveDays ? `, taking ${info.leaveDays} day${info.leaveDays > 1 ? "s" : ""} of leave` : "";
	return `${BREAK_LABELS[info.kind]}: ${formatDateCompact(info.from)} – ${formatDateCompact(info.to)} (${info.days} days${leave})`;
}

/** Such as "4 weekend days, Republic Day", or "" when from..to is all working days. */
export function offDaysSummary(from, to, holidays) {
	const names = [];
	let weekendDays = 0;
	for (let d = from; d <= to; d = addDaysISO(d, 1)) {
		if (holidays[d]) names.push(holidays[d].label);
		else if (isNonWorkingDay(d, holidays)) weekendDays += 1;
	}
	const weekend = weekendDays ? [`${weekendDays} weekend day${weekendDays > 1 ? "s" : ""}`] : [];
	return [...weekend, ...names].join(", ");
}

export function holidayTooltip(holiday) {
	return `Holiday: ${holiday.label}${holiday.note ? ` (${holiday.note})` : ""}`;
}
