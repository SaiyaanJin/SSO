import React, { useEffect, useMemo, useState } from "react";
import { Dialog } from "primereact/dialog";
import { Eye, Check, X, Undo2, CalendarDays, Clock, Send, CheckCircle2, ShieldCheck } from "lucide-react";
import { leaveApi } from "./api";
import StatusBadge from "./StatusBadge";
import EmployeeChip from "./EmployeeChip";
import LeaveTypeBadge from "./LeaveTypeBadge";
import CasualLeaveBalance from "./CasualLeaveBalance";
import PriorityBadge from "./PriorityBadge";
import { formatDateCompact, computeLeavePriorities } from "./utils";

export default function ApprovalQueue({ colorFor, toastRef, onSelectApplication, onChanged }) {
	const [rows, setRows] = useState([]);
	const [loading, setLoading] = useState(true);
	const [confirm, setConfirm] = useState(null); // { application, action }
	const [remarks, setRemarks] = useState("");
	const [busy, setBusy] = useState(false);

	const load = () => {
		setLoading(true);
		leaveApi.getPendingApprovals().then(setRows).catch(() => setRows([])).finally(() => setLoading(false));
	};

	useEffect(load, []);

	const priorityMap = useMemo(() => computeLeavePriorities(rows), [rows]);

	const openConfirm = (application, action) => {
		setRemarks("");
		setConfirm({ application, action });
	};

	const act = async () => {
		if (!confirm) return;
		if (confirm.action !== "APPROVE" && !remarks.trim()) return;
		setBusy(true);
		try {
			const fn = { APPROVE: leaveApi.approveApplication, REJECT: leaveApi.rejectApplication, RETURN: leaveApi.returnApplication }[confirm.action];
			await fn(confirm.application.id, { remarks });
			toastRef?.current?.show({
				severity: "success",
				summary: "Action completed",
				detail: `Application ${confirm.action.toLowerCase()}${confirm.action === "APPROVE" ? "d" : "ed"} successfully.`
			});
			setConfirm(null);
			load();
			onChanged?.();
		} catch (err) {
			toastRef?.current?.show({ severity: "error", summary: "Action failed", detail: err.message });
		} finally {
			setBusy(false);
		}
	};

	if (loading) {
		return (
			<div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
				{[1, 2, 3].map((i) => <div key={i} className="lv-skeleton" style={{ height: 130, borderRadius: 16 }} />)}
			</div>
		);
	}

	if (rows.length === 0) {
		return (
			<div className="lv-panel">
				<div className="lv-empty">
					<CheckCircle2 size={36} />
					<strong>Your approval queue is clear!</strong>
					<p>There are no leave applications currently waiting for your review.</p>
				</div>
			</div>
		);
	}

	return (
		<div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
			<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
				<div style={{ fontSize: "0.92rem", fontWeight: 800, color: "var(--lv-text-muted)" }}>
					<ShieldCheck size={18} style={{ verticalAlign: -3, color: "var(--lv-teal)", marginRight: 6 }} />
					{rows.length} Pending Approval Request(s)
				</div>
			</div>

			{rows.map((r) => {
				const prio = priorityMap[r.id] || { priorityRank: 1, totalCompeting: 1 };
				return (
					<div key={r.id} className="lv-queue-card" style={{ "--lv-queue-accent": colorFor ? colorFor(r.employee.employee_id) : undefined }}>
						<div className="lv-queue-card__head">
							<EmployeeChip name={r.employee.name} color={colorFor ? colorFor(r.employee.employee_id) : undefined} subtitle={r.employee.designation} />
							<div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
								<PriorityBadge rank={prio.priorityRank} totalCompeting={prio.totalCompeting} />
								<LeaveTypeBadge name={r.leave_type.name} code={r.leave_type.code} />
								<StatusBadge status={r.status} />
							</div>
						</div>

						<div className="lv-queue-card__meta">
							<span><CalendarDays size={14} /> {formatDateCompact(r.from_date)} – {formatDateCompact(r.to_date)}</span>
							<span><Clock size={14} /> {r.total_days} day(s)</span>
							<span><Send size={14} /> Submitted {formatDateCompact(r.submitted_at)}</span>
							<span style={{ color: "var(--lv-text-faint)" }}>Ref: {r.application_no}</span>
						</div>

						<CasualLeaveBalance balances={r.cl_balances} note="Includes this application." />

						{r.reason && <div className="lv-queue-card__reason">"{r.reason}"</div>}

						<div className="lv-queue-card__actions">
							<button type="button" className="lv-btn lv-btn--ghost lv-btn--sm" onClick={() => onSelectApplication?.(r.id)}>
								<Eye size={15} /> View Details
							</button>
							<span style={{ flex: 1 }} />
							<button type="button" className="lv-btn lv-btn--success" onClick={() => openConfirm(r, "APPROVE")}>
								<Check size={16} /> Approve
							</button>
							<button type="button" className="lv-btn lv-btn--danger-ghost" onClick={() => openConfirm(r, "REJECT")}>
								<X size={16} /> Reject
							</button>
							<button type="button" className="lv-btn lv-btn--warning" onClick={() => openConfirm(r, "RETURN")}>
								<Undo2 size={16} /> Return
							</button>
						</div>
					</div>
				);
			})}

			<Dialog
				header={confirm ? `${confirm.action === "APPROVE" ? "Approve" : confirm.action === "REJECT" ? "Reject" : "Return"} Leave Application` : ""}
				visible={!!confirm} onHide={() => setConfirm(null)} className="lv-dialog" style={{ width: "min(460px, 94vw)" }}
			>
				{confirm && (
					<div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
						<p style={{ margin: 0, fontSize: "0.9rem", color: "var(--lv-text-muted)", lineHeight: 1.5 }}>
							<strong style={{ color: "var(--lv-text)" }}>{confirm.application.employee.name}</strong> — {confirm.application.leave_type.name} for {confirm.application.total_days} day(s) ({formatDateCompact(confirm.application.from_date)} to {formatDateCompact(confirm.application.to_date)}).
						</p>

						{priorityMap[confirm.application.id] && (
							<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
								<PriorityBadge
									rank={priorityMap[confirm.application.id].priorityRank}
									totalCompeting={priorityMap[confirm.application.id].totalCompeting}
								/>
							</div>
						)}

						<div className="lv-field">
							<label style={{ fontSize: "0.82rem" }}>
								Remarks / Comments {confirm.action === "APPROVE" ? "(Optional)" : "(Required)"}
							</label>
							<textarea className="lv-textarea" value={remarks} onChange={(e) => setRemarks(e.target.value)} rows={3}
								placeholder={confirm.action === "APPROVE" ? "Add optional note for employee..." : "State reason for decision..."} />
						</div>

						<div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 6 }}>
							<button type="button" className="lv-btn lv-btn--text" onClick={() => setConfirm(null)}>Cancel</button>
							<button
								type="button"
								className={`lv-btn ${confirm.action === "APPROVE" ? "lv-btn--success" : confirm.action === "REJECT" ? "lv-btn--danger" : "lv-btn--warning"}`}
								onClick={act} disabled={busy || (confirm.action !== "APPROVE" && !remarks.trim())}
							>
								{confirm.action === "APPROVE" ? "Confirm Approval" : confirm.action === "REJECT" ? "Confirm Rejection" : "Return for Correction"}
							</button>
						</div>
					</div>
				)}
			</Dialog>
		</div>
	);
}
