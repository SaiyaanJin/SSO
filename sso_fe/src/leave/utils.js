export function toISODate(d) {
	const year = d.getFullYear();
	const month = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
}

export function todayISO() {
	return toISODate(new Date());
}

export function addDaysISO(dateStr, days) {
	const d = new Date(`${dateStr}T00:00:00`);
	d.setDate(d.getDate() + days);
	return toISODate(d);
}

export function addMonthsISO(dateStr, months) {
	const d = new Date(`${dateStr}T00:00:00`);
	const day = d.getDate();
	d.setDate(1);
	d.setMonth(d.getMonth() + months);
	// 31 January + 1 month is 28 February, not 3 March
	const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
	d.setDate(Math.min(day, lastDay));
	return toISODate(d);
}

export function isValidISODate(value) {
	return /^\d{4}-\d{2}-\d{2}$/.test(value || "") && !Number.isNaN(Date.parse(value)) && addDaysISO(value, 0) === value;
}

export function startOfMonthISO(dateStr) {
	const d = new Date(`${dateStr}T00:00:00`);
	d.setDate(1);
	return toISODate(d);
}

export function startOfWeekISO(dateStr) {
	const d = new Date(`${dateStr}T00:00:00`);
	const day = d.getDay(); // 0 = Sunday
	d.setDate(d.getDate() - day);
	return toISODate(d);
}

export function startOfMonthGridISO(dateStr) {
	return startOfWeekISO(startOfMonthISO(dateStr));
}

// Accepts either a plain "YYYY-MM-DD" date or a full "YYYY-MM-DDTHH:MM:SS"
// timestamp (e.g. submitted_at/created_at from the API) and always formats
// just the date portion.
function toDateOnly(dateStr) {
	return new Date(`${dateStr.slice(0, 10)}T00:00:00`);
}

export function formatDateHuman(dateStr) {
	if (!dateStr) return "";
	return toDateOnly(dateStr).toLocaleDateString("en-IN", { weekday: "long", day: "2-digit", month: "long", year: "numeric" });
}

