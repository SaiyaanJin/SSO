import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertTriangle, CalendarPlus, CalendarX2, PartyPopper, Sparkles, X } from "lucide-react";
import { BREAK_META, BreakSuggestions, breakKey, HolidayHero } from "./HolidayHighlights";
import { leaveApi } from "./api";
import CalendarLegend from "./CalendarLegend";
import CalendarFilters, { VIEW_SHORTCUTS } from "./CalendarFilters";
import LeaveImpact from "./LeaveImpact";
import YearOverview from "./YearOverview";
import { buildCalendarFile, downloadBlob } from "./calendarFile";
import { FESTIVALS } from "./festivals";
import PriorityBadge from "./PriorityBadge";
import { LongBreakOutlines } from "./LongBreaks";
import { breaksOn, breakTooltip, findLongBreaks, holidayTooltip, isNonWorkingDay, useHolidays } from "./useHolidays";
import {
	addDaysISO, addMonthsISO, startOfMonthGridISO, startOfWeekISO, todayISO,
	expandEventsToDays, formatMonthYear, formatDateCompact, formatDateHuman, isValidISODate, getInitials, dayTypeLabel,
	computeLeavePriorities, leaveStretches
} from "./utils";

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function rangeFor(view, anchor) {
	if (view === "day") return { from: anchor, to: anchor };
	if (view === "week") return { from: startOfWeekISO(anchor), to: addDaysISO(startOfWeekISO(anchor), 6) };
	if (view === "year") return { from: `${anchor.slice(0, 4)}-01-01`, to: `${anchor.slice(0, 4)}-12-31` };
	if (view === "agenda") {
		const first = `${anchor.slice(0, 7)}-01`;
		return { from: first, to: addDaysISO(addMonthsISO(first, 1), -1) };
	}
	const start = startOfMonthGridISO(anchor);
	return { from: start, to: addDaysISO(start, 41) };
}

function step(view, anchor, dir) {
	if (view === "day") return addDaysISO(anchor, dir);
	if (view === "week") return addDaysISO(anchor, dir * 7);
	return addMonthsISO(anchor, view === "year" ? dir * 12 : dir);
}

function eventTooltip(e, prio) {
	const prioText = prio ? `\nPriority: #${prio.priorityRank} of ${prio.totalCompeting} overlapping request(s)` : "";
	return `${e.employee_name}\n${e.leave_type_name}\n${formatDateCompact(e.from_date)} – ${formatDateCompact(e.to_date)}\n${e.is_pending ? "Pending Approval" : "Approved Leave"}${prioText}`;
}

