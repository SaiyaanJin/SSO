export const WORK_DAY_START_MIN = 8 * 60;
export const WORK_DAY_END_MIN = 19 * 60;

export function todayISO() {
	const d = new Date();
	return toISODate(d);
}

export function toISODate(d) {
	const year = d.getFullYear();
	const month = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
}

export function addDaysISO(dateStr, days) {
	const d = new Date(`${dateStr}T00:00:00`);
	d.setDate(d.getDate() + days);
	return toISODate(d);
}

export function startOfWeekISO(dateStr) {
	const d = new Date(`${dateStr}T00:00:00`);
	const day = d.getDay(); // 0 = Sunday
	d.setDate(d.getDate() - day);
	return toISODate(d);
}

export function startOfMonthGridISO(dateStr) {
	const d = new Date(`${dateStr}T00:00:00`);
	d.setDate(1);
	return startOfWeekISO(toISODate(d));
}

export function isSameISO(a, b) {
	return a === b;
}

export function formatDateHuman(dateStr) {
	if (!dateStr) return "";
	const d = new Date(`${dateStr}T00:00:00`);
	return d.toLocaleDateString("en-IN", {
		weekday: "long",
		day: "2-digit",
		month: "long",
		year: "numeric",
	});
}

export function formatDateShort(dateStr) {
	if (!dateStr) return "";
	const d = new Date(`${dateStr}T00:00:00`);
	return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
}

export function formatWeekday(dateStr) {
	const d = new Date(`${dateStr}T00:00:00`);
	return d.toLocaleDateString("en-IN", { weekday: "short" });
}

export function minutesFromHHMM(hhmm) {
	if (!hhmm) return 0;
	const [h, m] = hhmm.split(":").map(Number);
	return h * 60 + m;
}

export function hhmmFromMinutes(totalMinutes) {
	const clamped = Math.max(0, Math.min(23 * 60 + 59, totalMinutes));
	const h = Math.floor(clamped / 60);
	const m = clamped % 60;
	return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function formatTimeHuman(hhmm) {
	if (!hhmm) return "";
	const [h, m] = hhmm.split(":").map(Number);
	const period = h >= 12 ? "PM" : "AM";
	const hour12 = h % 12 === 0 ? 12 : h % 12;
	return `${hour12}:${String(m).padStart(2, "0")} ${period}`;
}

export function formatTimeRange(start, end) {
	return `${formatTimeHuman(start)} – ${formatTimeHuman(end)}`;
}

export function getInitials(name) {
	if (!name) return "?";
	const parts = name.trim().split(/\s+/).filter(Boolean);
	if (parts.length === 0) return "?";
	if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
	return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const AVATAR_PALETTE = [
	"#2563eb", "#0f766e", "#7e22ce", "#b45309", "#be123c", "#4338ca", "#15803d", "#0e7490",
];

export function colorForName(name) {
	if (!name) return AVATAR_PALETTE[0];
	let hash = 0;
	for (let i = 0; i < name.length; i += 1) {
		hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
	}
	return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

export function classNames(...items) {
	return items.filter(Boolean).join(" ");
}

export function defaultBookingWindow() {
	const now = new Date();
	let minutes = now.getHours() * 60 + now.getMinutes();
	minutes = Math.ceil(minutes / 30) * 30; // round up to next half hour
	if (minutes < WORK_DAY_START_MIN || minutes > WORK_DAY_END_MIN - 60) {
		minutes = 9 * 60; // fall back to 09:00 outside working hours
	}
	return { start_time: hhmmFromMinutes(minutes), end_time: hhmmFromMinutes(minutes + 60) };
}

/**
 * Live availability for a room right now, derived from today's confirmed
 * bookings. Used by the room cards and the "Conference Rooms Now" strip.
 */
export function roomLiveStatus(roomId, todaysBookings) {
	const now = new Date();
	const nowMin = now.getHours() * 60 + now.getMinutes();
	const current = todaysBookings.find(
		(b) => b.room?.id === roomId && minutesFromHHMM(b.start_time) <= nowMin && nowMin < minutesFromHHMM(b.end_time)
	);
	if (current) {
		return { occupied: true, until: current.end_time, booking: current };
	}
	const next = todaysBookings
		.filter((b) => b.room?.id === roomId && minutesFromHHMM(b.start_time) > nowMin)
		.sort((a, b) => a.start_time.localeCompare(b.start_time))[0];
	return { occupied: false, until: null, next: next || null };
}

export function statusLabel(status) {
	switch (status) {
		case "ongoing":
			return "Ongoing";
		case "completed":
			return "Completed";
		case "cancelled":
			return "Cancelled";
		case "confirmed":
		default:
			return "Confirmed";
	}
}