export function formatDateShort(dateStr) {
	if (!dateStr) return "";
	return toDateOnly(dateStr).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export function formatDateCompact(dateStr) {
	if (!dateStr) return "";
	return toDateOnly(dateStr).toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
}

export function formatMonthYear(dateStr) {
	const d = new Date(`${dateStr}T00:00:00`);
	return d.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

export function getInitials(name) {
	if (!name) return "?";
	const parts = name.trim().split(/\s+/).filter(Boolean);
	if (parts.length === 0) return "?";
	if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
	return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function classNames(...items) {
	return items.filter(Boolean).join(" ");
}

export const CASUAL_LEAVE = "CL";

/**
 * Expands range-based leave events (from_date..to_date) into a
 * { "YYYY-MM-DD": [event, ...] } map for a month-grid calendar, clipped to
 * [gridStart, gridEnd] inclusive. Casual Leave is never taken on a day off, so
 * it leaves out the days for which isDayOff(date) is true.
 */
export function expandEventsToDays(events, gridStart, gridEnd, isDayOff = () => false) {
	const byDate = {};
	const gStart = new Date(`${gridStart}T00:00:00`);
	const gEnd = new Date(`${gridEnd}T00:00:00`);
	for (const event of events) {
		let cur = new Date(`${event.from_date}T00:00:00`);
		const end = new Date(`${event.to_date}T00:00:00`);
		if (cur < gStart) cur = new Date(gStart);
		const clampedEnd = end > gEnd ? gEnd : end;
		while (cur <= clampedEnd) {
			const key = toISODate(cur);
			if (event.leave_type_code !== CASUAL_LEAVE || !isDayOff(key)) {
				if (!byDate[key]) byDate[key] = [];
				byDate[key].push(event);
			}
			cur.setDate(cur.getDate() + 1);
		}
	}
	return byDate;
}

/** One leave as unbroken [{ from, to }] stretches, split where Casual Leave skips days off. */
export function leaveStretches(event, isDayOff) {
	const stretches = [];
	Object.keys(expandEventsToDays([event], event.from_date, event.to_date, isDayOff)).sort().forEach((d) => {
		const last = stretches[stretches.length - 1];
		if (last && addDaysISO(last.to, 1) === d) last.to = d;
		else stretches.push({ from: d, to: d });
	});
	return stretches;
}

export function buildMonthGrid(anchorDateISO) {
	const start = startOfMonthGridISO(anchorDateISO);
	const days = [];
	let cur = start;
	for (let i = 0; i < 42; i += 1) {
		days.push(cur);
		cur = addDaysISO(cur, 1);
	}
	return days;
}

export const STATUS_LABELS = {
	PENDING_REPORTING_OFFICER: "Pending — Reporting Officer",
	PENDING_HOD_APPROVAL: "Pending — HOD Approval",
	APPROVED: "Approved",
	REJECTED_BY_REPORTING_OFFICER: "Rejected by Reporting Officer",
	REJECTED_BY_HOD: "Rejected by HOD",
	RETURNED: "Returned for Correction",
	WITHDRAWN: "Withdrawn",
	CANCELLED: "Cancelled",
};

export const STATUS_TONE = {
	PENDING_REPORTING_OFFICER: "pending",
	PENDING_HOD_APPROVAL: "pending",
	APPROVED: "approved",
	REJECTED_BY_REPORTING_OFFICER: "rejected",
	REJECTED_BY_HOD: "rejected",
	RETURNED: "returned",
	WITHDRAWN: "neutral",
	CANCELLED: "neutral",
};

export function statusLabel(status) {
	return STATUS_LABELS[status] || status;
}

const DAY_TYPE_LABELS = { FULL: "Full Day", FIRST_HALF: "First Half", SECOND_HALF: "Second Half" };
export function dayTypeLabel(dayType) {
	return DAY_TYPE_LABELS[dayType] || dayType;
}

/**
 * Computes date-overlap priority rankings for a list of leave applications.
 * Applications that overlap in date ranges (excluding WITHDRAWN / CANCELLED)
 * are ranked by submitted_at timestamp ascending.
 */
export function computeLeavePriorities(applications = []) {
	if (!Array.isArray(applications) || applications.length === 0) return {};

	const activeApps = applications.filter((a) => a && a.status !== "WITHDRAWN" && a.status !== "CANCELLED");
	const priorityMap = {};

	for (const app of applications) {
		if (!app || !app.from_date || !app.to_date) continue;

		// Find all active applications overlapping in date range
		const overlapping = activeApps.filter((other) => {
			if (!other || !other.from_date || !other.to_date) return false;
			return other.from_date <= app.to_date && other.to_date >= app.from_date;
		});

		// Sort by submission timestamp ascending (earliest first)
		overlapping.sort((a, b) => {
			const timeA = a.submitted_at || a.created_at || "";
			const timeB = b.submitted_at || b.created_at || "";
			if (timeA && timeB) {
				const cmp = timeA.localeCompare(timeB);
				if (cmp !== 0) return cmp;
			}
			return (a.id || 0) - (b.id || 0);
		});

		const index = overlapping.findIndex((o) => o.id === app.id);
		const rank = index !== -1 ? index + 1 : 1;

		priorityMap[app.id] = {
			priorityRank: rank,
			totalCompeting: overlapping.length,
			overlappingApps: overlapping,
		};
	}

	return priorityMap;
}

export function getLeavePriority(app, allApps = []) {
	if (!app) return { priorityRank: 1, totalCompeting: 1, overlappingApps: [] };
	const map = computeLeavePriorities(allApps.length ? allApps : [app]);
	return map[app.id] || { priorityRank: 1, totalCompeting: 1, overlappingApps: [app] };
}