/** With holidaysOnly nobody's leave is loaded or shown, and no leave can be planned. */
export default function LeaveCalendar({ holidaysOnly = false, me = {}, employees = [], leaveTypes = [], onSelectApplication, onPlan, refreshKey, toastRef }) {
	// View and date live in the address, so Back, reload and shared links keep them
	const [params, setParams] = useSearchParams();
	const view = Object.values(VIEW_SHORTCUTS).includes(params.get("view")) ? params.get("view") : "month";
	const anchor = isValidISODate(params.get("date")) ? params.get("date") : todayISO();
	const show = useCallback((nextView, date) => setParams({ view: nextView, date }, { replace: true }), [setParams]);
	const [selection, setSelection] = useState(null); // { from, to }; to is "" until picked
	const [scope, setScope] = useState("department");
	const [leaveTypeId, setLeaveTypeId] = useState(null);
	const [status, setStatus] = useState("all");
	const [q, setQ] = useState("");
	const [hiddenIds, setHiddenIds] = useState(new Set());
	const [events, setEvents] = useState([]);
	const [alerts, setAlerts] = useState([]);
	const [loading, setLoading] = useState(!holidaysOnly);
	const [loadFailed, setLoadFailed] = useState(false);
	const [holidayError, setHolidayError] = useState("");
	const holidays = useHolidays(setHolidayError);
	const [focusBreak, setFocusBreak] = useState(null); // breakKey of the suggestion pointed at

	const { from, to } = rangeFor(view, anchor);
	const canSeeTeam = me.role === "REPORTING_OFFICER";
	const canSeeDepartment = true;

	useEffect(() => {
		if (holidaysOnly) return undefined;
		let active = true;
		setLoading(true);
		setLoadFailed(false);
		const query = { from, to };
		if (leaveTypeId) query.leave_type_id = leaveTypeId;
		if (status !== "all") query.status = status;
		if (scope === "mine") query.employee_id = me.employee_id;
		leaveApi.getCalendar(query)
			.then((res) => { if (active) { setEvents(res.events || []); setAlerts(res.concentration_alerts || []); } })
			.catch(() => { if (active) { setEvents([]); setAlerts([]); setLoadFailed(true); } })
			.finally(() => { if (active) setLoading(false); });
		return () => { active = false; };
	}, [holidaysOnly, from, to, leaveTypeId, status, scope, me.employee_id, refreshKey]);

	useEffect(() => {
		const onKeyDown = (e) => {
			if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.("input, select, textarea")) return;
			if (document.querySelector(".p-sidebar, .p-dialog")) return;
			const key = e.key.toLowerCase();
			if (key === "escape") setSelection(null);
			else if (key === "t") show(view, todayISO());
			else if (key === "arrowleft") show(view, step(view, anchor, -1));
			else if (key === "arrowright") show(view, step(view, anchor, 1));
			else if (VIEW_SHORTCUTS[key]) show(VIEW_SHORTCUTS[key], anchor);
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [view, anchor, show]);

	const teamIds = useMemo(() => {
		if (scope !== "team") return null;
		return new Set(employees.filter((e) => e.reporting_officer_id === me.employee_id).map((e) => e.employee_id));
	}, [scope, employees, me.employee_id]);

	const visibleEvents = useMemo(() => {
		let list = events;
		if (teamIds) list = list.filter((e) => teamIds.has(e.employee_id) || e.employee_id === me.employee_id);
		if (hiddenIds.size) list = list.filter((e) => !hiddenIds.has(e.employee_id));
		if (q) list = list.filter((e) => e.employee_name.toLowerCase().includes(q.toLowerCase()));
		return list;
	}, [events, teamIds, hiddenIds, q, me.employee_id]);

	const priorityMap = useMemo(() => {
		const adapted = visibleEvents.map((e) => ({ id: e.application_id, ...e }));
		return computeLeavePriorities(adapted);
	}, [visibleEvents]);

	const byDate = useMemo(() => expandEventsToDays(visibleEvents, from, to, (d) => isNonWorkingDay(d, holidays)), [visibleEvents, from, to, holidays]);

	const days = useMemo(() => {
		const out = [];
		let cur = from;
		while (cur <= to) {
			out.push(cur);
			cur = addDaysISO(cur, 1);
		}
		return out;
	}, [from, to]);

	const breaks = useMemo(() => findLongBreaks(from, to, holidays), [from, to, holidays]);

	const anchorMonth = anchor.slice(0, 7);
	// Month view also shows days of the months around it; suggest only this month's breaks
	const suggestFrom = view === "month" ? `${anchorMonth}-01` : from;
	const suggestTo = view === "month" ? addDaysISO(addMonthsISO(suggestFrom, 1), -1) : to;
	const label = view === "year" ? anchor.slice(0, 4) : view === "day" ? formatDateHuman(anchor) : view === "week" ? `${formatDateCompact(from)} – ${formatDateCompact(to)}` : formatMonthYear(anchor);

	// First click picks a day, the second one makes it a range
	const pickDay = (date) => setSelection((prev) => {
		if (!prev || prev.to) return { from: date, to: "" };
		return date < prev.from ? { from: date, to: prev.from } : { from: prev.from, to: date };
	});
	const selected = selection && { from: selection.from, to: selection.to || selection.from };

	const exportCalendar = async () => {
		const year = anchor.slice(0, 4);
		const range = { from: `${year}-01-01`, to: `${year}-12-31` };
		try {
			const res = holidaysOnly ? {} : await leaveApi.getCalendar({ ...range, employee_id: me.employee_id, status: "APPROVED" });
			const entries = [
				...Object.keys(holidays).filter((d) => d >= range.from && d <= range.to)
					.map((d) => ({ id: `holiday-${d}`, title: `Holiday: ${holidays[d].label}`, from: d, to: d })),
				...(res.events || []).flatMap((e) => leaveStretches(e, (d) => isNonWorkingDay(d, holidays))
					.map((s) => ({ id: `${e.application_id}-${s.from}`, title: `On leave (${e.leave_type_name})`, ...s }))),
			];
			if (entries.length === 0) {
				toastRef?.current?.show({ severity: "info", summary: `Nothing to export for ${year}`, detail: `There are no holidays${holidaysOnly ? "" : " or approved leave"} in this year.` });
				return;
			}
			downloadBlob(new Blob([buildCalendarFile(entries)], { type: "text/calendar;charset=utf-8" }), `${holidaysOnly ? "erldc-holidays" : "leave-calendar"}-${year}.ics`);
		} catch (err) {
			toastRef?.current?.show({ severity: "error", summary: "Could not export the calendar", detail: err.message });
		}
	};

	const toggleEmployee = (id) => {
		setHiddenIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id); else next.add(id);
			return next;
		});
	};

	const renderCell = (date, outside, index) => {
		const dayEvents = byDate[date] || [];
		const isToday = date === todayISO();
		const holiday = holidays[date];
		const dayBreaks = breaksOn(date, breaks);
		const focused = focusBreak && dayBreaks.some((b) => breakKey(b) === focusBreak);
		// The longest break starting here gets a badge in the corner
		const firstShown = view === "month" ? `${anchorMonth}-01` : from;
		const starting = dayBreaks.find((b) => b.from === date || (date === firstShown && b.from < date));
		const StartIcon = starting && BREAK_META[starting.kind].icon;
		return (
			<div key={date} onClick={holidaysOnly ? undefined : () => pickDay(date)}
				style={{ "--i": index }}
				className={`${focused ? "lv-hol-cell--focus" : ""} lv-calendar-cell ${selected && date >= selected.from && date <= selected.to ? "lv-calendar-cell--selected" : ""} ${outside ? "lv-calendar-cell--outside" : ""} ${isNonWorkingDay(date, holidays) ? "lv-calendar-cell--off" : ""} ${holiday ? "lv-calendar-cell--holiday" : ""} ${isToday ? "lv-calendar-cell--today" : ""} ${dayBreaks.length ? "lv-long-break" : ""}`}
				title={dayBreaks.map(breakTooltip).join("\n") || undefined}>
				<LongBreakOutlines date={date} breaks={breaks} from={from} to={to} />
				{holidaysOnly
					? <span className="lv-calendar-cell__date">{Number(date.slice(8, 10))}</span>
					: <button type="button" className="lv-calendar-cell__date" aria-label={`Select ${formatDateHuman(date)}`}>{Number(date.slice(8, 10))}</button>}
				{starting && !outside && (
					<span className={`lv-hol-tag lv-break--${starting.kind}`} title={breakTooltip(starting)}>
						<StartIcon size={11} strokeWidth={2.4} aria-hidden="true" />{starting.days}d
					</span>
				)}
				{holiday && (
					<div className="lv-calendar-holiday" title={holidayTooltip(holiday)}>
						<PartyPopper size={12} aria-hidden="true" />{holiday.label}
					</div>
				)}
				{FESTIVALS[date] && (
					<div className="lv-calendar-festival">
						<Sparkles size={11} aria-hidden="true" />{FESTIVALS[date]}
					</div>
				)}
				<div className="lv-calendar-bands">
					{dayEvents.map((e, idx) => {
						const prio = priorityMap[e.application_id];
						return (
							<button
								type="button"
								key={`${e.application_id}-${idx}`}
								className={`lv-calendar-band ${e.is_pending ? "lv-calendar-band--pending" : ""}`}
								style={{ "--lv-band-color": e.employee_color }}
								title={eventTooltip(e, prio)}
								onClick={(ev) => { ev.stopPropagation(); onSelectApplication?.(e.application_id); }}
							>
								<span className="lv-calendar-band__initials">
									{prio && prio.totalCompeting > 1 ? `P${prio.priorityRank}` : getInitials(e.employee_name)}
								</span>
								<span className="lv-calendar-band__name">{e.employee_name} · {e.leave_type_code}</span>
							</button>
						);
					})}
				</div>
			</div>
		);
	};

	return (
		<div className="lv-panel lv-hol">
			<HolidayHero holidays={holidays} year={anchor.slice(0, 4)} onOpenDate={(d) => show("month", d)} />
			<CalendarFilters
				holidaysOnly={holidaysOnly}
				view={view} onViewChange={(v) => show(v, anchor)} onExport={exportCalendar}
				anchorLabel={label}
				onPrev={() => show(view, step(view, anchor, -1))}
				onNext={() => show(view, step(view, anchor, 1))}
				onToday={() => show(view, todayISO())}
				scope={scope} onScopeChange={setScope} canSeeTeam={canSeeTeam} canSeeDepartment={canSeeDepartment}
				leaveTypeId={leaveTypeId} onLeaveTypeChange={setLeaveTypeId} leaveTypes={leaveTypes}
				status={status} onStatusChange={setStatus} q={q} onQChange={setQ}
			/>

			{alerts.filter((d) => d.slice(0, 7) === anchorMonth).length > 0 && (
				<div className="lv-alert lv-alert--warning" style={{ marginBottom: 16 }}>
					<AlertTriangle size={18} />
					<span>
						<strong>High Leave Concentration Alert:</strong> Multiple team members on leave on {alerts.filter((d) => d.slice(0, 7) === anchorMonth).map(formatDateCompact).join(", ")}.
					</span>
				</div>
			)}

			{loadFailed && (
				<div className="lv-alert lv-alert--error" role="alert" style={{ marginBottom: 16 }}>
					<AlertTriangle size={18} /> Leave could not be loaded, so this calendar may be incomplete. Please try again in a moment.
				</div>
			)}

			{holidaysOnly && holidayError && (
				<div className="lv-alert lv-alert--error" role="alert" style={{ marginBottom: 16 }}>
					<AlertTriangle size={18} /> <span>The holidays could not be loaded. {holidayError}</span>
				</div>
			)}

			{selected ? (
				<div className="lv-selection">
					<div className="lv-selection__text">
						<strong>{selected.from === selected.to ? formatDateHuman(selected.from) : `${formatDateHuman(selected.from)} – ${formatDateHuman(selected.to)}`}</strong>
						{!selection.to && <span className="lv-field-hint">Click another day to select a range</span>}
						<LeaveImpact from={selected.from} to={selected.to} me={me} holidays={holidays} />
					</div>
					<button type="button" className="lv-btn lv-btn--primary" onClick={() => onPlan?.(selected)}>
						<CalendarPlus size={16} /> Apply for leave
					</button>
					<button type="button" className="lv-icon-btn" onClick={() => setSelection(null)} aria-label="Clear selected dates" title="Clear (Esc)"><X size={16} /></button>
				</div>
			) : !holidaysOnly && (view === "month" || view === "week") && (
				<p className="lv-field-hint lv-calendar-hint">Click a day, or two days for a range, to see who is away and apply for leave.</p>
			)}

			<div className="lv-calendar-body">
				<div className="lv-calendar-main">
					{loading ? (
						<div className="lv-skeleton" style={{ height: 420, borderRadius: 18 }} />
					) : view === "agenda" ? (
						<AgendaList holidaysOnly={holidaysOnly} events={visibleEvents} priorityMap={priorityMap} onSelect={onSelectApplication}
							holidays={Object.keys(holidays).filter((d) => d >= from && d <= to).map((d) => ({ date: d, ...holidays[d] }))} />
					) : view === "year" ? (
						<YearOverview year={anchor.slice(0, 4)} holidays={holidays} breaks={breaks} byDate={byDate}
							onOpenMonth={(date) => show("month", date)} onPlan={holidaysOnly ? undefined : onPlan} />
					) : (
						<>
							<div className={`lv-calendar-grid ${view === "day" ? "lv-calendar-grid--day" : ""} ${holidaysOnly ? "lv-calendar-grid--readonly" : ""} ${focusBreak ? "lv-hol-grid--focusing" : ""}`}>
								{view !== "day" && WEEKDAY_LABELS.map((w, i) => <div key={w} className={`lv-calendar-weekday ${i === 0 || i === 6 ? "lv-calendar-weekday--off" : ""}`}>{w}</div>)}
								{days.map((d, i) => renderCell(d, view === "month" && d.slice(0, 7) !== anchorMonth, i))}
							</div>
							<ul className="lv-break-key">
								<li><span className="lv-key-swatch lv-daypicker__day--off" aria-hidden="true" /> Weekend or holiday</li>
								{!holidaysOnly && (
									<>
										<li><span className="lv-key-swatch lv-key-swatch--leave" aria-hidden="true" /> Approved leave</li>
										<li><span className="lv-key-swatch lv-key-swatch--leave lv-calendar-band--pending" aria-hidden="true" /> Pending leave</li>
									</>
								)}
							</ul>
							<BreakSuggestions breaks={breaks} from={suggestFrom} to={suggestTo} holidays={holidays} onPlan={holidaysOnly ? undefined : onPlan}
								focus={focusBreak} onFocus={setFocusBreak} onOpenDate={(d) => show("month", d)} />
						</>
					)}
				</div>
				{!holidaysOnly && (
					<CalendarLegend employees={employees} hiddenIds={hiddenIds} onToggle={toggleEmployee}
						onShowAll={() => setHiddenIds(new Set())} onHideAll={() => setHiddenIds(new Set(employees.map((e) => e.employee_id)))} />
				)}
			</div>
		</div>
	);
}

