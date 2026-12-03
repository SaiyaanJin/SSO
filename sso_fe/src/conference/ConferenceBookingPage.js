import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { jwtDecode as jwt_decode } from "jwt-decode";
import { Toast } from "primereact/toast";
import {
	ArrowLeft,
	Building2,
	CalendarCheck,
	CalendarDays,
	ChevronLeft,
	ChevronRight,
	Filter,
	Plus,
	PlusCircle,
	Search,
	SlidersHorizontal,
	Sparkles,
	X,
} from "lucide-react";
import GILogo from "../staticFiles/GILogo.png";
import { conferenceApi } from "./api";
import BookingCard from "./BookingCard";
import BookingWizard from "./BookingWizard";
import BookingDetailsDrawer from "./BookingDetailsDrawer";
import RoomStatusCard from "./RoomStatusCard";
import "./Conference.css";
import {
	addDaysISO,
	classNames,
	colorForName,
	formatDateHuman,
	formatDateShort,
	formatTimeHuman,
	formatWeekday,
	hhmmFromMinutes,
	minutesFromHHMM,
	roomLiveStatus,
	startOfMonthGridISO,
	startOfWeekISO,
	todayISO,
	toISODate,
	WORK_DAY_END_MIN,
	WORK_DAY_START_MIN,
} from "./utils";

const ROW_HEIGHT = 64;
const SLOT_MINUTES = 30;
const HOUR_COUNT = (WORK_DAY_END_MIN - WORK_DAY_START_MIN) / 60;
const HOURS = Array.from({ length: HOUR_COUNT }, (_, i) => WORK_DAY_START_MIN / 60 + i);
const TOTAL_SLOTS = (HOUR_COUNT * 60) / SLOT_MINUTES;
const SLOT_HEIGHT = (ROW_HEIGHT * SLOT_MINUTES) / 60;

const EMPTY_FILTERS = { department: "", status: "", mine: false, myDepartment: false, q: "" };

