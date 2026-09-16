import React from "react";
import { Send, RefreshCw, Check, CheckCircle2, XCircle, Undo2, Ban, Paperclip, Circle } from "lucide-react";
import { formatDateHuman } from "./utils";

const ACTION_META = {
	SUBMITTED: { title: "Application Submitted", Icon: Send, tone: "pending" },
	RESUBMITTED: { title: "Resubmitted After Correction", Icon: RefreshCw, tone: "pending" },
	REPORTING_OFFICER_APPROVED: { title: "Approved by Reporting Officer", Icon: Check, tone: "approved" },
	APPROVED: { title: "Approved", Icon: CheckCircle2, tone: "approved" },
	REJECTED: { title: "Rejected", Icon: XCircle, tone: "rejected" },
	RETURNED: { title: "Returned for Correction", Icon: Undo2, tone: "pending" },
	WITHDRAWN: { title: "Withdrawn by Employee", Icon: Ban, tone: "rejected" },
	CANCELLED: { title: "Cancelled", Icon: Ban, tone: "rejected" },
	ATTACHMENT_ADDED: { title: "Supporting Document Added", Icon: Paperclip, tone: "pending" },
};

function fmtTime(iso) {
	if (!iso) return "";
	try {
		const d = new Date(iso.replace(" ", "T"));
		return `${formatDateHuman(iso.slice(0, 10))} at ${d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`;
	} catch {
		return iso;
	}
}

export default function ApprovalTimeline({ steps }) {
	if (!steps || steps.length === 0) {
		return <p style={{ color: "var(--lv-text-faint)", fontSize: 13 }}>No activity recorded yet.</p>;
	}
	return (
		<div className="lv-timeline">
			{steps.map((step, idx) => {
				const meta = ACTION_META[step.action] || { title: step.action, Icon: Circle, tone: "neutral" };
				const Icon = meta.Icon;
				return (
					<div className={`lv-timeline-step lv-timeline-step--${meta.tone}`} key={idx}>
						<div className="lv-timeline-step__dot-col">
							<span className="lv-timeline-step__dot"><Icon size={12} strokeWidth={2.5} /></span>
							{idx < steps.length - 1 && <span className="lv-timeline-step__line" />}
						</div>
						<div className="lv-timeline-step__body">
							<div className="lv-timeline-step__title">{meta.title}</div>
							<div className="lv-timeline-step__meta">
								{step.actor_name} {step.actor_role ? `· ${step.actor_role.replace("_", " ")}` : ""} · {fmtTime(step.created_at)}
							</div>
							{step.remarks && <div className="lv-timeline-step__remarks">"{step.remarks}"</div>}
						</div>
					</div>
				);
			})}
		</div>
	);
}
