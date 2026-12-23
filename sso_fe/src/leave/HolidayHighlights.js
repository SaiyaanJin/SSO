import React from "react";
import { CalendarHeart, CalendarPlus, Link2, PartyPopper, Plane, Sparkles, Sun, Trophy } from "lucide-react";
import { breakTooltip, findLongBreaks, isNonWorkingDay, listBreaks } from "./useHolidays";
import { addDaysISO, formatDateCompact, formatDateHuman, todayISO } from "./utils";

/** How each kind of break is shown on the holidays page. */
export const BREAK_META = {
	weekend: { title: "Long weekend", icon: Sun },
	bridge: { title: "Bridge holiday", icon: Link2 },
	week: { title: "Longest possible break", icon: Plane },
};

export const breakKey = (b) => `${b.kind}-${b.from}`;

const daysBetween = (from, to) => Math.round((new Date(`${to}T00:00:00`) - new Date(`${from}T00:00:00`)) / 86400000);
const weekdayShort = (date) => new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short" });
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Most days off for each day of leave; longer breaks win a tie. */
function bestValue(items) {
	return items.filter((b) => b.leaveDays > 0)
		.sort((a, b) => b.days / b.leaveDays - a.days / a.leaveDays || b.days - a.days)[0];
}

/** Banner: the next holiday with a countdown, and the year in numbers. */
export function HolidayHero({ holidays, year, onOpenDate }) {
	const today = todayISO();
	const next = Object.keys(holidays).filter((d) => d >= today).sort()[0];
	const yearFrom = `${year}-01-01`;
	const yearTo = `${year}-12-31`;
	const yearHolidays = Object.keys(holidays).filter((d) => d >= yearFrom && d <= yearTo);
	const yearBreaks = listBreaks(findLongBreaks(yearFrom, yearTo, holidays), yearFrom, yearTo);
	const best = bestValue(yearBreaks.filter((b) => b.leaveFrom >= today));
	const daysAway = next ? daysBetween(today, next) : null;

	return (
		<section className="lv-hol-hero" aria-label="Holiday highlights">
			<div className="lv-hol-hero__glow" aria-hidden="true" />
			{next ? (
				<button type="button" className="lv-hol-hero__next" onClick={() => onOpenDate(next)} title="Show this month">
					<span className="lv-hol-hero__count" aria-hidden="true">
						<strong>{daysAway}</strong>
						<small>{daysAway === 1 ? "day" : "days"}</small>
					</span>
					<span className="lv-hol-hero__next-text">
						<span className="lv-hol-hero__eyebrow"><PartyPopper size={14} aria-hidden="true" />
							Next holiday · {daysAway === 0 ? "today" : daysAway === 1 ? "tomorrow" : `in ${daysAway} days`}
						</span>
						<strong className="lv-hol-hero__name">{holidays[next].label}</strong>
						<span className="lv-hol-hero__date">{formatDateHuman(next)}</span>
					</span>
				</button>
			) : (
				<div className="lv-hol-hero__next">
					<span className="lv-hol-hero__next-text">
						<span className="lv-hol-hero__eyebrow"><CalendarHeart size={14} aria-hidden="true" /> No more holidays entered yet</span>
					</span>
				</div>
			)}
			<dl className="lv-hol-hero__stats">
				<div>
					<dt>Holidays in {year}</dt>
					<dd>{yearHolidays.length}</dd>
				</div>
				<div>
					<dt>Long breaks</dt>
					<dd>{yearBreaks.length}</dd>
				</div>
				{best && (
					<div className="lv-hol-hero__best">
						<dt><Trophy size={13} aria-hidden="true" /> Best value</dt>
						<dd>
							{best.days} days off <span>for {plural(best.leaveDays, "leave day")}</span>
							<button type="button" className="lv-hol-hero__link" onClick={() => onOpenDate(best.from)}>
								{formatDateCompact(best.from)} – {formatDateCompact(best.to)}
							</button>
						</dd>
					</div>
				)}
			</dl>
		</section>
	);
}

/** Cards for the breaks in from..to. Pointing at one lights it up on the calendar.
 * With onPlan, a break that needs leave still to come gets an Apply button. */
