import { addDaysISO } from "./utils";

const escapeText = (s) => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const compact = (date) => date.replace(/-/g, "");

/** iCalendar text for all-day entries [{ id, title, from, to }], for Outlook and phones. */
export function buildCalendarFile(entries, now = new Date()) {
	const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
	const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Leave Management//EN"];
	entries.forEach((e) => lines.push(
		"BEGIN:VEVENT",
		`UID:${e.id}@leave-management`,
		`DTSTAMP:${stamp}`,
		`DTSTART;VALUE=DATE:${compact(e.from)}`,
		`DTEND;VALUE=DATE:${compact(addDaysISO(e.to, 1))}`, // the end date is exclusive
		`SUMMARY:${escapeText(e.title)}`,
		"TRANSP:TRANSPARENT",
		"END:VEVENT",
	));
	lines.push("END:VCALENDAR", "");
	return lines.join("\r\n");
}

export function downloadBlob(blob, filename) {
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = filename;
	document.body.appendChild(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
