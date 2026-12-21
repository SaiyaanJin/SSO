import React, { useEffect, useState } from "react";
import { AlertTriangle, CalendarOff, UserCheck, Users } from "lucide-react";
import { leaveApi } from "./api";
import { formatDateCompact } from "./utils";
import { offDaysSummary } from "./useHolidays";

const dates = (e) => (e.from_date === e.to_date
	? formatDateCompact(e.from_date)
	: `${formatDateCompact(e.from_date)} – ${formatDateCompact(e.to_date)}`);

/** What leave on from..to means: days off already in it, and who else is away. */
export default function LeaveImpact({ from, to, me, holidays, ignoreApplicationId }) {
	const [events, setEvents] = useState(null); // null = loading, "error" = failed

	useEffect(() => {
		let active = true;
		setEvents(null);
		leaveApi.getCalendar({ from, to })
			.then((res) => { if (active) setEvents(res.events || []); })
			.catch(() => { if (active) setEvents("error"); });
		return () => { active = false; };
	}, [from, to]);

	const offDays = offDaysSummary(from, to, holidays);
	const list = Array.isArray(events) ? events.filter((e) => e.application_id !== ignoreApplicationId) : [];
	const own = list.filter((e) => e.employee_id === me.employee_id);
	const others = list.filter((e) => e.employee_id !== me.employee_id);

	return (
		<ul className="lv-impact" aria-live="polite">
			{offDays && <li><CalendarOff size={15} aria-hidden="true" /> Already off: {offDays}</li>}
			{own.length > 0 && (
				<li className="lv-impact--warn">
					<AlertTriangle size={15} aria-hidden="true" /> You already have leave on {own.map(dates).join(", ")}
				</li>
			)}
			{events === null && <li><Users size={15} aria-hidden="true" /> Checking who else is away…</li>}
			{events === "error" && <li><Users size={15} aria-hidden="true" /> Could not check who else is away</li>}
			{Array.isArray(events) && others.length === 0 && (
				<li className="lv-impact--ok"><UserCheck size={15} aria-hidden="true" /> No colleagues on leave</li>
			)}
			{others.length > 0 && (
				<li>
					<Users size={15} aria-hidden="true" />
					<span>Also away: {others.map((e) => `${e.employee_name} (${dates(e)}${e.is_pending ? ", pending" : ""})`).join(", ")}</span>
				</li>
			)}
		</ul>
	);
}
