import React from "react";
import { getInitials } from "./utils";

export default function EmployeeChip({ name, color, size, subtitle }) {
	return (
		<span className={`lv-chip ${size === "sm" ? "lv-chip--sm" : ""}`}>
			<span className="lv-chip__avatar" style={{ "--lv-chip-color": color }} aria-hidden="true">
				{getInitials(name)}
			</span>
			<span style={{ display: "inline-flex", flexDirection: "column" }}>
				<span className="lv-chip__name">{name}</span>
				{subtitle && <span className="lv-chip__sub">{subtitle}</span>}
			</span>
		</span>
	);
}
