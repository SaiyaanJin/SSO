import React, { useState } from "react";
import { ChevronDown } from "lucide-react";
import { classNames, colorForName, getInitials } from "./utils";

/**
 * Overlapping initials avatars with a "+N" overflow — click to expand into
 * the full participant list inline. Keeps a 7-person meeting from turning
 * into seven full cards every time it's shown in a compact context.
 */
export default function AvatarStack({ people, max = 4, size = "md" }) {
	const [expanded, setExpanded] = useState(false);
	if (!people || people.length === 0) return null;

	const shown = people.slice(0, max);
	const overflow = people.length - shown.length;

	return (
		<div className="cb-avatar-stack-wrap">
			<button
				type="button"
				className={classNames("cb-avatar-stack", `cb-avatar-stack--${size}`)}
				onClick={(e) => {
					e.stopPropagation();
					setExpanded((v) => !v);
				}}
				aria-expanded={expanded}
				aria-label={`${people.length} participant${people.length === 1 ? "" : "s"} — ${expanded ? "hide" : "show"} names`}
			>
				{shown.map((p) => (
					<span
						key={p.employee_id || p.name}
						className="cb-avatar-stack__item"
						style={{ "--cb-accent": colorForName(p.name) }}
						title={p.name}
					>
						{getInitials(p.name)}
					</span>
				))}
				{overflow > 0 && <span className="cb-avatar-stack__item cb-avatar-stack__item--more">+{overflow}</span>}
				<ChevronDown size={13} strokeWidth={2} className="cb-avatar-stack__chevron" aria-hidden="true" />
			</button>
			{expanded && (
				<ul className="cb-avatar-stack__list">
					{people.map((p) => (
						<li key={p.employee_id || p.name}>
							<span className="cb-avatar cb-avatar--sm" style={{ "--cb-accent": colorForName(p.name) }} aria-hidden="true">
								{getInitials(p.name)}
							</span>
							<span>
								<strong>{p.name}</strong>
								{p.department && <small>{p.department}</small>}
							</span>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}
