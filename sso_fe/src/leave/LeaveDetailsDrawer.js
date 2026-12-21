import React, { useEffect, useState } from "react";
import { Sidebar } from "primereact/sidebar";
import { Check, X, Undo2, Ban, Paperclip, FileText, Pencil, AlertTriangle } from "lucide-react";
import { leaveApi } from "./api";
import StatusBadge from "./StatusBadge";
import EmployeeChip from "./EmployeeChip";
import LeaveTypeBadge from "./LeaveTypeBadge";
import CasualLeaveBalance from "./CasualLeaveBalance";
import PriorityBadge from "./PriorityBadge";
import ApprovalTimeline from "./ApprovalTimeline";
import { formatDateHuman, formatDateCompact, dayTypeLabel, getLeavePriority } from "./utils";

export default function LeaveDetailsDrawer({ applicationId, colorFor, onHide, onChanged, toastRef, currentUserId, onEdit }) {
	const [loading, setLoading] = useState(true);
	const [application, setApplication] = useState(null);
	const [allApps, setAllApps] = useState([]);
	const [remarks, setRemarks] = useState("");
	const [pendingAction, setPendingAction] = useState(null); // "APPROVE" | "REJECT" | "RETURN" | null
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		if (!applicationId) return;
		setLoading(true);
		setPendingAction(null);
		setRemarks("");
		Promise.all([
			leaveApi.getApplication(applicationId),
			leaveApi.listApplications({ scope: "department" }).catch(() => [])
		])
			.then(([app, list]) => {
				setApplication(app);
				setAllApps(Array.isArray(list) ? list : []);
			})
			.catch((err) => toastRef?.current?.show({ severity: "error", summary: "Could not load details", detail: err.message }))
			.finally(() => setLoading(false));
	}, [applicationId]);

	const refresh = () => leaveApi.getApplication(applicationId).then(setApplication);

	const runAction = async (action) => {
		setBusy(true);
		try {
			const fn = { APPROVE: leaveApi.approveApplication, REJECT: leaveApi.rejectApplication, RETURN: leaveApi.returnApplication }[action];
			await fn(applicationId, { remarks });
			toastRef?.current?.show({
				severity: "success",
				summary: "Action completed",
				detail: `Application ${action.toLowerCase()}${action === "APPROVE" ? "d" : "ed"} successfully.`
			});
			setPendingAction(null);
			setRemarks("");
			await refresh();
			onChanged?.();
		} catch (err) {
			toastRef?.current?.show({ severity: "error", summary: "Action failed", detail: err.message });
		} finally {
			setBusy(false);
		}
	};

	const withdraw = async () => {
		setBusy(true);
		try {
			await leaveApi.withdrawApplication(applicationId, {});
			toastRef?.current?.show({ severity: "success", summary: "Withdrawn", detail: "Application has been withdrawn." });
			await refresh();
			onChanged?.();
		} catch (err) {
			toastRef?.current?.show({ severity: "error", summary: "Could not withdraw", detail: err.message });
		} finally {
			setBusy(false);
		}
	};

	const priorityInfo = application ? getLeavePriority(application, allApps) : { priorityRank: 1, totalCompeting: 1, overlappingApps: [] };

	const isApplicant = currentUserId && application && String(application.employee?.employee_id) === String(currentUserId);
	const canEdit = isApplicant && (application?.status === "PENDING_REPORTING_OFFICER" || application?.status === "RETURNED");

	// Find officer return remarks if status is RETURNED
	const returnStep = application?.status === "RETURNED"
		? application?.timeline?.slice().reverse().find((t) => t.action === "RETURNED")
		: null;

	return (
		<Sidebar visible={!!applicationId} onHide={onHide} position="right" className="lv-drawer">
			{loading || !application ? (
				<div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
					<div className="lv-skeleton" style={{ width: "50%", height: 20 }} />
					<div className="lv-skeleton" style={{ height: 100, borderRadius: 14 }} />
					<div className="lv-skeleton" style={{ height: 180, borderRadius: 14 }} />
				</div>
			) : (
				<div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
					{/* Header Info */}
					<div>
						<div style={{ fontSize: "0.78rem", color: "var(--lv-text-faint)", fontWeight: 700, letterSpacing: "0.04em" }}>
							REF: {application.application_no}
						</div>
						<h2 style={{ margin: "4px 0 10px", fontSize: "1.25rem", fontWeight: 850 }}>
							<EmployeeChip name={application.employee.name} color={colorFor ? colorFor(application.employee.employee_id) : undefined} />
						</h2>
						<div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
							<PriorityBadge rank={priorityInfo.priorityRank} totalCompeting={priorityInfo.totalCompeting} />
							<StatusBadge status={application.status} />
							<LeaveTypeBadge name={application.leave_type.name} code={application.leave_type.code} />
						</div>
					</div>

					{/* Return for Rectification Warning Callout */}
					{application.status === "RETURNED" && (
						<div className="lv-alert lv-alert--warning" style={{ flexDirection: "column", alignItems: "flex-start", gap: 8 }}>
							<div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 800 }}>
								<AlertTriangle size={18} /> Returned for Rectification
							</div>
							<p style={{ margin: 0, fontSize: "0.85rem", fontStyle: "italic", lineHeight: 1.4 }}>
								"{returnStep?.remarks || "Please modify your leave application as requested by your officer."}"
							</p>
							{canEdit && (
								<button type="button" className="lv-btn lv-btn--warning lv-btn--sm" style={{ marginTop: 4 }} onClick={() => onEdit?.(application)}>
									<Pencil size={14} /> Edit & Rectify Application Now
								</button>
							)}
						</div>
					)}

					{/* Date Priority Card */}
					<div style={{
						padding: "14px 16px", background: "var(--lv-surface-alt)",
						border: "1px solid var(--lv-border)", borderRadius: "var(--lv-radius-sm)",
						display: "flex", flexDirection: "column", gap: 8
					}}>
						<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
							<span style={{ fontSize: "0.74rem", fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--lv-text-faint)" }}>
								Date Priority Details
							</span>
							<PriorityBadge rank={priorityInfo.priorityRank} totalCompeting={priorityInfo.totalCompeting} compact />
						</div>
						<div style={{ fontSize: "0.85rem", fontWeight: 700, color: "var(--lv-text)", lineHeight: 1.4 }}>
							{priorityInfo.totalCompeting > 1
								? `Applied ${priorityInfo.priorityRank === 1 ? "1st (First Applicant - High Priority)" : `${priorityInfo.priorityRank}th`} among ${priorityInfo.totalCompeting} employee(s) requesting overlapping dates.`
								: "Sole applicant for these dates (No overlapping leave requests)."}
						</div>

						{priorityInfo.overlappingApps.length > 1 && (
							<div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 6 }}>
								<div style={{ fontSize: "0.72rem", color: "var(--lv-text-faint)", fontWeight: 700 }}>
									Overlapping Applications (Ranked by Submission Time):
								</div>
								{priorityInfo.overlappingApps.map((o, idx) => (
									<div key={o.id} style={{
										display: "flex", alignItems: "center", justifyContent: "space-between",
										fontSize: "0.78rem", padding: "4px 8px", background: "var(--lv-surface)",
										borderRadius: 6, border: "1px solid var(--lv-border)"
									}}>
										<span style={{ fontWeight: 750, color: "var(--lv-text)" }}>
											#{idx + 1} {o.employee.name} {o.id === application.id ? "(This Application)" : ""}
										</span>
										<span style={{ color: "var(--lv-text-faint)", fontSize: "0.72rem" }}>
											{formatDateCompact(o.submitted_at || o.created_at)}
										</span>
									</div>
								))}
							</div>
						)}
					</div>

					{/* Date & Duration Summary */}
					<div className="lv-readonly-row">
						<div><span className="lv-ro-label">From Date</span><span className="lv-ro-value">{formatDateHuman(application.from_date)}</span></div>
						<div><span className="lv-ro-label">To Date</span><span className="lv-ro-value">{formatDateHuman(application.to_date)}</span></div>
						<div><span className="lv-ro-label">Total Days</span><span className="lv-ro-value">{application.total_days} day(s) ({dayTypeLabel(application.day_type)})</span></div>
						<div><span className="lv-ro-label">Designation</span><span className="lv-ro-value">{application.employee.designation || "—"}</span></div>
					</div>

					<CasualLeaveBalance balances={application.cl_balances} />

					{/* Reason */}
					{application.reason !== null && (
						<div>
							<div className="lv-ro-label" style={{ marginBottom: 6 }}>Reason for Leave</div>
							<div style={{
								fontSize: "0.88rem", color: "var(--lv-text-muted)",
								background: "var(--lv-surface-alt)", padding: "12px 14px",
								borderRadius: "var(--lv-radius-xs)", borderLeft: "3px solid var(--lv-teal)",
								lineHeight: 1.5
							}}>
								{application.reason}
							</div>
							{(application.contact_number || application.contact_address) && (
								<p style={{ margin: "8px 0 0", fontSize: "0.8rem", color: "var(--lv-text-faint)", fontWeight: 600 }}>
									📍 Contact during leave: {application.contact_number || ""} {application.contact_address || ""}
								</p>
							)}
						</div>
					)}

					{/* Documents */}
					{application.attachments && application.attachments.length > 0 && (
						<div>
							<div className="lv-ro-label" style={{ marginBottom: 8 }}>Supporting Documents</div>
							{application.attachments.map((a) => (
								<div key={a.id} style={{
									fontSize: "0.85rem", display: "flex", alignItems: "center", gap: 8,
									padding: "10px 12px", background: "var(--lv-teal-tint)",
									borderRadius: "var(--lv-radius-xs)", border: "1px solid var(--lv-border-bright)"
								}}>
									<Paperclip size={16} style={{ color: "var(--lv-teal)" }} />
									<span style={{ fontWeight: 700, color: "var(--lv-text)" }}>{a.original_name}</span>
								</div>
							))}
						</div>
					)}

					{/* Activity Timeline */}
					<div>
						<div className="lv-panel__head" style={{ marginBottom: 12 }}>
							<h2 style={{ fontSize: "0.95rem" }}><FileText size={16} /> Activity & Approval Timeline</h2>
						</div>
						<ApprovalTimeline steps={application.timeline} />
					</div>

					{/* Applicant Actions (Edit) */}
					{canEdit && (
						<button type="button" className="lv-btn lv-btn--primary lv-btn--full" onClick={() => onEdit?.(application)}>
							<Pencil size={16} /> Edit & Rectify Leave Application
						</button>
					)}

					{/* Officer Action Card */}
					{(application.can_approve || application.can_reject || application.can_return) && (
						<div className="lv-panel" style={{ padding: 16 }}>
							<div className="lv-ro-label" style={{ marginBottom: 10 }}>Officer Action</div>
							{pendingAction && (
								<textarea
									className="lv-textarea"
									value={remarks}
									onChange={(e) => setRemarks(e.target.value)}
									placeholder={pendingAction === "APPROVE" ? "Add optional remarks..." : "State mandatory reason for decision..."}
									rows={3}
									style={{ marginBottom: 12 }}
								/>
							)}
							<div className="lv-queue-card__actions">
								{application.can_approve && (
									<button type="button" className="lv-btn lv-btn--success" disabled={busy}
										onClick={() => (pendingAction === "APPROVE" ? runAction("APPROVE") : setPendingAction("APPROVE"))}>
										<Check size={16} /> Approve
									</button>
								)}
								{application.can_reject && (
									<button type="button" className="lv-btn lv-btn--danger-ghost"
										disabled={busy || (pendingAction === "REJECT" && !remarks)}
										onClick={() => (pendingAction === "REJECT" ? (remarks ? runAction("REJECT") : null) : setPendingAction("REJECT"))}>
										<X size={16} /> Reject
									</button>
								)}
								{application.can_return && (
									<button type="button" className="lv-btn lv-btn--warning"
										disabled={busy || (pendingAction === "RETURN" && !remarks)}
										onClick={() => (pendingAction === "RETURN" ? (remarks ? runAction("RETURN") : null) : setPendingAction("RETURN"))}>
										<Undo2 size={16} /> Return for Rectification
									</button>
								)}
							</div>
						</div>
					)}

					{/* Employee Withdraw Action */}
					{application.can_withdraw && (
						<button type="button" className="lv-btn lv-btn--ghost lv-btn--full" onClick={withdraw} disabled={busy}>
							<Ban size={16} /> Withdraw / Cancel Application
						</button>
					)}
				</div>
			)}
		</Sidebar>
	);
}
