import React, { useState } from "react";
import { ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";
import { addMonthsISO, buildMonthGrid, formatDateHuman, formatMonthYear, todayISO } from "./utils";

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function DateRangeCalendar({ fromDate, toDate, onChange }) {
	const [anchor, setAnchor] = useState(fromDate || todayISO());
	const anchorMonth = anchor.slice(0, 7);
	const days = buildMonthGrid(anchor);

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
						onClick={() => pick(d)}
					>
						{Number(d.slice(8, 10))}
					</button>
				))}
			</div>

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
