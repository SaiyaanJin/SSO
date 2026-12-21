import React from "react";
import { CalendarPlus } from "lucide-react";
import { breakTooltip, breaksOn, breakSides, listBreaks } from "./useHolidays";
import { todayISO } from "./utils";

/** Outlines of the breaks a day belongs to; its parent needs .lv-long-break. */
export function LongBreakOutlines({ date, breaks, from, to }) {
	return breaksOn(date, breaks).map((b, depth) => {
		const sides = breakSides(date, breaks[b.kind], from, to);
		return (
			<span
				key={b.kind}
				aria-hidden="true"
				className={`lv-break-outline lv-break--${b.kind}`}
				style={{
					borderWidth: sides.map((s) => (s ? "2px" : "0")).join(" "),
					// Each nested break steps in from the one around it
					inset: sides.map((s) => `calc(var(--lv-break-inset) + ${s ? depth * 4 : 0}px)`).join(" "),
				}}
			/>
		);
	});
}

/** One break with its colour and, if it needs leave, a button to plan it. */
export function BreakItem({ info, onPlan, planLabel = "Apply" }) {
	const canPlan = onPlan && info.leaveDays > 0 && info.leaveFrom >= todayISO();
	return (
		<li>
			<span className={`lv-break-key__swatch lv-break--${info.kind}`} aria-hidden="true" />
			<span>{breakTooltip(info)}</span>
			{canPlan && (
				<button type="button" className="lv-plan-btn" onClick={() => onPlan({ from: info.leaveFrom, to: info.leaveTo })}
					aria-label={`${planLabel}: ${breakTooltip(info)}`}>
					<CalendarPlus size={13} aria-hidden="true" /> {planLabel}
				</button>
			)}
		</li>
	);
}

/** Colour key: every break touching from..to. */
export function LongBreakKey({ breaks, from, to, onPlan, planLabel }) {
	const items = listBreaks(breaks, from, to);
	if (items.length === 0) return null;
	return (
		<ul className="lv-break-key">
			{items.map((b) => <BreakItem key={`${b.kind}-${b.from}`} info={b} onPlan={onPlan} planLabel={planLabel} />)}
		</ul>
	);
}
