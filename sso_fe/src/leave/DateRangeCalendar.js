import React, { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";
import { addMonthsISO, buildMonthGrid, formatDateHuman, formatMonthYear, todayISO } from "./utils";
import { LongBreakKey, LongBreakOutlines } from "./LongBreaks";
import { breaksOn, breakTooltip, findLongBreaks, holidayTooltip, isNonWorkingDay, useHolidays } from "./useHolidays";

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function DateRangeCalendar({ fromDate, toDate, onChange }) {
	const [anchor, setAnchor] = useState(fromDate || todayISO());
	// Show the chosen dates when they are filled in from outside, as when editing
	useEffect(() => { if (fromDate) setAnchor(fromDate); }, [fromDate]);
	const anchorMonth = anchor.slice(0, 7);
	const days = buildMonthGrid(anchor);
	const holidays = useHolidays();
	const lastDay = days[days.length - 1];
	const breaks = findLongBreaks(days[0], lastDay, holidays);
	const monthHolidays = days.filter((d) => holidays[d] && d.slice(0, 7) === anchorMonth);

	const pick = (day) => {
		if (!fromDate || (fromDate && toDate)) {
			onChange({ from: day, to: "" });
		} else if (day < fromDate) {
			onChange({ from: day, to: fromDate });
		} else {
			onChange({ from: fromDate, to: day });
		}
	};

	const clear = (e) => {
		e.stopPropagation();
		onChange({ from: "", to: "" });
	};

	const dayClass = (day, outside) => {
		const classes = ["lv-daypicker__day"];
		if (outside) classes.push("lv-daypicker__day--outside");
		if (isNonWorkingDay(day, holidays)) classes.push("lv-daypicker__day--off");
		if (holidays[day]) classes.push("lv-daypicker__day--holiday");
		if (breaksOn(day, breaks).length) classes.push("lv-long-break");
		if (day === todayISO()) classes.push("lv-daypicker__day--today");
		if (fromDate && toDate && day === fromDate && day === toDate) classes.push("lv-daypicker__day--single");
		else if (fromDate && day === fromDate && toDate) classes.push("lv-daypicker__day--range-start");
		else if (toDate && day === toDate) classes.push("lv-daypicker__day--range-end");
		else if (fromDate && !toDate && day === fromDate) classes.push("lv-daypicker__day--single");
		else if (fromDate && toDate && day > fromDate && day < toDate) classes.push("lv-daypicker__day--in-range");
		return classes.join(" ");
	};

	return (
		<div className="lv-daypicker">
			<div className="lv-daypicker__head">
				<button type="button" className="lv-icon-btn" onClick={() => setAnchor((a) => addMonthsISO(a, -1))} aria-label="Previous month">
					<ChevronLeft size={16} />
				</button>
				<span className="lv-daypicker__title">{formatMonthYear(anchor)}</span>
				<button type="button" className="lv-icon-btn" onClick={() => setAnchor((a) => addMonthsISO(a, 1))} aria-label="Next month">
					<ChevronRight size={16} />
				</button>
			</div>

			<div className="lv-daypicker__grid">
				{WEEKDAY_LABELS.map((w) => <div key={w} className="lv-daypicker__weekday">{w}</div>)}
				{days.map((d) => (
					<button
						type="button"
						key={d}
						className={dayClass(d, d.slice(0, 7) !== anchorMonth)}
						title={[holidays[d] && holidayTooltip(holidays[d]), ...breaksOn(d, breaks).map(breakTooltip)].filter(Boolean).join("\n") || undefined}
						onClick={() => pick(d)}
					>
						{Number(d.slice(8, 10))}
						<LongBreakOutlines date={d} breaks={breaks} from={days[0]} to={lastDay} />
					</button>
				))}
			</div>

			{monthHolidays.length > 0 && (
				<ul className="lv-daypicker__holidays">
					{monthHolidays.map((d) => (
						<li key={d}><strong>{Number(d.slice(8, 10))}</strong> {holidays[d].label}{holidays[d].note && ` (${holidays[d].note})`}</li>
					))}
				</ul>
			)}

			<LongBreakKey breaks={breaks} from={days[0]} to={lastDay} onPlan={onChange} planLabel="Use dates" />

			<div className="lv-daypicker__summary">
				<span style={{ fontWeight: 700, color: "var(--lv-text)" }}>
					{fromDate && toDate
						? `${formatDateHuman(fromDate)} – ${formatDateHuman(toDate)}`
						: fromDate
						? `${formatDateHuman(fromDate)} – select end date`
						: "Select start date on calendar"}
				</span>
				{(fromDate || toDate) && (
					<button type="button" className="lv-btn lv-btn--text" onClick={clear} style={{ fontSize: 12 }}>
						<RotateCcw size={12} /> Clear
					</button>
				)}
			</div>
		</div>
	);
}
