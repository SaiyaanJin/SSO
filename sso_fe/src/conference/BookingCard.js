import React from "react";
import { Building2, Clock, Pencil, Users } from "lucide-react";
import { BookingStatusBadge } from "./StatusBadge";
import { classNames, colorForName, formatTimeRange, getInitials } from "./utils";

/**
 * variant="timeline" -> compact, absolutely positioned inside a day column
 * variant="full"     -> the card used in lists, dashboard panels and the
 *                       week strip
 *
 * The card body is a div (not a <button>) so it can host a real nested
 * <button> for the one quick action that earns its place: jumping straight
 * to Edit. "View" is already what clicking anywhere on the card does, and
 * there's no second action worth a "More" menu, so both were dropped rather
 * than added for symmetry with the spec's example set.
 */
export default function BookingCard({ booking, onClick, onEdit, variant = "full", showRoom = true, style }) {
	const accent = colorForName(booking.organizer.department);
	const status = booking.computed_status;
	const isCancelled = status === "cancelled";
	// Skipped in the timeline variant: cards there can be as short as 30px
	// tall, no room for a second tap target — clicking through to the
	// drawer's Edit button is still one step away.
	const canEdit = variant === "full" && Boolean(onEdit) && booking.can_manage && !isCancelled;

	const cardClass = classNames(
		"cb-booking-card",
		`cb-booking-card--${variant}`,
		isCancelled && "cb-booking-card--cancelled",
		booking.is_own_department && "cb-booking-card--mine"
	);

	const handleKeyDown = (e) => {
		// Ignore keydowns bubbling up from the nested quick-edit button — only
		// the card itself being focused should open the details view.
		if (e.target !== e.currentTarget) return;
		if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			onClick && onClick(booking);
		}
	};

	return (
		<div
			className={cardClass}
			style={{ "--cb-accent": accent, ...style }}
			role="button"
			tabIndex={0}
			onClick={() => onClick && onClick(booking)}
			onKeyDown={handleKeyDown}
			title={`${booking.title} · ${formatTimeRange(booking.start_time, booking.end_time)}`}
		>
			<span className="cb-booking-card__bar" aria-hidden="true" />
			<span className="cb-booking-card__body">
				<span className="cb-booking-card__title-row">
					<span className="cb-booking-card__title">{booking.title}</span>
					{canEdit && (
						<button
							type="button"
							className="cb-booking-card__quick-edit"
							onClick={(e) => {
								e.stopPropagation();
								onEdit(booking);
							}}
							aria-label={`Edit ${booking.title}`}
							title="Edit booking"
						>
							<Pencil size={13} strokeWidth={2} />
						</button>
					)}
				</span>
				<span className="cb-booking-card__meta">
					<Clock size={12} strokeWidth={2} aria-hidden="true" />
					{formatTimeRange(booking.start_time, booking.end_time)}
				</span>

				{variant === "full" && (
					<>
						{showRoom && booking.room && (
							<span className="cb-booking-card__meta">
								<Building2 size={12} strokeWidth={2} aria-hidden="true" />
								{booking.room.name}
							</span>
						)}
						<span className="cb-booking-card__footer">
							<span className="cb-avatar cb-avatar--xs" style={{ "--cb-accent": accent }} aria-hidden="true">
								{getInitials(booking.organizer.name)}
							</span>
							<span className="cb-pill cb-pill--dept">{booking.organizer.department}</span>
							{booking.participant_count > 0 && (
								<span className="cb-pill cb-pill--muted">
									<Users size={11} strokeWidth={2} aria-hidden="true" />
									{booking.participant_count}
								</span>
							)}
							{status !== "confirmed" && <BookingStatusBadge status={status} size="sm" />}
						</span>
					</>
				)}
			</span>
		</div>
	);
}
