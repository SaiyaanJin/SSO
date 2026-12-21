import React from "react";
import { PartyPopper } from "lucide-react";
import { BreakItem } from "./LongBreaks";
import { findLongBreaks, listBreaks, useHolidays } from "./useHolidays";
import { addDaysISO, formatDateHuman, todayISO } from "./utils";

const LOOK_AHEAD_DAYS = 120;
const MAX_BREAKS = 3;

/** Dashboard strip: the next holiday and the next breaks worth planning. */
export default function UpcomingBreaks({ onPlan }) {
	const holidays = useHolidays();
	const today = todayISO();
	const next = Object.keys(holidays).filter((d) => d >= today).sort()[0];
	if (!next) return null;

	const daysAway = Math.round((new Date(`${next}T00:00:00`) - new Date(`${today}T00:00:00`)) / 86400000);
	const until = addDaysISO(today, LOOK_AHEAD_DAYS);
	const breaks = listBreaks(findLongBreaks(today, until, holidays), today, until)
		.filter((b) => b.from >= today)
		.slice(0, MAX_BREAKS);

	return (
		<section className="lv-panel lv-upcoming">
			<div className="lv-upcoming__next">
				<PartyPopper size={22} aria-hidden="true" />
				<div>
					<span className="lv-ro-label">Next holiday · {daysAway === 0 ? "today" : daysAway === 1 ? "tomorrow" : `in ${daysAway} days`}</span>
					<strong>{holidays[next].label}</strong>
					<span className="lv-upcoming__date">{formatDateHuman(next)}</span>
				</div>
			</div>
			{breaks.length > 0 && (
				<div className="lv-upcoming__breaks">
					<span className="lv-ro-label">Breaks to plan for</span>
					<ul className="lv-break-key">{breaks.map((b) => <BreakItem key={`${b.kind}-${b.from}`} info={b} onPlan={onPlan} />)}</ul>
				</div>
			)}
		</section>
	);
}
