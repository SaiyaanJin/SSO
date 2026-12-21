import React, { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Toast } from "primereact/toast";
import { ArrowLeft, CalendarDays } from "lucide-react";
import LeaveCalendar from "./LeaveCalendar";
import "./Leave.css";

/** The holiday calendar for every signed-in user, without anyone's leave. */
export default function HolidaysPage() {
	const navigate = useNavigate();
	const toastRef = useRef(null);

	useEffect(() => {
		if (!localStorage.getItem("token")) navigate("/");
	}, [navigate]);

	return (
		<div className="lv-page">
			<Toast ref={toastRef} position="top-right" />
			<div className="lv-header sso-banner">
				<div className="lv-header__title-row">
					<div className="lv-header__icon-badge">
						<CalendarDays size={24} strokeWidth={2.2} />
					</div>
					<div>
						<h1>ERLDC Holidays</h1>
						<p>Office holidays, festivals and long weekends</p>
					</div>
				</div>
				<div className="lv-header__actions">
					<button type="button" className="lv-btn lv-btn--ghost lv-btn--sm" onClick={() => navigate("/dashboard")}>
						<ArrowLeft size={15} /> Exit to Portal
					</button>
				</div>
			</div>
			<LeaveCalendar holidaysOnly toastRef={toastRef} />
		</div>
	);
}
