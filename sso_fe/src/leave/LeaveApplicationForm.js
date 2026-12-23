import React, { useEffect, useState } from "react";
import { Send, AlertTriangle, Paperclip, X, Calendar, User, Phone, MapPin, UploadCloud, CheckCircle2, Home, Plane, Sparkles, FileText, Pencil, ShieldCheck } from "lucide-react";
import { leaveApi } from "./api";
import DateRangeCalendar from "./DateRangeCalendar";
import LeaveImpact from "./LeaveImpact";
import { useHolidays } from "./useHolidays";

const DAY_TYPE_OPTIONS = [
	{ label: "Full Day", value: "FULL" },
	{ label: "First Half", value: "FIRST_HALF" },
	{ label: "Second Half", value: "SECOND_HALF" },
];

const REASON_PRESETS = [
	"Personal / Urgent Work",
	"Medical / Health Reason",
	"Family Function / Event",
	"Vacation / Outstation Travel",
	"Domestic Emergency",
];

export default function LeaveApplicationForm({ me, toastRef, onSubmitted, editingApplication, onCancelEdit, initialDates }) {
	const [leaveTypes, setLeaveTypes] = useState([]);
	const [leaveTypeId, setLeaveTypeId] = useState("");
	const [locationType, setLocationType] = useState("STATION"); // "STATION" | "OUTSTATION"
	const holidays = useHolidays();
	const [fromDate, setFromDate] = useState(initialDates?.from || "");
	const [toDate, setToDate] = useState(initialDates?.to || "");
	const [dayType, setDayType] = useState("FULL");
	const [reason, setReason] = useState("");
	const [contactNumber, setContactNumber] = useState("");
	const [contactAddress, setContactAddress] = useState("");
	const [file, setFile] = useState(null);
	const [totalDays, setTotalDays] = useState(null);
	const [dateProblem, setDateProblem] = useState("");
	const [errors, setErrors] = useState({});
	const [submitting, setSubmitting] = useState(false);
	const [conflictMsg, setConflictMsg] = useState(null);
	const [agreedToPolicy, setAgreedToPolicy] = useState(false);

	useEffect(() => {
		leaveApi.getLeaveTypes().then(setLeaveTypes).catch(() => {});
	}, []);

	// Pre-fill form values if editing an existing application
	useEffect(() => {
		if (!editingApplication) return;
		setLeaveTypeId(editingApplication.leave_type_id || editingApplication.leave_type?.id || "");
		setFromDate(editingApplication.from_date || "");
		setToDate(editingApplication.to_date || "");
		setDayType(editingApplication.day_type || "FULL");

		const isOutstation = (editingApplication.reason && editingApplication.reason.includes("[OUTSTATION LEAVE]")) ||
			(editingApplication.contact_address && editingApplication.contact_address.includes("[OUTSTATION]"));

		setLocationType(isOutstation ? "OUTSTATION" : "STATION");

		const cleanReason = (editingApplication.reason || "").replace("[OUTSTATION LEAVE]", "").trim();
		const cleanAddress = (editingApplication.contact_address || "").replace("[OUTSTATION]", "").trim();

		setReason(cleanReason);
		setContactNumber(editingApplication.contact_number || "");
		setContactAddress(cleanAddress);
	}, [editingApplication]);

	useEffect(() => {
		if (!fromDate || !toDate || fromDate > toDate) {
			setTotalDays(null);
			setDateProblem("");
			return undefined;
		}
		let active = true; // ignore the answer for dates that have since changed
		leaveApi.calculateDays({ from_date: fromDate, to_date: toDate, day_type: dayType, leave_type_id: Number(leaveTypeId) || null, application_id: editingApplication?.id })
			.then((res) => { if (active) { setTotalDays(res.total_days); setDateProblem(res.problem || ""); } })
			.catch(() => { if (active) { setTotalDays(null); setDateProblem(""); } });
		return () => { active = false; };
	}, [fromDate, toDate, dayType, leaveTypeId, editingApplication?.id]);

	// Bring the first problem into view: the submit button is far below the fields
	useEffect(() => {
		if (!conflictMsg && Object.keys(errors).length === 0) return;
		document.querySelector(".lv-form-panel .lv-alert--conflict, .lv-form-panel .lv-field-error")
			?.scrollIntoView?.({ behavior: "smooth", block: "center" });
	}, [errors, conflictMsg]);

	const selectedType = leaveTypes.find((t) => t.id === Number(leaveTypeId));

	const handleQuickReason = (preset) => {
		if (!reason.trim()) {
			setReason(preset);
		} else if (!reason.includes(preset)) {
			setReason(`${reason} (${preset})`);
		}
	};

	const reset = () => {
		setLeaveTypeId(""); setLocationType("STATION"); setFromDate(""); setToDate(""); setDayType("FULL");
		setReason(""); setContactNumber(""); setContactAddress(""); setFile(null); setTotalDays(null); setErrors({});
		setAgreedToPolicy(false);
	};

	const submit = async () => {
		if (submitting) return;
		if (!agreedToPolicy) {
			setErrors((prev) => ({ ...prev, policy: "You must agree to the Grid India leave policy before submitting." }));
			toastRef?.current?.show({
				severity: "warn",
				summary: "Declaration required",
				detail: "Please confirm you agree with and will comply with the Grid India leave policy.",
			});
			return;
		}
		setErrors({});
		setConflictMsg(null);
		setSubmitting(true);
		try {
			const formattedAddress = locationType === "OUTSTATION"
				? `[OUTSTATION] ${contactAddress}`.trim()
				: contactAddress;

			const payload = {
				leave_type_id: leaveTypeId ? Number(leaveTypeId) : null,
				from_date: fromDate,
				to_date: toDate,
				day_type: dayType,
				reason: locationType === "OUTSTATION" ? `[OUTSTATION LEAVE] ${reason}`.trim() : reason,
				contact_number: contactNumber,
				contact_address: formattedAddress,
			};

			let result;
			if (editingApplication) {
				result = await leaveApi.updateApplication(editingApplication.id, payload);
				if (file) {
					try {
						await leaveApi.uploadAttachment(result.id, file);
					} catch (uploadErr) {
						toastRef?.current?.show({ severity: "warn", summary: "Document not attached", detail: uploadErr.message });
					}
				}
				toastRef?.current?.show({
					severity: "success",
					summary: "Application Updated & Resubmitted",
					detail: `Leave application ${result.application_no || editingApplication.application_no} updated successfully.`,
					life: 6000,
				});
			} else {
				result = await leaveApi.createApplication(payload);
				if (file) {
					try {
						await leaveApi.uploadAttachment(result.id, file);
					} catch (uploadErr) {
						toastRef?.current?.show({ severity: "warn", summary: "Document not attached", detail: uploadErr.message });
					}
				}
				toastRef?.current?.show({
					severity: "success",
					summary: "Leave application submitted",
					detail: `Application reference number ${result.application_no}.`,
					life: 6000,
				});
			}

			reset();
			onSubmitted?.(result);
		} catch (err) {
			if (err.status === 409) {
				setConflictMsg(err.message);
			} else if (err.fields) {
				setErrors(err.fields);
			} else {
				toastRef?.current?.show({ severity: "error", summary: "Could not submit", detail: err.message });
			}
		} finally {
			setSubmitting(false);
		}
	};

	return (
		<div className="lv-panel lv-form-panel lv-apply">
			<div className="lv-panel__head">
				<h2>
					{editingApplication ? <Pencil size={20} /> : <Calendar size={20} />}
					{editingApplication ? `Edit Application (${editingApplication.application_no})` : "Easy Leave Application"}
				</h2>
				{editingApplication && (
					<button type="button" className="lv-btn lv-btn--text" onClick={onCancelEdit}>
						<X size={16} /> Cancel Editing
					</button>
				)}
			</div>

			{/* Edit Mode Warning Banner */}
			{editingApplication && (
				<div className="lv-alert lv-alert--warning" style={{ marginBottom: 14 }}>
					<Pencil size={18} />
					<span>
						<strong>Editing Mode:</strong> {editingApplication.status === "RETURNED"
							? "This application was returned for rectification by your officer. Update the required details below and click Resubmit."
							: "You are editing a pending leave application before officer review."}
					</span>
				</div>
			)}

			{/* Employee Metadata Banner */}
			<div className="lv-readonly-row lv-apply__who">
				<div>
					<span className="lv-ro-label">Applicant Name</span>
					<span className="lv-ro-value" style={{ display: "flex", alignItems: "center", gap: 6 }}>
						<User size={14} style={{ color: "var(--lv-teal)" }} /> {me.name}
					</span>
				</div>
				<div><span className="lv-ro-label">Employee ID</span><span className="lv-ro-value">{me.employee_id}</span></div>
				<div><span className="lv-ro-label">Designation</span><span className="lv-ro-value">{me.designation || "—"}</span></div>
				<div><span className="lv-ro-label">Department</span><span className="lv-ro-value">Information Technology (IT)</span></div>
				<div><span className="lv-ro-label">Reporting Officer</span><span className="lv-ro-value">{me.reporting_officer?.name || "— (Top Level)"}</span></div>
				<div><span className="lv-ro-label">Reviewing Officer</span><span className="lv-ro-value">{me.reviewing_officer?.name || "— (Top Level)"}</span></div>
			</div>

			{conflictMsg && (
				<div className="lv-alert lv-alert--warning lv-alert--conflict" role="alert" style={{ marginBottom: 14 }}>
					<AlertTriangle size={18} /> {conflictMsg}
				</div>
			)}

			<div className="lv-apply__cols">
				<section className="lv-apply__col" aria-labelledby="lv-step-1">
				<h3 className="lv-form-section-title" id="lv-step-1">
					<span className="lv-apply__step">1</span><Sparkles size={16} /> Leave details
				</h3>

				<div className="lv-field">
					<label htmlFor="lv-type">Leave Category / Type</label>
					<select id="lv-type" className="lv-select" value={leaveTypeId} onChange={(e) => setLeaveTypeId(e.target.value)}>
						<option value="">Select Leave Type...</option>
						{leaveTypes.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.code})</option>)}
					</select>
					{errors.leave_type_id && <span className="lv-field-error">{errors.leave_type_id}</span>}
					{selectedType?.code === "CL" && (
						<span className="lv-field-hint">Weekends and public holidays are not counted as Casual Leave.</span>
					)}
					{selectedType?.requires_document ? (
						<span className="lv-field-hint" style={{ color: "var(--lv-amber)" }}>
							ℹ️ This leave category requires a supporting document attachment.
						</span>
					) : null}
				</div>

				<div className="lv-field">
					<label>Station vs. Outstation Leave</label>
					<div className="lv-radio-group">
						<button
							type="button"
							className={`lv-radio-pill ${locationType === "STATION" ? "lv-radio-pill--active" : ""}`}
							onClick={() => setLocationType("STATION")}
						>
							<Home size={15} /> Station Leave
						</button>
						<button
							type="button"
							className={`lv-radio-pill ${locationType === "OUTSTATION" ? "lv-radio-pill--active" : ""}`}
							onClick={() => setLocationType("OUTSTATION")}
						>
							<Plane size={15} /> Outstation Leave
						</button>
					</div>
					<span className="lv-field-hint">
						{locationType === "STATION"
							? "Local leave within headquarters / duty base."
							: "Outstation leave (travelling away from station / duty base)."}
					</span>
				</div>

				<div className="lv-field">
					<label htmlFor="lv-daytype">Leave Duration Type</label>
					<select id="lv-daytype" className="lv-select" value={dayType} onChange={(e) => setDayType(e.target.value)}>
						{DAY_TYPE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
					</select>
					{errors.day_type && <span className="lv-field-error">{errors.day_type}</span>}
				</div>

				<div className="lv-field">
					<label htmlFor="lv-contact" style={{ display: "flex", alignItems: "center", gap: 6 }}>
						<Phone size={14} style={{ color: "var(--lv-teal)" }} />
						Contact Number During Leave {locationType === "OUTSTATION" ? "(Required for Outstation)" : "(Optional)"}
					</label>
					<input id="lv-contact" type="tel" className="lv-input" maxLength={10} placeholder="10-digit mobile number"
						value={contactNumber} onChange={(e) => setContactNumber(e.target.value.replace(/\D/g, "").slice(0, 10))} />
				</div>

				<div className="lv-field">
					<label htmlFor="lv-address" style={{ display: "flex", alignItems: "center", gap: 6 }}>
						<MapPin size={14} style={{ color: "var(--lv-teal)" }} />
						{locationType === "OUTSTATION" ? "Outstation Travel Address / Destination" : "Contact Address / Location (Optional)"}
					</label>
					<input id="lv-address" type="text" className="lv-input" maxLength={500}
						placeholder={locationType === "OUTSTATION" ? "City, hotel, or destination address..." : "City or location..."}
						value={contactAddress} onChange={(e) => setContactAddress(e.target.value)} />
				</div>

				</section>

				<section className="lv-apply__col" aria-labelledby="lv-step-2">
				<h3 className="lv-form-section-title" id="lv-step-2">
					<span className="lv-apply__step">2</span><Calendar size={16} /> Leave dates
				</h3>

				<div className="lv-field">
					<div className="lv-date-step">
						<DateRangeCalendar
							fromDate={fromDate}
							toDate={toDate}
							onChange={({ from, to }) => { setFromDate(from); setToDate(to); }}
						/>
						{fromDate && toDate && (
							<div className="lv-date-step__impact">
								{totalDays !== null && <strong>{totalDays} day(s) of leave</strong>}
								<LeaveImpact from={fromDate} to={toDate} me={me} holidays={holidays} ignoreApplicationId={editingApplication?.id} />
							</div>
						)}
					</div>
					{(errors.from_date || errors.to_date || dateProblem) && (
						<span className="lv-field-error" role="alert">{errors.from_date || dateProblem || errors.to_date}</span>
					)}
				</div>

				</section>

				<section className="lv-apply__col" aria-labelledby="lv-step-3">
				<h3 className="lv-form-section-title" id="lv-step-3">
					<span className="lv-apply__step">3</span><FileText size={16} /> Reason & declaration
				</h3>

				<div className="lv-field">
					<label htmlFor="lv-reason">Reason for Leave</label>
					<textarea id="lv-reason" className="lv-textarea" value={reason} onChange={(e) => setReason(e.target.value)}
						rows={3} maxLength={2000} placeholder="Type reason or select a quick option below..." />
					{errors.reason && <span className="lv-field-error">{errors.reason}</span>}

					{/* Quick Preset Chips for Ease of Use */}
					<div style={{ marginTop: 6 }}>
						<span style={{ fontSize: "0.72rem", color: "var(--lv-text-faint)", fontWeight: 700 }}>Quick Presets:</span>
						<div className="lv-quick-chips">
							{REASON_PRESETS.map((preset) => (
								<button type="button" key={preset} className="lv-quick-chip" onClick={() => handleQuickReason(preset)}>
									+ {preset}
								</button>
							))}
						</div>
					</div>
				</div>

				<div className="lv-field">
					<label><Paperclip size={14} style={{ color: "var(--lv-teal)", verticalAlign: "-2px" }} /> Supporting Document (PDF, JPG, PNG — max 5 MB)</label>
					{!file ? (
						<label className="lv-upload-zone">
							<UploadCloud size={24} style={{ color: "var(--lv-teal)", flexShrink: 0 }} />
							<div>
								<strong style={{ fontSize: "0.9rem", color: "var(--lv-text)" }}>Click to browse file</strong>
								<p style={{ margin: "2px 0 0", fontSize: "0.78rem", color: "var(--lv-text-faint)" }}>Attach medical certificate, flight ticket, or official document</p>
							</div>
							<input type="file" accept=".pdf,.jpg,.jpeg,.png" style={{ display: "none" }}
								onChange={(e) => setFile(e.target.files?.[0] || null)} />
						</label>
					) : (
						<div style={{
							display: "flex", alignItems: "center", justifyContent: "space-between",
							padding: "12px 16px", background: "var(--lv-teal-tint)",
							border: "1px solid var(--lv-border-bright)", borderRadius: "var(--lv-radius-sm)"
						}}>
							<div style={{ display: "flex", alignItems: "center", gap: 10 }}>
								<Paperclip size={18} style={{ color: "var(--lv-teal)" }} />
								<div>
									<div style={{ fontSize: "0.88rem", fontWeight: 750, color: "var(--lv-text)" }}>{file.name}</div>
									<div style={{ fontSize: "0.74rem", color: "var(--lv-text-faint)" }}>{(file.size / 1024).toFixed(1)} KB</div>
								</div>
							</div>
							<button type="button" className="lv-btn lv-btn--text" onClick={() => setFile(null)}>
								<X size={16} /> Remove
							</button>
						</div>
					)}
				</div>

				<div className="lv-field">
					<span className="lv-apply__label"><ShieldCheck size={14} style={{ color: "var(--lv-teal)", verticalAlign: "-2px" }} /> Declaration</span>
					<div className={`lv-policy-agree ${errors.policy ? "lv-policy-agree--error" : ""}`}>
						<input
							type="checkbox"
							id="lv-policy-agree"
							checked={agreedToPolicy}
							onChange={(e) => {
								setAgreedToPolicy(e.target.checked);
								if (errors.policy) setErrors((prev) => { const next = { ...prev }; delete next.policy; return next; });
							}}
						/>
						<label htmlFor="lv-policy-agree">
							I agree with the <strong>Grid India leave policy</strong> and undertake to adhere to, follow, and comply with the Grid India leave policy in respect of this leave application.
						</label>
					</div>
					{errors.policy && <span className="lv-field-error">{errors.policy}</span>}
				</div>
				</section>
			</div>

			<div className="lv-apply__footer">
				{totalDays !== null && !dateProblem ? (
					<div className="lv-day-count">
						<CheckCircle2 size={20} />
						<span>
							<span className="lv-day-count__n">{totalDays}</span> day(s) of leave will be applied for
						</span>
					</div>
				) : <span className="lv-field-hint">Pick the leave type and dates to see how many days will be applied for.</span>}
				<div className="lv-apply__actions">
				<button type="button" className="lv-btn lv-btn--ghost lv-btn--lg" onClick={editingApplication ? onCancelEdit : reset}>
					{editingApplication ? "Cancel Editing" : "Reset Form"}
				</button>
				<button type="button" className="lv-btn lv-btn--primary lv-btn--lg" onClick={submit} disabled={submitting}>
					<Send size={18} /> {submitting ? "Submitting..." : editingApplication ? "Update & Resubmit Application" : "Submit Leave Application"}
				</button>
				</div>
			</div>
		</div>
	);
}
