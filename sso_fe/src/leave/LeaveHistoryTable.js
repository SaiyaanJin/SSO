import React, { useEffect, useMemo, useState } from "react";
import { Search, Download, FileDown, Inbox, ChevronLeft, ChevronRight, RotateCcw, Table, Pencil } from "lucide-react";
import * as XLSX from "xlsx";
import { leaveApi } from "./api";
import StatusBadge from "./StatusBadge";
import EmployeeChip from "./EmployeeChip";
import PriorityBadge from "./PriorityBadge";
import { downloadBlob } from "./calendarFile";
import { formatDateCompact, computeLeavePriorities } from "./utils";

const STATUS_OPTIONS = [
	{ label: "All Statuses", value: "all" },
	{ label: "Pending — Reporting Officer", value: "PENDING_REPORTING_OFFICER" },
	{ label: "Pending — HOD Approval", value: "PENDING_HOD_APPROVAL" },
	{ label: "Approved", value: "APPROVED" },
	{ label: "Rejected by Reporting Officer", value: "REJECTED_BY_REPORTING_OFFICER" },
	{ label: "Rejected by HOD", value: "REJECTED_BY_HOD" },
	{ label: "Returned for Correction", value: "RETURNED" },
	{ label: "Withdrawn", value: "WITHDRAWN" },
	{ label: "Cancelled", value: "CANCELLED" },
];

const PAGE_SIZE = 10;

