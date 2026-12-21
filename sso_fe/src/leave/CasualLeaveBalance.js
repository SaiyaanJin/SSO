import React from "react";
import { CalendarCheck } from "lucide-react";

/** Casual Leave left per calendar year; `note` says what the figures include. */
export default function CasualLeaveBalance({ balances, note }) {
	if (!balances?.length) return null;
	return (
		<ul className="lv-cl-balance" aria-label="Casual Leave balance">
			{balances.map((b) => (
				<li key={b.year}>
					<CalendarCheck size={15} aria-hidden="true" />
					<span>
						Casual Leave {b.year}: <strong className={b.available <= 0 ? "lv-cl-balance--none" : undefined}>{b.available} of {b.total}</strong> days available
						{(b.used > 0 || b.pending > 0) && (
							<small> ({[b.used > 0 && `${b.used} approved`, b.pending > 0 && `${b.pending} pending`].filter(Boolean).join(", ")})</small>
						)}
					</span>
				</li>
			))}
			{note && <li className="lv-field-hint">{note}</li>}
		</ul>
	);
}
