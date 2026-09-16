import React from "react";

export default function LeaveTypeBadge({ name, code }) {
	return <span className="lv-type-tag">{code || name}</span>;
}
