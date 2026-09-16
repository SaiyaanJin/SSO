import React from "react";
import { ChevronLeft, ChevronRight, Search, Calendar as CalendarIcon } from "lucide-react";

const VIEW_OPTIONS = [
	{ label: "Month", value: "month" },
	{ label: "Week", value: "week" },
	{ label: "Day", value: "day" },
	{ label: "Agenda", value: "agenda" },
];

const SCOPE_OPTIONS = [
	{ label: "My Leave", value: "mine" },
	{ label: "My Team", value: "team" },
	{ label: "IT Department", value: "department" },
];

export default function CalendarFilters({
	view, onViewChange, anchorLabel, onPrev, onNext, onToday,
	scope, onScopeChange, canSeeTeam, canSeeDepartment,
	leaveTypeId, onLeaveTypeChange, leaveTypes, status, onStatusChange, q, onQChange,
}) {
	const scopeOptions = SCOPE_OPTIONS.filter((o) => o.value === "mine" || (o.value === "team" && canSeeTeam) || (o.value === "department" && canSeeDepartment));

	return (
		<div className="lv-calendar-toolbar">
			<div className="lv-calendar-toolbar__nav">
				<button type="button" className="lv-icon-btn" onClick={onPrev} aria-label="Previous"><ChevronLeft size={16} /></button>
				<span className="lv-calendar-toolbar__title">
					<CalendarIcon size={18} style={{ color: "var(--lv-teal)", verticalAlign: -3, marginRight: 6 }} />
					{anchorLabel}
				</span>
				<button type="button" className="lv-icon-btn" onClick={onNext} aria-label="Next"><ChevronRight size={16} /></button>
				<button type="button" className="lv-btn lv-btn--ghost lv-btn--sm" onClick={onToday}>Today</button>
			</div>
			<div className="lv-calendar-toolbar__filters">
				<span className="lv-search">
					<Search size={14} />
					<input className="lv-input" value={q} onChange={(e) => onQChange(e.target.value)} placeholder="Filter employee..." style={{ width: 150 }} />
				</span>
				<select className="lv-select" value={leaveTypeId || ""} onChange={(e) => onLeaveTypeChange(e.target.value ? Number(e.target.value) : null)}>
					<option value="">All Leave Types</option>
					{leaveTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
				</select>
				<select className="lv-select" value={status} onChange={(e) => onStatusChange(e.target.value)}>
					<option value="all">Approved + Pending</option>
					<option value="APPROVED">Approved Only</option>
				</select>
				<select className="lv-select" value={scope} onChange={(e) => onScopeChange(e.target.value)}>
					{scopeOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
				</select>
				<select className="lv-select" value={view} onChange={(e) => onViewChange(e.target.value)}>
					{VIEW_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
				</select>
			</div>
		</div>
	);
}