export function BreakSuggestions({ breaks, from, to, holidays, focus, onFocus, onOpenDate, onPlan, heading = "Smart break suggestions" }) {
	const items = listBreaks(breaks, from, to);
	const today = todayISO();
	if (items.length === 0) {
		return (
			<p className="lv-hol-empty"><CalendarHeart size={16} aria-hidden="true" /> No long breaks in this period.</p>
		);
	}
	const best = bestValue(items.filter((b) => b.to >= today));

	return (
		<section className="lv-hol-suggest" aria-label={heading}>
			<h3 className="lv-hol-suggest__title"><Sparkles size={16} aria-hidden="true" /> {heading}</h3>
			<ul className="lv-hol-suggest__list">
				{items.map((b, i) => {
					const { title, icon: Icon } = BREAK_META[b.kind];
					const key = breakKey(b);
					const past = b.to < today;
					const dayList = [];
					for (let d = b.from; d <= b.to; d = addDaysISO(d, 1)) dayList.push(d);
					const canPlan = onPlan && b.leaveDays > 0 && b.leaveFrom >= today;
					return (
						<li key={key} style={{ "--i": i }}
							onMouseEnter={() => onFocus(key)} onMouseLeave={() => onFocus(null)}>
							<button type="button"
								className={`lv-hol-card lv-break--${b.kind} ${focus === key ? "lv-hol-card--focus" : ""} ${past ? "lv-hol-card--past" : ""} ${canPlan ? "lv-hol-card--plannable" : ""}`}
								onFocus={() => onFocus(key)} onBlur={() => onFocus(null)}
								onClick={() => onOpenDate(b.from)}
								aria-label={`${title}: ${formatDateHuman(b.from)} to ${formatDateHuman(b.to)}, ${b.days} days off${b.leaveDays ? `, ${plural(b.leaveDays, "day")} of leave` : ""}. Show on the calendar.`}>
								<span className="lv-hol-card__icon" aria-hidden="true"><Icon size={18} strokeWidth={2.2} /></span>
								<span className="lv-hol-card__body">
									<span className="lv-hol-card__kind">
										{title}
										{best && key === breakKey(best) && <span className="lv-hol-card__badge"><Trophy size={11} aria-hidden="true" /> Best value</span>}
										{past && <span className="lv-hol-card__badge lv-hol-card__badge--past">Passed</span>}
									</span>
									<span className="lv-hol-card__dates">{formatDateCompact(b.from)} – {formatDateCompact(b.to)}</span>
									<span className="lv-hol-card__strip" aria-hidden="true">
										{dayList.map((d) => {
											const off = isNonWorkingDay(d, holidays);
											return (
												<span key={d} title={`${formatDateHuman(d)}: ${holidays[d]?.label || (off ? "weekend" : "take leave")}`}
													className={`lv-hol-day ${holidays[d] ? "lv-hol-day--holiday" : off ? "lv-hol-day--off" : "lv-hol-day--leave"}`}>
													{weekdayShort(d).slice(0, 2)}
												</span>
											);
										})}
									</span>
								</span>
								<span className="lv-hol-card__score">
									<strong>{b.days}</strong>
									<small>days off</small>
									<em className={b.leaveDays ? "" : "lv-hol-card__free"}>{b.leaveDays ? `${plural(b.leaveDays, "leave day")}` : "No leave needed"}</em>
								</span>
							</button>
							{canPlan && (
								<button type="button" className={`lv-plan-btn lv-hol-card__plan lv-break--${b.kind}`}
									onFocus={() => onFocus(key)} onBlur={() => onFocus(null)}
									onClick={() => onPlan({ from: b.leaveFrom, to: b.leaveTo })} aria-label={`Apply: ${breakTooltip(b)}`}>
									<CalendarPlus size={13} aria-hidden="true" /> Apply for {plural(b.leaveDays, "day")}
								</button>
							)}
						</li>
					);
				})}
			</ul>
			<ul className="lv-hol-legend" aria-label="Key">
				<li><span className="lv-hol-day lv-hol-day--holiday" aria-hidden="true" /> Holiday</li>
				<li><span className="lv-hol-day lv-hol-day--off" aria-hidden="true" /> Weekend</li>
				<li><span className="lv-hol-day lv-hol-day--leave" aria-hidden="true" /> Day of leave to take</li>
			</ul>
		</section>
	);
}
