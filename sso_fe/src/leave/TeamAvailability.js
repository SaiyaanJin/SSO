import React, { useEffect, useState } from "react";
import { leaveApi } from "./api";
import EmployeeChip from "./EmployeeChip";

export default function TeamAvailability() {
	const [rows, setRows] = useState([]);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		leaveApi.getTeamAvailability().then(setRows).catch(() => setRows([])).finally(() => setLoading(false));
	}, []);

	return (
		<div className="lv-panel">
			<div className="lv-panel__head"><h2>Team Availability</h2></div>
			{loading ? (
				<div className="lv-skeleton" style={{ height: 160 }} />
			) : (
				<div className="lv-table-wrap">
					<table className="lv-table">
						<thead>
							<tr><th>Employee</th><th>Today</th><th>This Week</th></tr>
						</thead>
						<tbody>
							{rows.map((r) => (
								<tr key={r.employee_id}>
									<td><EmployeeChip name={r.name} color={r.color} size="sm" /></td>
									<td><span className={`lv-availability-cell ${r.today === "Available" ? "lv-availability-cell--available" : "lv-availability-cell--onleave"}`}>{r.today}</span></td>
									<td><span className={`lv-availability-cell ${r.this_week === "Available" ? "lv-availability-cell--available" : "lv-availability-cell--onleave"}`}>{r.this_week}</span></td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</div>
	);
}