export default function ConferenceBookingPage() {
	const navigate = useNavigate();
	const toastRef = useRef(null);
	const calendarRef = useRef(null);

	const [user, setUser] = useState(null);
	const [rooms, setRooms] = useState([]);
	const [loadingRooms, setLoadingRooms] = useState(true);
	const [dashboard, setDashboard] = useState(null);

	const [view, setView] = useState("day");
	const [selectedDate, setSelectedDate] = useState(todayISO());
	const [roomFilter, setRoomFilter] = useState("all");

	const [bookings, setBookings] = useState([]);
	const [loadingBookings, setLoadingBookings] = useState(true);
	const [bookingsError, setBookingsError] = useState("");

	const [filtersOpen, setFiltersOpen] = useState(false);
	const [filters, setFilters] = useState(EMPTY_FILTERS);

	const [wizard, setWizard] = useState({ open: false, mode: "create", prefill: null, booking: null });
	const [drawerBookingId, setDrawerBookingId] = useState(null);

	useEffect(() => {
		const token = localStorage.getItem("token");
		if (!token) {
			navigate("/");
			return;
		}
		try {
			const decoded = jwt_decode(token);
			if (!decoded.Login) {
				navigate("/");
				return;
			}
			setUser({
				employeeId: decoded.User,
				name: decoded.Person_Name || decoded.User,
				department: decoded.Department || "",
				email: decoded.Email || "",
			});
		} catch {
			navigate("/");
		}
	}, [navigate]);

	const handleAuthError = useCallback(
		(err) => {
			if (err?.status === 401) {
				localStorage.removeItem("token");
				navigate("/");
				return true;
			}
			return false;
		},
		[navigate]
	);

	useEffect(() => {
		setLoadingRooms(true);
		conferenceApi
			.getRooms()
			.then(setRooms)
			.catch((err) => {
				if (!handleAuthError(err)) {
					toastRef.current?.show({ severity: "error", summary: "Could not load rooms", detail: err.message, life: 5000 });
				}
			})
			.finally(() => setLoadingRooms(false));
	}, [handleAuthError]);

	const loadDashboard = useCallback(() => {
		conferenceApi
			.getDashboard()
			.then(setDashboard)
			.catch((err) => handleAuthError(err));
	}, [handleAuthError]);

	useEffect(() => {
		loadDashboard();
		const id = setInterval(loadDashboard, 60000);
		return () => clearInterval(id);
	}, [loadDashboard]);

	const rangeParams = useMemo(() => {
		if (view === "day") return { date: selectedDate };
		if (view === "week") {
			const start = startOfWeekISO(selectedDate);
			return { date_from: start, date_to: addDaysISO(start, 6) };
		}
		const gridStart = startOfMonthGridISO(selectedDate);
		return { date_from: gridStart, date_to: addDaysISO(gridStart, 41) };
	}, [view, selectedDate]);

	const loadBookings = useCallback(() => {
		setLoadingBookings(true);
		setBookingsError("");
		const params = {
			...rangeParams,
			status: filters.status || undefined,
			department: filters.department || undefined,
			mine: filters.mine ? "true" : undefined,
			my_department: filters.myDepartment ? "true" : undefined,
			q: filters.q || undefined,
		};
		if (roomFilter !== "all") params.room_id = roomFilter;
		conferenceApi
			.listBookings(params)
			.then(setBookings)
			.catch((err) => {
				if (!handleAuthError(err)) setBookingsError(err.message);
			})
			.finally(() => setLoadingBookings(false));
	}, [rangeParams, filters, roomFilter, handleAuthError]);

	useEffect(() => {
		loadBookings();
	}, [loadBookings]);

	const refreshAll = useCallback(() => {
		loadBookings();
		loadDashboard();
	}, [loadBookings, loadDashboard]);

	const visibleRooms = useMemo(
		() => (roomFilter === "all" ? rooms : rooms.filter((r) => String(r.id) === String(roomFilter))),
		[rooms, roomFilter]
	);

	const activeFilterCount =
		(filters.department ? 1 : 0) + (filters.status ? 1 : 0) + (filters.mine ? 1 : 0) + (filters.myDepartment ? 1 : 0);

	const openCreateWizard = (prefill) => setWizard({ open: true, mode: "create", prefill: prefill || { date: selectedDate }, booking: null });
	const openEditWizard = (booking) => {
		setDrawerBookingId(null);
		setWizard({ open: true, mode: "edit", prefill: null, booking });
	};
	const closeWizard = () => setWizard((w) => ({ ...w, open: false }));

	const onBookingSaved = (saved) => {
		refreshAll();
		toastRef.current?.show({
			severity: "success",
			summary: wizard.mode === "edit" ? "Booking updated successfully" : "Booking confirmed",
			detail: `${saved.title} · ${formatDateHuman(saved.booking_date)}`,
			life: 4500,
		});
	};

	const onBookingChanged = (updated) => {
		refreshAll();
		if (updated.status === "cancelled") {
			toastRef.current?.show({ severity: "info", summary: "Booking cancelled", detail: updated.title, life: 4500 });
		}
	};

	const goPrev = () => {
		if (view === "day") setSelectedDate((d) => addDaysISO(d, -1));
		else if (view === "week") setSelectedDate((d) => addDaysISO(d, -7));
		else
			setSelectedDate((d) => {
				const dt = new Date(`${d}T00:00:00`);
				dt.setMonth(dt.getMonth() - 1);
				return toISODate(dt);
			});
	};
	const goNext = () => {
		if (view === "day") setSelectedDate((d) => addDaysISO(d, 1));
		else if (view === "week") setSelectedDate((d) => addDaysISO(d, 7));
		else
			setSelectedDate((d) => {
				const dt = new Date(`${d}T00:00:00`);
				dt.setMonth(dt.getMonth() + 1);
				return toISODate(dt);
			});
	};
	const goToday = () => setSelectedDate(todayISO());

	const jumpToRoomSchedule = (roomId) => {
		setRoomFilter(roomId);
		setView("day");
		setSelectedDate(todayISO());
		calendarRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
	};

	const rangeLabel = useMemo(() => {
		if (view === "day") return formatDateHuman(selectedDate);
		if (view === "week") {
			const start = startOfWeekISO(selectedDate);
			return `${formatDateShort(start)} – ${formatDateShort(addDaysISO(start, 6))}`;
		}
		return new Date(`${selectedDate}T00:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
	}, [view, selectedDate]);

	const headerMeta = dashboard
		? `${rooms.length} Room${rooms.length === 1 ? "" : "s"} · ${dashboard.todays_meetings} Booking${dashboard.todays_meetings === 1 ? "" : "s"} Today · ${dashboard.currently_occupied} Occupied Now`
		: null;

	const todaysBookingsForRooms = dashboard?.todays_schedule || [];
	const hasActiveFilters = activeFilterCount > 0 || Boolean(filters.q);

	if (!user) return null;

	return (
		<main className="cb-page">
			<Toast ref={toastRef} position="top-right" />

			<button type="button" className="cb-back" onClick={() => navigate("/dashboard")}>
				<ArrowLeft size={15} strokeWidth={2.25} /> Back to Dashboard
			</button>

			<header className="cb-header sso-banner">
				<div className="cb-header__text">
					<div className="cb-header__title-row">
						<img src={GILogo} alt="Grid India" />
						<h1>Conference Rooms Hub</h1>
					</div>
					<p className="cb-header__lede">
						Plan your meetings, check room availability live, and reserve conference spaces effortlessly.
					</p>
					{headerMeta && (
						<p className="cb-header__meta">
							<Sparkles size={14} strokeWidth={2} aria-hidden="true" />
							{headerMeta}
						</p>
					)}
				</div>
				<button type="button" className="cb-btn cb-btn--primary cb-btn--lg" onClick={() => openCreateWizard(null)}>
					<Plus size={18} strokeWidth={2.5} /> Reserve a Room
				</button>
			</header>

			<section className="cb-rooms-now" aria-label="Conference rooms now">
				<div className="cb-rooms-now__head">
					<h2>
						<Building2 size={18} strokeWidth={2} style={{ color: "var(--cb-teal)" }} aria-hidden="true" />
						Live Room Availability
					</h2>
					<button
						type="button"
						className={classNames("cb-rooms-now__all", roomFilter === "all" && "cb-rooms-now__all--active")}
						onClick={() => setRoomFilter("all")}
						aria-pressed={roomFilter === "all"}
					>
						Show All Rooms ({rooms.length})
					</button>
				</div>
				<div className="cb-rooms-now__grid">
					{loadingRooms &&
						Array.from({ length: 2 }).map((_, i) => <div key={i} className="cb-skeleton cb-skeleton--room-card" aria-hidden="true" />)}
					{!loadingRooms &&
						rooms.map((room) => (
							<RoomStatusCard
								key={room.id}
								room={room}
								liveStatus={roomLiveStatus(room.id, todaysBookingsForRooms)}
								selected={String(roomFilter) === String(room.id)}
								onSelect={() => setRoomFilter((v) => (String(v) === String(room.id) ? "all" : room.id))}
								onViewSchedule={() => jumpToRoomSchedule(room.id)}
							/>
						))}
				</div>
			</section>

			<section className="cb-panels">
				<div className="cb-panel">
					<div className="cb-panel__head">
						<h2>
							<CalendarCheck size={15} strokeWidth={2} /> My Department's Upcoming Bookings
						</h2>
					</div>
					<div className="cb-panel__scroll">
						{!dashboard && <ListSkeleton />}
						{dashboard && dashboard.my_department_upcoming.length === 0 && (
							<EmptyState compact icon={CalendarDays} title="Nothing on the horizon" text={`No upcoming bookings for ${user.department} yet.`} />
						)}
						{dashboard &&
							dashboard.my_department_upcoming.map((b) => (
								<BookingCard key={b.id} booking={b} onClick={(bk) => setDrawerBookingId(bk.id)} onEdit={openEditWizard} />
							))}
					</div>
				</div>
				<div className="cb-panel">
					<div className="cb-panel__head">
						<h2>
							<CalendarDays size={15} strokeWidth={2} /> Today's Schedule
						</h2>
					</div>
					<div className="cb-panel__scroll">
						{!dashboard && <ListSkeleton />}
						{dashboard && dashboard.todays_schedule.length === 0 && (
							<EmptyState compact icon={CalendarCheck} title="Your rooms are free today 🎉" text="No meetings are scheduled for today." />
						)}
						{dashboard &&
							dashboard.todays_schedule.map((b) => (
								<BookingCard key={b.id} booking={b} onClick={(bk) => setDrawerBookingId(bk.id)} onEdit={openEditWizard} />
							))}
					</div>
				</div>
			</section>

			<section className="cb-toolbar" ref={calendarRef}>
				<div className="cb-toolbar__row">
					<div className="cb-date-nav">
						<button type="button" className="cb-icon-btn" onClick={goPrev} aria-label="Previous">
							<ChevronLeft size={16} strokeWidth={2} />
						</button>
						<button type="button" className="cb-btn cb-btn--ghost cb-btn--sm" onClick={goToday}>
							Today
						</button>
						<button type="button" className="cb-icon-btn" onClick={goNext} aria-label="Next">
							<ChevronRight size={16} strokeWidth={2} />
						</button>
						<span className="cb-date-nav__label">{rangeLabel}</span>
					</div>

					<div className="cb-view-toggle" role="tablist" aria-label="Calendar view">
						{["day", "week", "month"].map((v) => (
							<button key={v} type="button" className={classNames("cb-view-toggle__opt", view === v && "cb-view-toggle__opt--active")} onClick={() => setView(v)}>
								{v.charAt(0).toUpperCase() + v.slice(1)}
							</button>
						))}
					</div>

					<div className="cb-search-field cb-search-field--toolbar">
						<Search size={15} strokeWidth={2} aria-hidden="true" />
						<input
							type="text"
							placeholder="Search meetings, organizers, departments…"
							value={filters.q}
							onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))}
							aria-label="Search bookings"
						/>
					</div>

					<button type="button" className={classNames("cb-btn cb-btn--ghost", activeFilterCount > 0 && "cb-btn--active")} onClick={() => setFiltersOpen((o) => !o)}>
						<Filter size={15} strokeWidth={2} /> Filters {activeFilterCount > 0 && <span className="cb-filter-badge">{activeFilterCount}</span>}
					</button>
				</div>

				{filtersOpen && (
					<div className="cb-filters-panel">
						<div className="cb-field">
							<label htmlFor="cb-f-dept">Department</label>
							<DepartmentSelect id="cb-f-dept" value={filters.department} onChange={(v) => setFilters((f) => ({ ...f, department: v }))} />
						</div>
						<div className="cb-field">
							<label htmlFor="cb-f-status">Status</label>
							<select id="cb-f-status" className="cb-select" value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}>
								<option value="">Active bookings</option>
								<option value="cancelled">Cancelled only</option>
								<option value="all">All (incl. cancelled)</option>
							</select>
						</div>
						<label className="cb-checkbox-row">
							<input type="checkbox" checked={filters.mine} onChange={(e) => setFilters((f) => ({ ...f, mine: e.target.checked }))} />
							<span>My Bookings</span>
						</label>
						<label className="cb-checkbox-row">
							<input type="checkbox" checked={filters.myDepartment} onChange={(e) => setFilters((f) => ({ ...f, myDepartment: e.target.checked }))} />
							<span>My Department</span>
						</label>
						<button type="button" className="cb-btn cb-btn--ghost cb-btn--sm" onClick={() => setFilters(EMPTY_FILTERS)}>
							<X size={13} strokeWidth={2} /> Clear filters
						</button>
					</div>
				)}
			</section>

			<section className="cb-calendar">
				{loadingBookings && <CalendarSkeleton view={view} roomCount={Math.max(visibleRooms.length, 1)} />}

				{!loadingBookings && bookingsError && (
					<div className="cb-alert cb-alert--error" role="alert">
						<X size={16} strokeWidth={2} />
						<span>{bookingsError}</span>
					</div>
				)}

				{!loadingBookings && !bookingsError && !loadingRooms && visibleRooms.length === 0 && (
					<EmptyState icon={SlidersHorizontal} title="No conference rooms configured yet" text="Ask IT to add a room to get started." />
				)}

				{!loadingBookings && !bookingsError && visibleRooms.length > 0 && bookings.length === 0 && hasActiveFilters && (
					<EmptyState icon={Search} title="No bookings found" text="Try a different search term or clear your filters." />
				)}

				{!loadingBookings && !bookingsError && visibleRooms.length > 0 && bookings.length === 0 && !hasActiveFilters && (
					<div className="cb-calendar-banner">
						<PlusCircle size={18} strokeWidth={1.75} aria-hidden="true" />
						<div>
							<p className="cb-calendar-banner__title">Your rooms are free 🎉</p>
							<p className="cb-calendar-banner__text">No meetings are scheduled for this {view === "day" ? "day" : view === "week" ? "week" : "month"}.</p>
						</div>
						<button type="button" className="cb-btn cb-btn--primary cb-btn--sm" onClick={() => openCreateWizard(null)}>
							<Plus size={13} strokeWidth={2.25} /> Book a Conference Room
						</button>
					</div>
				)}

				{!loadingBookings && !bookingsError && visibleRooms.length > 0 && !(bookings.length === 0 && hasActiveFilters) && view === "day" && (
					<DayTimeline
						rooms={visibleRooms}
						bookings={bookings}
						date={selectedDate}
						onSlotClick={(roomId, startTime) =>
							openCreateWizard({ roomId, date: selectedDate, startTime, endTime: hhmmFromMinutes(minutesFromHHMM(startTime) + 60) })
						}
						onBookingClick={(b) => setDrawerBookingId(b.id)}
						onBookingEdit={openEditWizard}
					/>
				)}
				{!loadingBookings && !bookingsError && visibleRooms.length > 0 && !(bookings.length === 0 && hasActiveFilters) && view === "week" && (
					<WeekStrip
						startDate={startOfWeekISO(selectedDate)}
						bookings={bookings}
						onDayClick={(day) => {
							setSelectedDate(day);
							setView("day");
						}}
						onBookingClick={(b) => setDrawerBookingId(b.id)}
					/>
				)}
				{!loadingBookings && !bookingsError && visibleRooms.length > 0 && !(bookings.length === 0 && hasActiveFilters) && view === "month" && (
					<MonthGrid
						gridStart={startOfMonthGridISO(selectedDate)}
						monthAnchor={selectedDate}
						bookings={bookings}
						onDayClick={(day) => {
							setSelectedDate(day);
							setView("day");
						}}
					/>
				)}
			</section>

			<BookingWizard
				open={wizard.open}
				onClose={closeWizard}
				mode={wizard.mode}
				rooms={rooms}
				user={user}
				prefill={wizard.prefill}
				booking={wizard.booking}
				onSaved={onBookingSaved}
				onViewBooking={(b) => setDrawerBookingId(b.id)}
			/>

			<BookingDetailsDrawer
				bookingId={drawerBookingId}
				open={Boolean(drawerBookingId)}
				onClose={() => setDrawerBookingId(null)}
				onEdit={openEditWizard}
				onChanged={onBookingChanged}
			/>
		</main>
	);
}

function EmptyState({ icon: Icon, title, text, action, compact }) {
	return (
		<div className={classNames("cb-empty-state", compact && "cb-empty-state--compact")}>
			<span className="cb-empty-state__icon" aria-hidden="true">
				<Icon size={compact ? 18 : 26} strokeWidth={1.5} />
			</span>
			<p className="cb-empty-state__title">{title}</p>
			<p className="cb-empty-state__text">{text}</p>
			{action && (
				<button type="button" className="cb-btn cb-btn--primary cb-btn--sm" onClick={action.onClick}>
					<Plus size={14} strokeWidth={2.25} /> {action.label}
				</button>
			)}
		</div>
	);
}

function ListSkeleton() {
	return (
		<div aria-hidden="true">
			{Array.from({ length: 2 }).map((_, i) => (
				<div key={i} className="cb-skeleton cb-skeleton--card" />
			))}
		</div>
	);
}

function CalendarSkeleton({ view, roomCount }) {
	if (view !== "day") {
		return (
			<div className="cb-calendar-skeleton" aria-hidden="true">
				{Array.from({ length: 7 }).map((_, i) => (
					<div key={i} className="cb-skeleton cb-skeleton--daycol" />
				))}
			</div>
		);
	}
	return (
		<div className="cb-timeline-skeleton" aria-hidden="true" style={{ "--cb-room-count": roomCount }}>
			{Array.from({ length: roomCount }).map((_, i) => (
				<div key={i} className="cb-skeleton cb-skeleton--timeline-col" />
			))}
		</div>
	);
}

function DepartmentSelect({ id, value, onChange }) {
	const [departments, setDepartments] = useState([]);
	useEffect(() => {
		conferenceApi.getDepartments().then(setDepartments).catch(() => {});
	}, []);
	return (
		<select id={id} className="cb-select" value={value} onChange={(e) => onChange(e.target.value)}>
			<option value="">All departments</option>
			{departments.map((d) => (
				<option key={d} value={d}>
					{d}
				</option>
			))}
		</select>
	);
}

function DayTimeline({ rooms, bookings, date, onSlotClick, onBookingClick, onBookingEdit }) {
	const isToday = date === todayISO();
	const [now, setNow] = useState(() => new Date());

	useEffect(() => {
		if (!isToday) return undefined;
		const id = setInterval(() => setNow(new Date()), 60000);
		return () => clearInterval(id);
	}, [isToday]);

	const nowMinutes = now.getHours() * 60 + now.getMinutes();
	const showNowLine = isToday && nowMinutes >= WORK_DAY_START_MIN && nowMinutes <= WORK_DAY_END_MIN;
	const nowTop = ((nowMinutes - WORK_DAY_START_MIN) / 60) * ROW_HEIGHT;

	return (
		<div className="cb-timeline">
			<div className="cb-timeline__hours" aria-hidden="true">
				<div className="cb-timeline__corner" />
				<div className="cb-timeline__hours-track">
					{HOURS.map((h) => (
						<div key={h} className="cb-timeline__hour-label" style={{ height: ROW_HEIGHT }}>
							{formatTimeHuman(hhmmFromMinutes(h * 60))}
						</div>
					))}
					{showNowLine && (
						<span className="cb-timeline__now-badge" style={{ top: nowTop }}>
							{formatTimeHuman(hhmmFromMinutes(nowMinutes))}
						</span>
					)}
				</div>
			</div>
			<div className="cb-timeline__rooms" style={{ "--cb-room-count": rooms.length }}>
				{rooms.map((room) => {
					const roomBookings = bookings.filter((b) => b.room?.id === room.id);
					return (
						<div key={room.id} className="cb-timeline__room-col">
							<div className="cb-timeline__room-head">
								<span>{room.name}</span>
								<small>Seats {room.capacity}</small>
							</div>
							<div className="cb-timeline__grid" style={{ height: HOUR_COUNT * ROW_HEIGHT }}>
								{showNowLine && <div className="cb-timeline__now-line" style={{ top: nowTop }} />}

								{roomBookings.length === 0 && <div className="cb-timeline__empty">This room is completely available for the selected date.</div>}

								{Array.from({ length: TOTAL_SLOTS }).map((_, i) => {
									const slotStart = WORK_DAY_START_MIN + i * SLOT_MINUTES;
									const slotEnd = slotStart + SLOT_MINUTES;
									const covered = roomBookings.some((b) => {
										const bs = minutesFromHHMM(b.start_time);
										const be = minutesFromHHMM(b.end_time);
										return bs < slotEnd && be > slotStart;
									});
									if (covered) return null;
									const top = ((slotStart - WORK_DAY_START_MIN) / 60) * ROW_HEIGHT;
									return (
										<button
											key={i}
											type="button"
											className="cb-timeline__slot"
											style={{ top, height: SLOT_HEIGHT }}
											onClick={() => onSlotClick(room.id, hhmmFromMinutes(slotStart))}
											aria-label={`Book ${room.name} at ${formatTimeHuman(hhmmFromMinutes(slotStart))}`}
										>
											<span className="cb-timeline__slot-hint">
												<Plus size={11} strokeWidth={2.5} /> Book this time
											</span>
										</button>
									);
								})}

								{roomBookings.map((b) => {
									const startM = Math.max(minutesFromHHMM(b.start_time), WORK_DAY_START_MIN);
									const endM = Math.min(minutesFromHHMM(b.end_time), WORK_DAY_END_MIN);
									const top = ((startM - WORK_DAY_START_MIN) / 60) * ROW_HEIGHT;
									const height = Math.max(((endM - startM) / 60) * ROW_HEIGHT, 30);
									return (
										<BookingCard
											key={b.id}
											booking={b}
											variant="timeline"
											showRoom={false}
											onClick={onBookingClick}
											onEdit={onBookingEdit}
											style={{ position: "absolute", top, height, left: 4, right: 4, zIndex: 2 }}
										/>
									);
								})}
							</div>
						</div>
					);
				})}
			</div>
		</div>
	);
}

function WeekStrip({ startDate, bookings, onDayClick, onBookingClick }) {
	const days = Array.from({ length: 7 }, (_, i) => addDaysISO(startDate, i));
	return (
		<div className="cb-week">
			{days.map((day) => {
				const dayBookings = bookings.filter((b) => b.booking_date === day).sort((a, b) => a.start_time.localeCompare(b.start_time));
				const isToday = day === todayISO();
				return (
					<div key={day} className={classNames("cb-week__day", isToday && "cb-week__day--today")}>
						<button type="button" className="cb-week__day-head" onClick={() => onDayClick(day)}>
							<span>{formatWeekday(day)}</span>
							<strong>{formatDateShort(day)}</strong>
						</button>
						<div className="cb-week__list">
							{dayBookings.length === 0 && <p className="cb-week__empty">No meetings</p>}
							{dayBookings.slice(0, 5).map((b) => (
								<button
									key={b.id}
									type="button"
									className="cb-week__item"
									style={{ "--cb-accent": colorForName(b.organizer.department) }}
									onClick={() => onBookingClick(b)}
								>
									<span className="cb-week__item-time">{formatTimeHuman(b.start_time)}</span>
									<span className="cb-week__item-title">{b.title}</span>
									<span className="cb-week__item-room">{b.room?.name}</span>
								</button>
							))}
							{dayBookings.length > 5 && (
								<button type="button" className="cb-week__more" onClick={() => onDayClick(day)}>
									+{dayBookings.length - 5} more
								</button>
							)}
						</div>
					</div>
				);
			})}
		</div>
	);
}

function MonthGrid({ gridStart, monthAnchor, bookings, onDayClick }) {
	const days = Array.from({ length: 42 }, (_, i) => addDaysISO(gridStart, i));
	const anchorMonth = new Date(`${monthAnchor}T00:00:00`).getMonth();
	const countsByDay = useMemo(() => {
		const map = {};
		bookings.forEach((b) => {
			map[b.booking_date] = (map[b.booking_date] || 0) + 1;
		});
		return map;
	}, [bookings]);

	return (
		<div className="cb-month">
			<div className="cb-month__weekdays" aria-hidden="true">
				{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
					<span key={d}>{d}</span>
				))}
			</div>
			<div className="cb-month__grid">
				{days.map((day) => {
					const inMonth = new Date(`${day}T00:00:00`).getMonth() === anchorMonth;
					const count = countsByDay[day] || 0;
					const isToday = day === todayISO();
					return (
						<button
							key={day}
							type="button"
							className={classNames("cb-month__day", !inMonth && "cb-month__day--muted", isToday && "cb-month__day--today")}
							onClick={() => onDayClick(day)}
						>
							<span className="cb-month__day-num">{Number(day.slice(-2))}</span>
							{count > 0 && (
								<span className="cb-month__day-count">
									{count} {count === 1 ? "meeting" : "meetings"}
								</span>
							)}
						</button>
					);
				})}
			</div>
		</div>
	);
}
