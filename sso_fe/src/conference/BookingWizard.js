import React, { useEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "primereact/dialog";
import {
	ArrowLeft,
	ArrowRight,
	Building2,
	Check,
	CircleCheck,
	Clock,
	Info,
	Loader2,
	Mail,
	Megaphone,
	Pencil,
	Plus,
	Send,
	TriangleAlert,
	X,
} from "lucide-react";
import EmployeeDirectory from "./EmployeeDirectory";
import { conferenceApi } from "./api";
import { classNames, defaultBookingWindow, formatDateHuman, formatTimeRange, todayISO } from "./utils";

const STEPS = ["Meeting Details", "Participants", "Notifications", "Review & Confirm"];

const BACKEND_FIELD_TO_FORM = {
	room_id: "roomId",
	booking_date: "date",
	start_time: "startTime",
	end_time: "endTime",
	title: "title",
	purpose: "purpose",
};

function buildInitialForm(mode, booking, prefill) {
	if (mode === "edit" && booking) {
		return {
			roomId: booking.room?.id ?? "",
			date: booking.booking_date,
			startTime: booking.start_time,
			endTime: booking.end_time,
			title: booking.title,
			purpose: booking.purpose || "",
			participants: booking.participants.map((p) => ({
				employee_id: p.employee_id,
				name: p.name,
				email: p.email,
				department: p.department,
				designation: p.designation,
			})),
			notifyParticipants: booking.notify_participants,
			notifyAll: booking.notify_all,
			sendBroadcast: booking.send_broadcast,
			notifyChanges: true,
		};
	}
	const win = defaultBookingWindow();
	return {
		roomId: prefill?.roomId ?? "",
		date: prefill?.date ?? todayISO(),
		startTime: prefill?.startTime ?? win.start_time,
		endTime: prefill?.endTime ?? win.end_time,
		title: "",
		purpose: "",
		participants: [],
		notifyParticipants: false,
		notifyAll: false,
		sendBroadcast: true,
		notifyChanges: true,
	};
}

/** "IT Department", "7 participants" — reused by the live summary and the success screen. */
function describeNotificationGroups(booking, deptCount) {
	const groups = [];
	if (booking.send_broadcast) {
		groups.push(booking.notify_all ? "All ERLDC employees" : `${booking.organizer.department}${deptCount != null ? ` (${deptCount})` : ""}`);
	}
	if (booking.notify_participants && booking.participant_count > 0) {
		groups.push(`${booking.participant_count} participant${booking.participant_count === 1 ? "" : "s"}`);
	}
	return groups;
}

/**
 * Four-step create/edit wizard: Meeting Details -> Participants ->
 * Notifications -> Review & Confirm. Live availability/conflict checking
 * runs against /conference/availability as the room/date/time change, but
 * the backend performs the authoritative, transaction-safe conflict check
 * again on submit — this client-side check is purely a fast UX preview.
 */
export default function BookingWizard({ open, onClose, mode, rooms, user, prefill, booking, onSaved, onViewBooking }) {
	const [step, setStep] = useState(0);
	const [form, setForm] = useState(() => buildInitialForm(mode, booking, prefill));
	const [fieldErrors, setFieldErrors] = useState({});
	const [submitError, setSubmitError] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const [result, setResult] = useState(null);
	const [dayBookings, setDayBookings] = useState([]);
	const [conflict, setConflict] = useState(null);
	const [checkingAvailability, setCheckingAvailability] = useState(false);
	const [showPurpose, setShowPurpose] = useState(false);
	const [deptCount, setDeptCount] = useState(null);
	const debounceRef = useRef(null);

	const usedSmartDefault = mode === "create" && !prefill?.startTime;

	// The organizer of record for notification/review purposes. Almost always
	// the current user — except when an IT admin edits another department's
	// booking, where the department that gets notified (and the "booked by"
	// credit) must stay the original organizer's, never the editor's, or the
	// summary shown here would silently disagree with what the backend
	// actually does (organizer fields are immutable once a booking exists).
	const notifyOwner = mode === "edit" && booking ? { name: booking.organizer.name, department: booking.organizer.department } : user;

	useEffect(() => {
		if (open) {
			const initial = buildInitialForm(mode, booking, prefill);
			setForm(initial);
			setStep(0);
			setFieldErrors({});
			setSubmitError("");
			setResult(null);
			setConflict(null);
			setShowPurpose(Boolean(initial.purpose));
			setDeptCount(null);
			const dept = mode === "edit" && booking ? booking.organizer.department : user.department;
			conferenceApi
				.searchEmployees({ department: dept, limit: 500 })
				.then((list) => setDeptCount(list.length))
				.catch(() => setDeptCount(null));
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open, mode, booking?.id]);

	const setField = (key, val) => setForm((f) => ({ ...f, [key]: val }));

	useEffect(() => {
		if (!open || !form.roomId || !form.date) {
			setDayBookings([]);
			setConflict(null);
			return undefined;
		}
		setConflict(null); // clear any stale conflict from the previous room/date/time immediately
		if (debounceRef.current) clearTimeout(debounceRef.current);
		debounceRef.current = setTimeout(() => {
			const params = { room_id: form.roomId, date: form.date };
			if (form.startTime && form.endTime && form.startTime < form.endTime) {
				params.start_time = form.startTime;
				params.end_time = form.endTime;
			}
			if (mode === "edit" && booking) params.exclude_id = booking.id;
			setCheckingAvailability(true);
			conferenceApi
				.getAvailability(params)
				.then((res) => {
					setDayBookings(res.bookings || []);
					setConflict(res.conflicts && res.conflicts.length ? { conflicts: res.conflicts, suggestions: res.suggestions || [] } : null);
				})
				.catch(() => {})
				.finally(() => setCheckingAvailability(false));
		}, 350);
		return () => debounceRef.current && clearTimeout(debounceRef.current);
	}, [open, form.roomId, form.date, form.startTime, form.endTime, mode, booking]);

	const selectedRoom = useMemo(() => rooms.find((r) => String(r.id) === String(form.roomId)), [rooms, form.roomId]);

	const notificationSummary = useMemo(
		() => ({
			department: form.sendBroadcast && !form.notifyAll ? deptCount : null,
			participants: form.notifyParticipants ? form.participants.length : null,
			eldcWide: form.sendBroadcast && form.notifyAll,
		}),
		[form.sendBroadcast, form.notifyAll, form.notifyParticipants, form.participants.length, deptCount]
	);

	const validateStep0 = () => {
		const errors = {};
		if (!form.roomId) errors.roomId = "Select a conference room.";
		if (!form.date) errors.date = "Select a date.";
		if (!form.startTime) errors.startTime = "Select a start time.";
		if (!form.endTime) errors.endTime = "Select an end time.";
		if (form.startTime && form.endTime && form.startTime >= form.endTime) {
			errors.endTime = "End time must be after the start time.";
		}
		if (!form.title.trim()) errors.title = "Give the meeting a title.";
		setFieldErrors(errors);
		if (Object.keys(errors).length) return false;
		if (conflict) return false;
		return true;
	};

	const goNext = () => {
		if (step === 0 && !validateStep0()) return;
		setSubmitError("");
		setStep((s) => Math.min(s + 1, STEPS.length - 1));
	};
	const goBack = () => setStep((s) => Math.max(s - 1, 0));

	const applySuggestion = (slot) => setForm((f) => ({ ...f, startTime: slot.start_time, endTime: slot.end_time }));

	const handleSubmit = async () => {
		setSubmitting(true);
		setSubmitError("");
		const payload = {
			room_id: Number(form.roomId),
			booking_date: form.date,
			start_time: form.startTime,
			end_time: form.endTime,
			title: form.title.trim(),
			purpose: form.purpose.trim(),
			participants: form.participants.map((p) => p.employee_id),
			notify_participants: form.notifyParticipants,
			notify_all: form.notifyAll,
			send_broadcast: form.sendBroadcast,
		};
		if (mode === "edit") payload.notify_changes = form.notifyChanges;

		try {
			const saved =
				mode === "edit" ? await conferenceApi.updateBooking(booking.id, payload) : await conferenceApi.createBooking(payload);
			setResult(saved);
			onSaved && onSaved(saved);
		} catch (err) {
			if (err.status === 409) {
				setConflict({ conflicts: err.conflicts || [], suggestions: err.suggestions || [] });
				setStep(0);
				setSubmitError(err.message);
			} else if (err.fields) {
				const mapped = {};
				Object.entries(err.fields).forEach(([key, msg]) => {
					mapped[BACKEND_FIELD_TO_FORM[key] || key] = msg;
				});
				setFieldErrors(mapped);
				setStep(0);
				setSubmitError(err.message);
			} else {
				setSubmitError(err.message);
			}
		} finally {
			setSubmitting(false);
		}
	};

	if (!open) return null;

	return (
		<Dialog
			visible={open}
			onHide={submitting ? () => {} : onClose}
			modal
			dismissableMask={false}
			closable={false}
			showHeader={false}
			className="cb-wizard-dialog"
			style={{ width: "min(960px, 96vw)" }}
		>
			{result ? (
				<SuccessPanel
					booking={result}
					mode={mode}
					deptCount={deptCount}
					onDone={onClose}
					onViewBooking={() => {
						onViewBooking && onViewBooking(result);
						onClose();
					}}
				/>
			) : (
				<div className="cb-wizard">
					<div className="cb-wizard__header">
						<div>
							<h2>{mode === "edit" ? "Edit Booking" : "New Conference Room Booking"}</h2>
							<p>{selectedRoom ? selectedRoom.name : "Reserve a room for your meeting"}</p>
						</div>
						<button type="button" className="cb-icon-btn" onClick={onClose} disabled={submitting} aria-label="Close">
							<X size={17} strokeWidth={2} />
						</button>
					</div>

					{mode === "edit" && (
						<div className="cb-editing-banner">
							<Pencil size={13} strokeWidth={2} aria-hidden="true" />
							Editing existing booking
						</div>
					)}

					<ol className="cb-wizard__steps" aria-label="Booking steps">
						{STEPS.map((label, idx) => (
							<li key={label}>
								<button
									type="button"
									className={classNames(
										"cb-wizard__step",
										idx === step && "cb-wizard__step--active",
										idx < step && "cb-wizard__step--done"
									)}
									onClick={() => idx <= step && setStep(idx)}
									disabled={idx > step}
								>
									<span className="cb-wizard__step-num">{idx < step ? <Check size={11} strokeWidth={3} /> : idx + 1}</span>
									<span>{label}</span>
								</button>
							</li>
						))}
					</ol>

					<div className="cb-wizard__body">
						{submitError && (
							<div className="cb-alert cb-alert--error" role="alert">
								<TriangleAlert size={16} strokeWidth={2} />
								<span>{submitError}</span>
							</div>
						)}

						{step === 0 && (
							<StepMeetingDetails
								form={form}
								setField={setField}
								errors={fieldErrors}
								rooms={rooms}
								conflict={conflict}
								onApplySuggestion={applySuggestion}
								dayBookings={dayBookings}
								checkingAvailability={checkingAvailability}
								editingId={mode === "edit" ? booking.id : null}
								showPurpose={showPurpose}
								onShowPurpose={() => setShowPurpose(true)}
								usedSmartDefault={usedSmartDefault}
							/>
						)}
						{step === 1 && (
							<EmployeeDirectory value={form.participants} onChange={(p) => setField("participants", p)} excludeEmployeeId={user.employeeId} />
						)}
						{step === 2 && (
							<StepNotifications form={form} setField={setField} owner={notifyOwner} mode={mode} deptCount={deptCount} summary={notificationSummary} />
						)}
						{step === 3 && <StepReview form={form} owner={notifyOwner} selectedRoom={selectedRoom} mode={mode} summary={notificationSummary} />}
					</div>

					<div className="cb-wizard__footer">
						<button type="button" className="cb-btn cb-btn--ghost" onClick={goBack} disabled={step === 0 || submitting}>
							<ArrowLeft size={15} strokeWidth={2} /> Back
						</button>
						{step < STEPS.length - 1 ? (
							<button type="button" className="cb-btn cb-btn--primary" onClick={goNext} disabled={step === 0 && checkingAvailability}>
								Next <ArrowRight size={15} strokeWidth={2} />
							</button>
						) : (
							<button type="button" className="cb-btn cb-btn--primary" onClick={handleSubmit} disabled={submitting}>
								{submitting ? (
									<>
										<Loader2 size={15} strokeWidth={2} className="cb-spin" /> {mode === "edit" ? "Saving…" : "Booking…"}
									</>
								) : (
									<>
										{mode === "edit" ? "Save Changes" : "Confirm Booking"} <Check size={15} strokeWidth={2} />
									</>
								)}
							</button>
						)}
					</div>
				</div>
			)}
		</Dialog>
	);
}

function StepMeetingDetails({
	form,
	setField,
	errors,
	rooms,
	conflict,
	onApplySuggestion,
	dayBookings,
	checkingAvailability,
	editingId,
	showPurpose,
	onShowPurpose,
	usedSmartDefault,
}) {
	const relevantDayBookings = dayBookings.filter((b) => b.id !== editingId);
	return (
		<div className="cb-step">
			<div className="cb-field-grid">
				<div className="cb-field cb-field--full">
					<label>Conference Room</label>
					<div className="cb-room-picker">
						{rooms.map((r) => (
							<button
								key={r.id}
								type="button"
								className={classNames("cb-room-picker__option", String(form.roomId) === String(r.id) && "cb-room-picker__option--selected")}
								onClick={() => setField("roomId", r.id)}
							>
								<Building2 size={18} strokeWidth={1.75} aria-hidden="true" />
								<span>
									<strong>{r.name}</strong>
									<small>{r.location} · Seats {r.capacity}</small>
								</span>
							</button>
						))}
					</div>
					{errors.roomId && <p className="cb-field-error">{errors.roomId}</p>}
				</div>

				<div className="cb-field">
					<label htmlFor="cb-date">Booking Date</label>
					<input id="cb-date" type="date" min={todayISO()} value={form.date} onChange={(e) => setField("date", e.target.value)} />
					{errors.date && <p className="cb-field-error">{errors.date}</p>}
				</div>
				<div className="cb-field" aria-hidden="true" />

				<div className="cb-field">
					<label htmlFor="cb-start">Start Time</label>
					<input id="cb-start" type="time" value={form.startTime} onChange={(e) => setField("startTime", e.target.value)} />
					{errors.startTime && <p className="cb-field-error">{errors.startTime}</p>}
				</div>
				<div className="cb-field">
					<label htmlFor="cb-end">End Time</label>
					<input id="cb-end" type="time" value={form.endTime} onChange={(e) => setField("endTime", e.target.value)} />
					{errors.endTime && <p className="cb-field-error">{errors.endTime}</p>}
				</div>
				{usedSmartDefault && (
					<p className="cb-smart-suggestion cb-field--full">
						<Info size={12} strokeWidth={2} aria-hidden="true" /> Suggested based on the next available half hour — feel free to change it.
					</p>
				)}

				<div className="cb-field cb-field--full">
					<label htmlFor="cb-title">Meeting Title</label>
					<input
						id="cb-title"
						type="text"
						placeholder="e.g. Weekly IT Coordination Meeting"
						value={form.title}
						onChange={(e) => setField("title", e.target.value)}
						maxLength={200}
					/>
					{errors.title && <p className="cb-field-error">{errors.title}</p>}
				</div>

				<div className="cb-field cb-field--full">
					{showPurpose || form.purpose ? (
						<>
							<label htmlFor="cb-purpose">
								Purpose / Agenda <span className="cb-optional">Optional</span>
							</label>
							<textarea
								id="cb-purpose"
								rows={3}
								placeholder="Brief agenda for this meeting…"
								value={form.purpose}
								onChange={(e) => setField("purpose", e.target.value)}
								maxLength={2000}
							/>
							{errors.purpose && <p className="cb-field-error">{errors.purpose}</p>}
						</>
					) : (
						<button type="button" className="cb-add-field-btn" onClick={onShowPurpose}>
							<Plus size={14} strokeWidth={2.25} /> Add agenda / description
						</button>
					)}
				</div>
			</div>

			{form.roomId && form.date && (
				<div className="cb-availability">
					{checkingAvailability && (
						<p className="cb-availability__checking">
							<Loader2 size={14} strokeWidth={2} className="cb-spin" /> Checking availability…
						</p>
					)}

					{!checkingAvailability && conflict && (
						<div className="cb-alert cb-alert--warning" role="alert">
							<TriangleAlert size={17} strokeWidth={2} />
							<div>
								<p>
									<strong>This conference room is already booked during the selected time.</strong>
								</p>
								<ul className="cb-conflict-list">
									{conflict.conflicts.map((c) => (
										<li key={c.id}>
											{formatTimeRange(c.start_time, c.end_time)} — {c.title}
											<span className="cb-conflict-list__by">
												Booked by {c.organizer_name} · {c.organizer_department}
											</span>
										</li>
									))}
								</ul>
								{conflict.suggestions?.length > 0 && (
									<>
										<p className="cb-conflict-list__label">Available alternatives</p>
										<div className="cb-suggestion-row">
											{conflict.suggestions.map((s) => (
												<button key={s.start_time} type="button" className="cb-suggestion-chip" onClick={() => onApplySuggestion(s)}>
													<Clock size={12} strokeWidth={2} /> {formatTimeRange(s.start_time, s.end_time)}
												</button>
											))}
										</div>
									</>
								)}
							</div>
						</div>
					)}

					{!checkingAvailability && relevantDayBookings.length > 0 && (
						<div className="cb-day-bookings">
							<p className="cb-day-bookings__label">Existing bookings for this room on {formatDateHuman(form.date)}</p>
							<ul>
								{relevantDayBookings.map((b) => (
									<li key={b.id}>
										<Clock size={12} strokeWidth={2} /> {formatTimeRange(b.start_time, b.end_time)} <span>{b.title}</span>
									</li>
								))}
							</ul>
						</div>
					)}

					{!checkingAvailability && !conflict && relevantDayBookings.length === 0 && (
						<p className="cb-availability__clear">
							<CircleCheck size={15} strokeWidth={2} /> This room is completely available for the selected date.
						</p>
					)}
				</div>
			)}
		</div>
	);
}

function StepNotifications({ form, setField, owner, deptCount, summary }) {
	return (
		<div className="cb-step">
			<div className="cb-notify-intro">
				<h3>Who should know about this meeting?</h3>
				<p>This only controls email — everyone can already see the booking on the shared calendar.</p>
			</div>

			<div className="cb-notify-card">
				<div className="cb-notify-card__row">
					<div>
						<p className="cb-notify-card__title">
							<Mail size={16} strokeWidth={2} /> Email selected participants
						</p>
						<p className="cb-notify-card__desc">
							{form.participants.length > 0
								? `Send this booking to ${form.participants.length} selected participant${form.participants.length === 1 ? "" : "s"} at their official email.`
								: "Add participants in the previous step to enable this."}
						</p>
					</div>
					<label className="cb-switch">
						<input
							type="checkbox"
							checked={form.notifyParticipants}
							disabled={form.participants.length === 0}
							onChange={(e) => setField("notifyParticipants", e.target.checked)}
						/>
						<span />
					</label>
				</div>
			</div>

			<div className="cb-notify-card">
				<div className="cb-notify-card__row">
					<div>
						<p className="cb-notify-card__title">
							<Send size={16} strokeWidth={2} /> Send a booking notification
						</p>
						<p className="cb-notify-card__desc">Reach your department, or the whole of ERLDC, about this booking.</p>
					</div>
					<label className="cb-switch">
						<input type="checkbox" checked={form.sendBroadcast} onChange={(e) => setField("sendBroadcast", e.target.checked)} />
						<span />
					</label>
				</div>

				{form.sendBroadcast && (
					<div className="cb-broadcast-choice">
						<button
							type="button"
							className={classNames("cb-broadcast-option", !form.notifyAll && "cb-broadcast-option--selected")}
							onClick={() => setField("notifyAll", false)}
						>
							<Building2 size={18} strokeWidth={1.75} />
							<span>
								<strong>Notify my department</strong>
								<small>
									{owner.department}
									{deptCount != null ? ` · ${deptCount} employees` : ""}
								</small>
							</span>
						</button>
						<button
							type="button"
							className={classNames("cb-broadcast-option", "cb-broadcast-option--all", form.notifyAll && "cb-broadcast-option--selected")}
							onClick={() => setField("notifyAll", true)}
						>
							<Megaphone size={18} strokeWidth={1.75} />
							<span>
								<strong>Notify All ERLDC</strong>
								<small>Sends via the ERLDC-wide mailing address</small>
							</span>
						</button>
					</div>
				)}
				{form.sendBroadcast && form.notifyAll && (
					<p className="cb-notify-card__note">
						<Info size={14} strokeWidth={2} /> This booking will be communicated through the common ERLDC mailing address
						(erldcgr@grid-india.in), reaching everyone at ERLDC.
					</p>
				)}
			</div>

			<div className="cb-notify-summary">
				<p className="cb-notify-summary__label">Notifications</p>
				<div className="cb-notify-summary__row">
					<span>Department</span>
					<strong>{summary.department != null ? `${summary.department} employees` : "Not selected"}</strong>
				</div>
				<div className="cb-notify-summary__row">
					<span>Participants</span>
					<strong>{summary.participants != null ? `${summary.participants} employees` : "Not selected"}</strong>
				</div>
				<div className="cb-notify-summary__row">
					<span>ERLDC-wide</span>
					<strong className={summary.eldcWide ? "cb-notify-summary__strong--warn" : undefined}>
						{summary.eldcWide ? "Selected" : "Not selected"}
					</strong>
				</div>
			</div>
		</div>
	);
}

function StepReview({ form, owner, selectedRoom, mode, summary }) {
	return (
		<div className="cb-step">
			<div className="cb-review-card">
				<p className="cb-review-card__room">{selectedRoom?.name}</p>
				<p className="cb-review-card__date">{formatDateHuman(form.date)}</p>
				<p className="cb-review-card__time">{formatTimeRange(form.startTime, form.endTime)}</p>
				<div className="cb-review-card__divider" />
				<p className="cb-review-card__title-label">Meeting</p>
				<p className="cb-review-card__title-value">{form.title || "Untitled meeting"}</p>
				{form.purpose && <p className="cb-review-card__purpose">{form.purpose}</p>}
				<div className="cb-review-grid">
					<div>
						<span>Booked by</span>
						<strong>{owner.name}</strong>
					</div>
					<div>
						<span>Department</span>
						<strong>{owner.department}</strong>
					</div>
					<div>
						<span>Participants</span>
						<strong>{form.participants.length ? `${form.participants.length} employees` : "None added"}</strong>
					</div>
					<div>
						<span>Notification</span>
						<strong>
							{summary.eldcWide
								? "All ERLDC"
								: [summary.department != null ? "Department" : null, summary.participants != null ? "Participants" : null]
										.filter(Boolean)
										.join(" + ") || "None"}
						</strong>
					</div>
				</div>
				{mode === "edit" && <p className="cb-review-card__hint">Room/time will be re-checked for conflicts when you save.</p>}
			</div>
		</div>
	);
}

function SuccessPanel({ booking, mode, deptCount, onDone, onViewBooking }) {
	const groups = describeNotificationGroups(booking, deptCount);
	return (
		<div className="cb-success">
			<svg className="cb-success__check" viewBox="0 0 52 52" width="60" height="60" aria-hidden="true">
				<circle className="cb-success__check-circle" cx="26" cy="26" r="24" fill="none" />
				<path className="cb-success__check-mark" fill="none" d="M14 27l7 7 17-17" />
			</svg>
			<h2>{mode === "edit" ? "Booking updated successfully" : "Booking confirmed"}</h2>
			<p className="cb-success__summary">
				{booking.title} · {formatDateHuman(booking.booking_date)} · {formatTimeRange(booking.start_time, booking.end_time)}
			</p>
			<p className="cb-success__room">
				<Building2 size={14} strokeWidth={2} /> {booking.room?.name}
			</p>
			{groups.length > 0 && booking.notification_status === "queued" && (
				<p className="cb-success__note">
					<Mail size={14} strokeWidth={2} /> Notification sent to: {groups.join(" + ")}
				</p>
			)}
			<div className="cb-success__actions">
				<button type="button" className="cb-btn cb-btn--ghost" onClick={onDone}>
					Done
				</button>
				<button type="button" className="cb-btn cb-btn--primary" onClick={onViewBooking}>
					View Booking
				</button>
			</div>
		</div>
	);
}
