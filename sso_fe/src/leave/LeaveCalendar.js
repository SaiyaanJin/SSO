import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarX2 } from "lucide-react";
import { leaveApi } from "./api";
import CalendarLegend from "./CalendarLegend";
import CalendarFilters from "./CalendarFilters";
import PriorityBadge from "./PriorityBadge";
import {
	addDaysISO, addMonthsISO, startOfMonthGridISO, startOfWeekISO, todayISO,
	expandEventsToDays, formatMonthYear, formatDateCompact, getInitials, dayTypeLabel,
	computeLeavePriorities
} from "./utils";

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function rangeFor(view, anchor) {
	if (view === "day") return { from: anchor, to: anchor };
	if (view === "week") return { from: startOfWeekISO(anchor), to: addDaysISO(startOfWeekISO(anchor), 6) };
	const start = startOfMonthGridISO(anchor);
	return { from: start, to: addDaysISO(start, 41) };
}

function step(view, anchor, dir) {
	if (view === "day") return addDaysISO(anchor, dir);
	if (view === "week") return addDaysISO(anchor, dir * 7);
	return addMonthsISO(anchor, dir);
}

function eventTooltip(e, prio) {
	const prioText = prio ? `\nPriority: #${prio.priorityRank} of ${prio.totalCompeting} overlapping request(s)` : "";
	return `${e.employee_name}\n${e.leave_type_name}\n${formatDateCompact(e.from_date)} – ${formatDateCompact(e.to_date)}\n${e.is_pending ? "Pending Approval" : "Approved Leave"}${prioText}`;
}

export default function LeaveCalendar({ me, employees = [], leaveTypes = [], onSelectApplication }) {
	const [view, setView] = useState("month");
	const [anchor, setAnchor] = useState(todayISO());
	const [scope, setScope] = useState("department");
	const [leaveTypeId, setLeaveTypeId] = useState(null);
	const [status, setStatus] = useState("all");
	const [q, setQ] = useState("");
	const [hiddenIds, setHiddenIds] = useState(new Set());
	const [events, setEvents] = useState([]);
	const [alerts, setAlerts] = useState([]);
	const [loading, setLoading] = useState(true);

	const { from, to } = rangeFor(view, anchor);
	const canSeeTeam = me.role === "REPORTING_OFFICER";
	const canSeeDepartment = true;

	useEffect(() => {
		setLoading(true);
		const params = { from, to };
		if (leaveTypeId) params.leave_type_id = leaveTypeId;
		if (status !== "all") params.status = status;
		if (scope === "mine") params.employee_id = me.employee_id;
		leaveApi.getCalendar(params)
			.then((res) => { setEvents(res.events || []); setAlerts(res.concentration_alerts || []); })
			.catch(() => { setEvents([]); setAlerts([]); })
			.finally(() => setLoading(false));
	}, [from, to, leaveTypeId, status, scope]);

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

	const byDate = useMemo(() => expandEventsToDays(visibleEvents, from, to), [visibleEvents, from, to]);

	const days = useMemo(() => {
		const out = [];
		let cur = from;
		while (cur <= to) {
			out.push(cur);
			cur = addDaysISO(cur, 1);
		}
		return out;
	}, [from, to]);

	const anchorMonth = anchor.slice(0, 7);
	const label = view === "day" ? formatDateCompact(anchor) : view === "week" ? `${formatDateCompact(from)} – ${formatDateCompact(to)}` : formatMonthYear(anchor);

	const toggleEmployee = (id) => {
		setHiddenIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id); else next.add(id);
			return next;
		});
	};

	const renderCell = (date, outside) => {
		const dayEvents = byDate[date] || [];
		const isToday = date === todayISO();
		return (
			<div key={date} className={`lv-calendar-cell ${outside ? "lv-calendar-cell--outside" : ""} ${isToday ? "lv-calendar-cell--today" : ""}`}>
				<div className="lv-calendar-cell__date">{Number(date.slice(8, 10))}</div>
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
								onClick={() => onSelectApplication?.(e.application_id)}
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
		<div className="lv-panel">
			<CalendarFilters
				view={view} onViewChange={setView}
				anchorLabel={label}
				onPrev={() => setAnchor((a) => step(view, a, -1))}
				onNext={() => setAnchor((a) => step(view, a, 1))}
				onToday={() => setAnchor(todayISO())}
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

			<div className="lv-calendar-body">
				<div className="lv-calendar-main">
					{loading ? (
						<div className="lv-skeleton" style={{ height: 420, borderRadius: 18 }} />
					) : view === "agenda" ? (
						<AgendaList events={visibleEvents} priorityMap={priorityMap} onSelect={onSelectApplication} />
					) : (
						<div className="lv-calendar-grid">
							{view !== "day" && WEEKDAY_LABELS.map((w) => <div key={w} className="lv-calendar-weekday">{w}</div>)}
							{days.map((d) => renderCell(d, view === "month" && d.slice(0, 7) !== anchorMonth))}
						</div>
					)}
				</div>
				<CalendarLegend employees={employees} hiddenIds={hiddenIds} onToggle={toggleEmployee}
					onShowAll={() => setHiddenIds(new Set())} onHideAll={() => setHiddenIds(new Set(employees.map((e) => e.employee_id)))} />
			</div>
		</div>
	);
}

function AgendaList({ events, priorityMap = {}, onSelect }) {
	const sorted = [...events].sort((a, b) => a.from_date.localeCompare(b.from_date));
	if (sorted.length === 0) {
		return (
			<div className="lv-empty">
				<CalendarX2 size={32} />
				<strong>No leave events scheduled in this period.</strong>
			</div>
		);
	}
	return (
		<div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
			{sorted.map((e, idx) => {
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
