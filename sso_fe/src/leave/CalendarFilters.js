import React from "react";
import { CalendarArrowDown, ChevronLeft, ChevronRight, Search } from "lucide-react";

const VIEW_OPTIONS = [
	{ label: "Year", value: "year", key: "Y" },
	{ label: "Month", value: "month", key: "M" },
	{ label: "Week", value: "week", key: "W" },
	{ label: "Day", value: "day", key: "D" },
	{ label: "Agenda", value: "agenda", key: "A" },
];

/** Shortcut key (lower case) to view. */
export const VIEW_SHORTCUTS = Object.fromEntries(VIEW_OPTIONS.map((o) => [o.key.toLowerCase(), o.value]));

const SCOPE_OPTIONS = [
	{ label: "My Leave", value: "mine" },
	{ label: "My Team", value: "team" },
	{ label: "IT Department", value: "department" },
];

export default function CalendarFilters({
	holidaysOnly, view, onViewChange, anchorLabel, onPrev, onNext, onToday, onExport,
	scope, onScopeChange, canSeeTeam, canSeeDepartment,
	leaveTypeId, onLeaveTypeChange, leaveTypes, status, onStatusChange, q, onQChange,
}) {
	const scopeOptions = SCOPE_OPTIONS.filter((o) => o.value === "mine" || (o.value === "team" && canSeeTeam) || (o.value === "department" && canSeeDepartment));

	return (
		<div className="lv-calendar-toolbar">
			<div className="lv-calendar-toolbar__nav">
				<button type="button" className="lv-btn lv-btn--ghost lv-btn--sm" onClick={onToday} title="Go to today (T)">Today</button>
				<button type="button" className="lv-icon-btn" onClick={onPrev} aria-label="Previous" title="Previous (←)"><ChevronLeft size={16} /></button>
				<button type="button" className="lv-icon-btn" onClick={onNext} aria-label="Next" title="Next (→)"><ChevronRight size={16} /></button>
				<h2 className="lv-calendar-toolbar__title" aria-live="polite">{anchorLabel}</h2>
			</div>
			<div className="lv-segmented" role="group" aria-label="Calendar view">
				{VIEW_OPTIONS.map((o) => (
					<button type="button" key={o.value} aria-pressed={view === o.value} title={`${o.label} view (${o.key})`}
						onClick={() => onViewChange(o.value)}>{o.label}</button>
				))}
			</div>
			<div className="lv-calendar-toolbar__filters">
				{!holidaysOnly && (
					<>
						<span className="lv-search">
							<Search size={14} />
							<input className="lv-input" value={q} onChange={(e) => onQChange(e.target.value)} placeholder="Filter employee..."
								aria-label="Filter by employee name" style={{ width: 160 }} />
						</span>
						<select className="lv-select" aria-label="Whose leave" value={scope} onChange={(e) => onScopeChange(e.target.value)}>
							{scopeOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
						</select>
						<select className="lv-select" aria-label="Leave type" value={leaveTypeId || ""} onChange={(e) => onLeaveTypeChange(e.target.value ? Number(e.target.value) : null)}>
							<option value="">All Leave Types</option>
							{leaveTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
						</select>
						<select className="lv-select" aria-label="Status" value={status} onChange={(e) => onStatusChange(e.target.value)}>
							<option value="all">Approved + Pending</option>
							<option value="APPROVED">Approved Only</option>
						</select>
					</>
				)}
				<button type="button" className="lv-btn lv-btn--ghost lv-btn--sm" onClick={onExport}
					title={`Download the year's holidays${holidaysOnly ? "" : " and your approved leave"} for Outlook or your phone`}>
					<CalendarArrowDown size={15} /> Add to Outlook
				</button>
			</div>
		</div>
	);
}
