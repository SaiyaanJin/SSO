import React, { useState } from "react";
import { Search, Users } from "lucide-react";
import { getInitials } from "./utils";

export default function CalendarLegend({ employees, hiddenIds, onToggle, onShowAll, onHideAll }) {
	const [q, setQ] = useState("");
	const filtered = q ? employees.filter((e) => e.name.toLowerCase().includes(q.toLowerCase())) : employees;

	return (
		<div className="lv-legend lv-panel">
			<div className="lv-legend__head">
				<strong style={{ display: "flex", alignItems: "center", gap: 6 }}>
					<Users size={14} style={{ color: "var(--lv-teal)" }} /> EMPLOYEE LEGEND
				</strong>
				<div className="lv-legend__actions">
					<button type="button" onClick={onShowAll}>Show All</button>
					<button type="button" onClick={onHideAll}>Hide All</button>
				</div>
			</div>
			<span className="lv-search">
				<Search size={14} />
				<input className="lv-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter employee..." />
			</span>
			<div className="lv-legend-list">
				{filtered.map((e) => {
					const off = hiddenIds.has(e.employee_id);
					return (
						<button type="button" key={e.employee_id} className={`lv-legend-item ${off ? "lv-legend-item--off" : ""}`}
							onClick={() => onToggle(e.employee_id)} title={off ? "Click to show on calendar" : "Click to hide from calendar"}>
							<span className="lv-legend-dot" style={{ "--lv-dot-color": e.color }} aria-hidden="true" />
							<span>{getInitials(e.name)} — {e.name}</span>
						</button>
					);
				})}
			</div>
		</div>
	);
}
