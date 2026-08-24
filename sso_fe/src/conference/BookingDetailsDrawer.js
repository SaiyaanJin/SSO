import React, { useEffect, useState } from "react";
import { Sidebar } from "primereact/sidebar";
import {
	Ban,
	Building2,
	Calendar,
	CalendarClock,
	CircleCheck,
	Clock,
	Loader2,
	Lock,
	Mail,
	Pencil,
	PlusCircle,
	TriangleAlert,
	User,
} from "lucide-react";
import { conferenceApi } from "./api";
import AvatarStack from "./AvatarStack";
import { BookingStatusBadge } from "./StatusBadge";
import { formatDateHuman, formatTimeRange } from "./utils";

/**
 * Slide-in details drawer. Always shows full booking info to any
 * authenticated employee; edit/reschedule/cancel controls only render when
 * the backend-computed `can_manage` flag is true (same-department
 * organizer or admin, AND not yet locked). This is a UX convenience only —
 * the backend independently re-checks department ownership and the 15-minute
 * edit lock on every mutating request, so hiding these buttons is not the
 * security boundary. `booking.locked` distinguishes "wrong department" from
 * "this is now a permanent historical record" so the message is accurate.
 */
export default function BookingDetailsDrawer({ bookingId, open, onClose, onEdit, onChanged }) {
	const [booking, setBooking] = useState(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");
	const [confirmingCancel, setConfirmingCancel] = useState(false);
	const [cancelReason, setCancelReason] = useState("");
	const [cancelNotify, setCancelNotify] = useState(true);
	const [cancelling, setCancelling] = useState(false);

	useEffect(() => {
		if (!open || !bookingId) return undefined;
		let alive = true;
		setLoading(true);
		setError("");
		setConfirmingCancel(false);
		setCancelReason("");
		setCancelNotify(true);
		conferenceApi
			.getBooking(bookingId)
			.then((b) => alive && setBooking(b))
			.catch((err) => alive && setError(err.message))
			.finally(() => alive && setLoading(false));
		return () => {
			alive = false;
		};
	}, [open, bookingId]);

	const handleCancel = async () => {
		setCancelling(true);
		setError("");
		try {
			const updated = await conferenceApi.cancelBooking(booking.id, {
				reason: cancelReason.trim(),
				notify: cancelNotify,
			});
			setBooking(updated);
			setConfirmingCancel(false);
			onChanged && onChanged(updated);
		} catch (err) {
			setError(err.message);
		} finally {
			setCancelling(false);
		}
	};

	return (
		<Sidebar visible={open} onHide={onClose} position="right" className="cb-drawer" blockScroll>
			{loading && <DrawerSkeleton />}

			{!loading && error && !booking && (
				<div className="cb-drawer__error">
					<TriangleAlert size={22} strokeWidth={1.75} aria-hidden="true" />
					<p>{error}</p>
				</div>
			)}

			{!loading && booking && (
				<div className="cb-drawer__content">
					<div className="cb-drawer__head">
						<BookingStatusBadge status={booking.computed_status} />
						<h2>{booking.title}</h2>
						{booking.purpose && <p className="cb-drawer__purpose">{booking.purpose}</p>}
					</div>

					<div className="cb-drawer__info">
						<InfoRow icon={Building2} label="Room" value={booking.room?.name} />
						<InfoRow icon={Calendar} label="Date" value={formatDateHuman(booking.booking_date)} />
						<InfoRow icon={Clock} label="Time" value={formatTimeRange(booking.start_time, booking.end_time)} />
						<InfoRow icon={User} label="Organizer" value={`${booking.organizer.name} (${booking.organizer.employee_id})`} />
						<InfoRow icon={Building2} label="Department" value={booking.organizer.department} />
					</div>

					<div className="cb-drawer__section">
						<h3>Participants {booking.participant_count > 0 && `(${booking.participant_count})`}</h3>
						{booking.participants.length === 0 ? (
							<p className="cb-drawer__empty">No participants added yet.</p>
						) : (
							<AvatarStack people={booking.participants} max={8} size="md" />
						)}
					</div>

					<div className="cb-drawer__section">
						<h3>Notification</h3>
						<p className="cb-drawer__notify-line">
							<Mail size={14} strokeWidth={2} aria-hidden="true" /> {notifyDescription(booking)}
						</p>
					</div>

					<div className="cb-drawer__section cb-drawer__audit">
						<h3>Activity</h3>
						<p>
							<PlusCircle size={13} strokeWidth={2} aria-hidden="true" /> Created by {booking.created_by} · {formatAuditTime(booking.created_at)}
						</p>
						{booking.updated_at && (
							<p>
								<Pencil size={13} strokeWidth={2} aria-hidden="true" /> Last modified by {booking.updated_by} · {formatAuditTime(booking.updated_at)}
							</p>
						)}
						{booking.cancelled_at && (
							<p>
								<Ban size={13} strokeWidth={2} aria-hidden="true" /> Cancelled by {booking.cancelled_by} · {formatAuditTime(booking.cancelled_at)}
								{booking.cancel_reason ? ` — ${booking.cancel_reason}` : ""}
							</p>
						)}
					</div>

					{error && (
						<div className="cb-alert cb-alert--error" role="alert">
							<TriangleAlert size={16} strokeWidth={2} />
							<span>{error}</span>
						</div>
					)}

					{booking.status !== "cancelled" && booking.can_manage && !confirmingCancel && (
						<div className="cb-drawer__actions">
							<button type="button" className="cb-btn cb-btn--primary" onClick={() => onEdit(booking)}>
								<Pencil size={15} strokeWidth={2} /> Edit Booking
							</button>
							<button type="button" className="cb-btn cb-btn--ghost" onClick={() => onEdit(booking)}>
								<CalendarClock size={15} strokeWidth={2} /> Reschedule
							</button>
							<button type="button" className="cb-btn cb-btn--danger-ghost" onClick={() => setConfirmingCancel(true)}>
								<Ban size={15} strokeWidth={2} /> Cancel Booking
							</button>
						</div>
					)}

					{booking.status !== "cancelled" && !booking.can_manage && (
						<p className="cb-drawer__restricted">
							<Lock size={14} strokeWidth={2} aria-hidden="true" />
							{booking.locked
								? "This booking started more than 15 minutes ago and is now a permanent record — it can no longer be edited, rescheduled or cancelled by anyone."
								: `Only ${booking.organizer.department} employees can modify this booking.`}
						</p>
					)}

					{confirmingCancel && (
						<div className="cb-cancel-confirm">
							<p className="cb-cancel-confirm__title">
								<TriangleAlert size={16} strokeWidth={2} aria-hidden="true" /> Cancel this conference room booking?
							</p>
							<div className="cb-cancel-confirm__summary">
								<strong>{booking.title}</strong>
								<span>{booking.room?.name}</span>
								<span>
									{formatTimeRange(booking.start_time, booking.end_time)} · {formatDateHuman(booking.booking_date)}
								</span>
							</div>
							<label className="cb-field">
								<span>Reason (optional)</span>
								<textarea
									rows={2}
									value={cancelReason}
									onChange={(e) => setCancelReason(e.target.value)}
									maxLength={500}
									placeholder="Let attendees know why…"
								/>
							</label>
							<label className="cb-checkbox-row">
								<input type="checkbox" checked={cancelNotify} onChange={(e) => setCancelNotify(e.target.checked)} />
								<span>Notify participants about the cancellation</span>
							</label>
							<div className="cb-cancel-confirm__actions">
								<button type="button" className="cb-btn cb-btn--ghost" onClick={() => setConfirmingCancel(false)} disabled={cancelling}>
									Keep Booking
								</button>
								<button type="button" className="cb-btn cb-btn--danger" onClick={handleCancel} disabled={cancelling}>
									{cancelling ? (
										<>
											<Loader2 size={14} strokeWidth={2} className="cb-spin" /> Cancelling…
										</>
									) : (
										"Cancel Booking"
									)}
								</button>
							</div>
						</div>
					)}

					{booking.status === "cancelled" && (
						<div className="cb-drawer__cancelled-note">
							<CircleCheck size={15} strokeWidth={2} aria-hidden="true" />
							This booking was cancelled and the room slot has been freed.
						</div>
					)}
				</div>
			)}
		</Sidebar>
	);
}

function InfoRow({ icon: Icon, label, value }) {
	return (
		<div className="cb-info-row">
			<Icon size={15} strokeWidth={1.75} aria-hidden="true" />
			<span className="cb-info-row__label">{label}</span>
			<span className="cb-info-row__value">{value}</span>
		</div>
	);
}

function notifyDescription(booking) {
	const parts = [];
	if (booking.send_broadcast) {
		parts.push(booking.notify_all ? "All ERLDC employees (erldcgr@grid-india.in)" : `${booking.organizer.department} department`);
	}
	if (booking.notify_participants) {
		parts.push(`${booking.participant_count} selected participant${booking.participant_count === 1 ? "" : "s"}`);
	}
	return parts.length ? parts.join(" + ") : "No email notification was sent for this booking.";
}

function formatAuditTime(isoStr) {
	if (!isoStr) return "";
	const d = new Date(isoStr);
	if (Number.isNaN(d.getTime())) return isoStr;
	return d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

function DrawerSkeleton() {
	return (
		<div className="cb-drawer__content" aria-hidden="true">
			<div className="cb-skeleton cb-skeleton--line" style={{ width: "40%", height: 20, marginBottom: 12 }} />
			<div className="cb-skeleton cb-skeleton--line" style={{ width: "80%", height: 28, marginBottom: 20 }} />
			{Array.from({ length: 5 }).map((_, i) => (
				<div key={i} className="cb-skeleton cb-skeleton--line" style={{ width: "60%", marginBottom: 10 }} />
			))}
		</div>
	);
}
