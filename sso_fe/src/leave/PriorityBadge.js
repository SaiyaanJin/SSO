import React from "react";
import { Sparkles, Clock, AlertCircle } from "lucide-react";

export default function PriorityBadge({ rank = 1, totalCompeting = 1, size = "normal", compact = false }) {
	const ordinal = (n) => {
		const s = ["th", "st", "nd", "rd"];
		const v = n % 100;
		return n + (s[(v - 20) % 10] || s[v] || s[0]);
	};

	let toneClass = "lv-priority-badge--p1";
	let Icon = Sparkles;
	let label = "1st Applicant (High Priority)";

	if (rank === 1) {
		toneClass = "lv-priority-badge--p1";
		Icon = Sparkles;
		label = totalCompeting > 1 ? "P1 · High Priority (1st Applied)" : "P1 · 1st Applied";
	} else if (rank === 2) {
		toneClass = "lv-priority-badge--p2";
		Icon = Clock;
		label = `P2 · 2nd Applied`;
	} else {
		toneClass = "lv-priority-badge--p3";
		Icon = AlertCircle;
		label = `P${rank} · ${ordinal(rank)} Applied`;
	}

	const tooltip = `Submitted ${ordinal(rank)} among ${totalCompeting} overlapping date application(s).`;

	return (
		<span className={`lv-priority-badge ${toneClass} ${size === "sm" ? "lv-priority-badge--sm" : ""}`} title={tooltip}>
			<Icon size={size === "sm" ? 12 : 14} />
			<span>{compact ? `P${rank}` : label}</span>
		</span>
	);
}
