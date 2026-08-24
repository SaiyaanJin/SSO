import React from "react";
import { ArrowUpRight, Building2, MapPin, Tv, Users, Video } from "lucide-react";
import { RoomAvailabilityBadge } from "./StatusBadge";
import { classNames, formatTimeHuman } from "./utils";

export default function RoomStatusCard({ room, liveStatus, selected, onSelect, onViewSchedule }) {
	const handleKeyDown = (e) => {
		if (e.target !== e.currentTarget) return;
		if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			onSelect();
		}
	};

	return (
		<div
			className={classNames("cb-room-status-card", selected && "cb-room-status-card--selected")}
			role="button"
			tabIndex={0}
			aria-pressed={selected}
			onClick={onSelect}
			onKeyDown={handleKeyDown}
		>
			<span className="cb-room-status-card__icon" aria-hidden="true">
				<Building2 size={22} strokeWidth={2} />
			</span>

			<span className="cb-room-status-card__body">
				<span className="cb-room-status-card__name">{room.name}</span>
				<span className="cb-room-status-card__meta">
					<span>
						<MapPin size={13} strokeWidth={2} aria-hidden="true" /> {room.location}
					</span>
					<span>
						<Users size={13} strokeWidth={2} aria-hidden="true" /> {room.capacity} Seats
					</span>
					{room.has_tv && (
						<span>
							<Tv size={13} strokeWidth={2} aria-hidden="true" /> Display
						</span>
					)}
					{room.has_vc && (
						<span>
							<Video size={13} strokeWidth={2} aria-hidden="true" /> VC Setup
						</span>
					)}
				</span>

				<RoomAvailabilityBadge occupied={liveStatus.occupied} until={liveStatus.until} size="sm" />

				{!liveStatus.occupied && liveStatus.next && (
					<span className="cb-room-status-card__next">
						Next: {formatTimeHuman(liveStatus.next.start_time)} · {liveStatus.next.title}
					</span>
				)}
			</span>

			<button
				type="button"
				className="cb-room-status-card__action"
				onClick={(e) => {
					e.stopPropagation();
					onViewSchedule();
				}}
			>
				Schedule <ArrowUpRight size={14} strokeWidth={2.25} aria-hidden="true" />
			</button>
		</div>
	);
}