function AgendaList({ holidaysOnly, events, holidays = [], priorityMap = {}, onSelect }) {
	const sorted = [...holidays.map((h) => ({ ...h, from_date: h.date, isHoliday: true })), ...events]
		.sort((a, b) => a.from_date.localeCompare(b.from_date));
	if (sorted.length === 0) {
		return (
			<div className="lv-empty">
				<CalendarX2 size={32} />
				<strong>{holidaysOnly ? "No holidays in this month." : "No leave or holidays in this month."}</strong>
			</div>
		);
	}
	return (
		<div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
			{sorted.map((e, idx) => {
				if (e.isHoliday) {
					return (
						<div key={e.date} className="lv-agenda-holiday">
							<strong>{e.label}</strong>
							<span>{formatDateHuman(e.date)}{e.note && ` · ${e.note}`}</span>
						</div>
					);
				}
				const prio = priorityMap[e.application_id] || { priorityRank: 1, totalCompeting: 1 };
				return (
					<button type="button" key={idx} onClick={() => onSelect?.(e.application_id)}
						className="lv-queue-card" style={{ "--lv-queue-accent": e.employee_color, cursor: "pointer", textAlign: "left" }}>
						<div className="lv-queue-card__head">
							<span style={{ fontWeight: 800, fontSize: "0.92rem", color: "var(--lv-text)" }}>{e.employee_name}</span>
							<div style={{ display: "flex", gap: 8, alignItems: "center" }}>
								<PriorityBadge rank={prio.priorityRank} totalCompeting={prio.totalCompeting} size="sm" />
								<span className={`lv-pill ${e.is_pending ? "lv-pill--pending" : "lv-pill--approved"}`}>
									<span className="lv-status-dot" />
									{e.is_pending ? "Pending" : "Approved"}
								</span>
							</div>
						</div>
						<div className="lv-queue-card__meta">
							<span>{e.leave_type_name}</span>
							<span>{formatDateCompact(e.from_date)} – {formatDateCompact(e.to_date)}</span>
							<span>{dayTypeLabel(e.day_type)}</span>
						</div>
					</button>
				);
			})}
		</div>
	);
}