export default function LeaveHistoryTable({
	scope, title, employees = [], leaveTypes = [], onSelectApplication,
	onEditApplication, showEmployeeColumn, currentUserId
}) {
	const [rows, setRows] = useState([]);
	const [loading, setLoading] = useState(true);
	const [q, setQ] = useState("");
	const [status, setStatus] = useState("all");
	const [leaveTypeId, setLeaveTypeId] = useState("");
	const [page, setPage] = useState(0);
	const [exportError, setExportError] = useState("");

	const colorMap = useMemo(() => Object.fromEntries(employees.map((e) => [e.employee_id, e.color])), [employees]);

	const load = () => {
		setLoading(true);
		leaveApi.listApplications({
			scope,
			status: status === "all" ? undefined : status,
			leave_type_id: leaveTypeId || undefined,
		}).then(setRows).catch(() => setRows([])).finally(() => setLoading(false));
	};

	useEffect(load, [scope, status, leaveTypeId]);
	useEffect(() => setPage(0), [q, status, leaveTypeId, scope]);

	const priorityMap = useMemo(() => computeLeavePriorities(rows), [rows]);

	const filtered = q
		? rows.filter((r) => `${r.employee.name} ${r.application_no} ${r.leave_type.name}`.toLowerCase().includes(q.toLowerCase()))
		: rows;

	const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
	const paged = filtered.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);

	const exportCsv = () => {
		setExportError("");
		leaveApi.exportHistoryCsv()
			.then((blob) => downloadBlob(blob, "leave_history.csv"))
			.catch(() => setExportError("The export failed. Please try again."));
	};

	const exportExcel = () => {
		const data = filtered.map((r) => {
			const prio = priorityMap[r.id];
			return {
				"Application No": r.application_no,
				Employee: r.employee.name,
				"Leave Type": r.leave_type.name,
				From: r.from_date,
				To: r.to_date,
				Days: r.total_days,
				"Date Priority": prio ? `P${prio.priorityRank} (of ${prio.totalCompeting})` : "P1",
				Status: r.status,
				"Submitted On": r.submitted_at,
			};
		});
		const ws = XLSX.utils.json_to_sheet(data);
		const wb = XLSX.utils.book_new();
		XLSX.utils.book_append_sheet(wb, ws, "Leave History");
		XLSX.writeFile(wb, "leave_history.xlsx");
	};

	return (
		<div className="lv-panel">
			<div className="lv-panel__head">
				<h2><Table size={20} /> {title}</h2>
			</div>

			{exportError && <div className="lv-alert lv-alert--error" role="alert" style={{ marginBottom: 14 }}>{exportError}</div>}

			{/* Search & Filter Toolbar */}
			<div className="lv-toolbar">
				<span className="lv-search">
					<Search size={16} />
					<input className="lv-input" value={q} onChange={(e) => setQ(e.target.value)}
						placeholder="Search by name, reference no, type..." style={{ minWidth: 260 }} />
				</span>

				<select className="lv-select" style={{ width: "auto" }} value={status} onChange={(e) => setStatus(e.target.value)}>
					{STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
				</select>

				<select className="lv-select" style={{ width: "auto" }} value={leaveTypeId} onChange={(e) => setLeaveTypeId(e.target.value)}>
					<option value="">All Leave Types</option>
					{leaveTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
				</select>

				<button type="button" className="lv-btn lv-btn--text" onClick={() => { setQ(""); setStatus("all"); setLeaveTypeId(""); }}>
					<RotateCcw size={13} /> Reset
				</button>

				<span style={{ flex: 1 }} />

				<button type="button" className="lv-btn lv-btn--ghost lv-btn--sm" onClick={exportCsv}>
					<Download size={14} /> Export CSV
				</button>
				<button type="button" className="lv-btn lv-btn--ghost lv-btn--sm" onClick={exportExcel}>
					<FileDown size={14} /> Export Excel
				</button>
			</div>

			{/* Data Table */}
			{loading ? (
				<div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
					{[1, 2, 3, 4, 5].map((i) => <div key={i} className="lv-skeleton" style={{ height: 48 }} />)}
				</div>
			) : filtered.length === 0 ? (
				<div className="lv-empty">
					<Inbox size={32} />
					<strong>No matching applications found.</strong>
					<p>Try adjusting your search query or filter selections.</p>
				</div>
			) : (
				<>
					<div className="lv-table-wrap">
						<table className="lv-table">
							<thead>
								<tr>
									<th>Ref No</th>
									{showEmployeeColumn && <th>Employee</th>}
									<th>Leave Category</th>
									<th>From</th>
									<th>To</th>
									<th>Days</th>
									<th>Priority Rank</th>
									<th>Status</th>
									<th>Submitted</th>
									{onEditApplication && <th>Action</th>}
								</tr>
							</thead>
							<tbody>
								{paged.map((r) => {
									const prio = priorityMap[r.id] || { priorityRank: 1, totalCompeting: 1 };
									const isMyRow = currentUserId && String(r.employee?.employee_id) === String(currentUserId);
									const canEditRow = isMyRow && (r.status === "PENDING_REPORTING_OFFICER" || r.status === "RETURNED");

									return (
										<tr key={r.id} className="lv-row--clickable" onClick={() => onSelectApplication?.(r.id)}>
											<td style={{ fontWeight: 800, color: "var(--lv-teal)" }}>{r.application_no}</td>
											{showEmployeeColumn && <td><EmployeeChip name={r.employee.name} color={colorMap[r.employee.employee_id]} size="sm" /></td>}
											<td style={{ fontWeight: 650 }}>{r.leave_type.name}</td>
											<td>{formatDateCompact(r.from_date)}</td>
											<td>{formatDateCompact(r.to_date)}</td>
											<td style={{ fontWeight: 800 }}>{r.total_days}</td>
											<td>
												<PriorityBadge rank={prio.priorityRank} totalCompeting={prio.totalCompeting} size="sm" />
											</td>
											<td><StatusBadge status={r.status} /></td>
											<td style={{ color: "var(--lv-text-faint)", fontSize: "0.8rem" }}>{formatDateCompact(r.submitted_at)}</td>
											{onEditApplication && (
												<td>
													{canEditRow && (
														<button
															type="button"
															className="lv-btn lv-btn--ghost lv-btn--sm"
															style={{ height: 28, padding: "0 10px", fontSize: "0.76rem" }}
															onClick={(e) => {
																e.stopPropagation();
																onEditApplication(r);
															}}
														>
															<Pencil size={12} /> Edit
														</button>
													)}
												</td>
											)}
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>

					{pageCount > 1 && (
						<div className="lv-pagination">
							<span>Page {page + 1} of {pageCount} ({filtered.length} total)</span>
							<button type="button" className="lv-icon-btn" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
								<ChevronLeft size={16} />
							</button>
							<button type="button" className="lv-icon-btn" disabled={page >= pageCount - 1} onClick={() => setPage((p) => p + 1)}>
								<ChevronRight size={16} />
							</button>
						</div>
					)}
				</>
			)}
		</div>
	);
}
