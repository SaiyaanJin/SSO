import React, { useState } from "react";
import { BreakSuggestions, breakKey } from "./HolidayHighlights";
import { LongBreakKey, LongBreakOutlines } from "./LongBreaks";
import { breaksOn, breakTooltip, holidayTooltip, isNonWorkingDay } from "./useHolidays";
import { addDaysISO, addMonthsISO, buildMonthGrid, formatDateHuman, todayISO } from "./utils";

const WEEKDAY_INITIALS = ["S", "M", "T", "W", "T", "F", "S"];
const monthName = (date) => new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", { month: "long" });

export default function YearOverview({ year, holidays, breaks, byDate, onOpenMonth, onPlan, holidaysOnly = false }) {
	const [focus, setFocus] = useState(null);
	const from = `${year}-01-01`;
	const to = `${year}-12-31`;
	const months = Array.from({ length: 12 }, (_, i) => addMonthsISO(from, i));
	const yearHolidays = Object.keys(holidays).filter((d) => d >= from && d <= to).sort();

	return (
		<div className={`lv-year ${focus ? "lv-hol-grid--focusing" : ""}`}>
			<div className="lv-year__grid">
				{months.map((start) => (
					<MiniMonth key={start} start={start} holidays={holidays} breaks={breaks} byDate={byDate} focus={focus} onOpen={() => onOpenMonth(start)} />
				))}
			</div>
			<div className="lv-year__lists">
				<section>
					<h3>Holidays in {year}</h3>
					{yearHolidays.length === 0 ? <p className="lv-field-hint">No holidays have been entered for {year}.</p> : (
						<ol className="lv-year__holidays">
							{yearHolidays.map((d) => (
								<li key={d}>
									<strong>{holidays[d].label}</strong>
									<span>{formatDateHuman(d)}{holidays[d].note && ` · ${holidays[d].note}`}</span>
								</li>
							))}
						</ol>
					)}
				</section>
				<section>
					{holidaysOnly ? (
						<BreakSuggestions breaks={breaks} from={from} to={to} holidays={holidays} heading={`Long breaks in ${year}`}
							focus={focus} onFocus={setFocus} onOpenDate={onOpenMonth} />
					) : (
						<>
							<h3>Long breaks in {year}</h3>
							<LongBreakKey breaks={breaks} from={from} to={to} onPlan={onPlan} />
						</>
					)}
				</section>
			</div>
		</div>
	);
}

function MiniMonth({ start, holidays, breaks, byDate, focus, onOpen }) {
	const month = start.slice(0, 7);
	const days = buildMonthGrid(start);
	const last = addDaysISO(addMonthsISO(start, 1), -1);
	return (
		<div className="lv-mini">
			<button type="button" className="lv-mini__title" onClick={onOpen} title="Open this month">{monthName(start)}</button>
			<div className="lv-mini__grid">
				{WEEKDAY_INITIALS.map((w, i) => <span key={i} className="lv-mini__weekday" aria-hidden="true">{w}</span>)}
				{days.map((d) => {
					if (d.slice(0, 7) !== month) return <span key={d} />;
					const away = [...new Set((byDate[d] || []).map((e) => e.employee_name))];
					const dayBreaks = breaksOn(d, breaks);
					const classes = ["lv-mini__day"];
					if (isNonWorkingDay(d, holidays)) classes.push("lv-daypicker__day--off");
					if (holidays[d]) classes.push("lv-daypicker__day--holiday");
					if (d === todayISO()) classes.push("lv-mini__day--today");
					if (dayBreaks.length) classes.push("lv-long-break");
					if (focus && dayBreaks.some((b) => breakKey(b) === focus)) classes.push("lv-hol-cell--focus");
					const title = [
						holidays[d] && holidayTooltip(holidays[d]),
						...dayBreaks.map(breakTooltip),
						away.length > 0 && `On leave: ${away.join(", ")}`,
					].filter(Boolean).join("\n");
					return (
						<span key={d} className={classes.join(" ")} title={title || undefined}>
							{Number(d.slice(8, 10))}
							{away.length > 0 && <i className="lv-mini__dot" aria-hidden="true" />}
							<LongBreakOutlines date={d} breaks={breaks} from={start} to={last} />
						</span>
					);
				})}
			</div>
		</div>
	);
}
