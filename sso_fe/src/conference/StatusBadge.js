import React from "react";
import { formatTimeHuman, statusLabel } from "./utils";

const BOOKING_TONE = {
	confirmed: "teal",
	ongoing: "amber",
	completed: "neutral",
	cancelled: "rose",
};

/** Dot + text label — never relies on color alone. */
export function BookingStatusBadge({ status, size = "md" }) {
	const tone = BOOKING_TONE[status] || "neutral";
	return (
		<span className={`cb-dot-badge cb-dot-badge--${tone} cb-dot-badge--${size}`}>
			<span className="cb-dot-badge__dot" aria-hidden="true" />
			{statusLabel(status)}
		</span>
	);
}

export function RoomAvailabilityBadge({ occupied, until, size = "md" }) {
	return (
		<span className={`cb-dot-badge cb-dot-badge--${occupied ? "rose" : "teal"} cb-dot-badge--${size}`}>
			<span className="cb-dot-badge__dot" aria-hidden="true" />
			{occupied ? `Occupied until ${formatTimeHuman(until)}` : "Available now"}
		</span>
	);
}
