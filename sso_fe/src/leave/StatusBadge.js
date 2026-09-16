import React from "react";
import { STATUS_TONE, statusLabel } from "./utils";

export default function StatusBadge({ status }) {
	const tone = STATUS_TONE[status] || "neutral";
	return (
		<span className={`lv-pill lv-pill--${tone}`}>
			<span className="lv-status-dot" aria-hidden="true" />
			{statusLabel(status)}
		</span>
	);
}
