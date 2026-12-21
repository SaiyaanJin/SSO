import React, { useEffect, useRef, useState } from "react";
import { NavLink, Route, Routes, useNavigate, useLocation } from "react-router-dom";
import { Toast } from "primereact/toast";
import {
	CalendarPlus, ArrowLeft, Lock, LayoutDashboard, FileText,
	Calendar, ShieldCheck, History, SlidersHorizontal, Sparkles, RefreshCw, WifiOff
} from "lucide-react";
import { leaveApi } from "./api";
import "./Leave.css";

import CasualLeaveBalance from "./CasualLeaveBalance";
import LeaveDashboard from "./LeaveDashboard";
import LeaveApplicationForm from "./LeaveApplicationForm";
import LeaveHistoryTable from "./LeaveHistoryTable";
import LeaveCalendar from "./LeaveCalendar";
import ApprovalQueue from "./ApprovalQueue";
import LeaveAdminSettings from "./LeaveAdminSettings";
import LeaveDetailsDrawer from "./LeaveDetailsDrawer";
import NotificationBell from "./NotificationBell";

export default function LeavePage() {
	const navigate = useNavigate();
	const location = useLocation();
	const toastRef = useRef(null);
	const [me, setMe] = useState(undefined); // undefined = loading, null = not available
	const [loadError, setLoadError] = useState(null);
	const [employees, setEmployees] = useState([]);
	const [leaveTypes, setLeaveTypes] = useState([]);
	const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0);
	const [selectedApplicationId, setSelectedApplicationId] = useState(null);
	const [editingApplication, setEditingApplication] = useState(null);
	const [refreshKey, setRefreshKey] = useState(0);

	useEffect(() => {
		leaveApi.getMe()
			.then((data) => {
				setMe(data);
				setLoadError(null);
				Promise.all([
					leaveApi.getEmployees(),
					leaveApi.getLeaveTypes(),
					(data.role === "REPORTING_OFFICER" || data.role === "HOD") ? leaveApi.getPendingApprovals() : Promise.resolve([])
				])
					.then(([emps, types, pending]) => {
						setEmployees(emps);
						setLeaveTypes(types);
						setPendingApprovalsCount(Array.isArray(pending) ? pending.length : 0);
					})
					.catch(() => {});
			})
			.catch((err) => { setLoadError(err); setMe((prev) => prev || null); });
	}, [refreshKey]);

	// Deep-link support: email CTA buttons land on /leave?open=<applicationId>,
	// which should pop the details drawer open on top of whatever page loads.
	useEffect(() => {
		const params = new URLSearchParams(location.search);
		const openId = params.get("open");
		if (openId) {
			setSelectedApplicationId(openId);
			params.delete("open");
			const rest = params.toString();
			navigate(`${location.pathname}${rest ? `?${rest}` : ""}`, { replace: true });
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const colorFor = (employeeId) => employees.find((e) => e.employee_id === employeeId)?.color;
	const bumpRefresh = () => setRefreshKey((k) => k + 1);

	const handlePlan = (dates) => {
		setEditingApplication(null);
		navigate("/leave/apply", { state: { dates } });
	};

	const handleStartEdit = (app) => {
		setSelectedApplicationId(null);
		setEditingApplication(app);
		navigate("/leave/apply");
	};

	if (me === undefined) {
		return (
			<div className="lv-page">
				<div className="lv-skeleton" style={{ height: 80, borderRadius: 18 }} />
				<div className="lv-skeleton" style={{ height: 360, borderRadius: 18 }} />
			</div>
		);
	}

	if (me === null && loadError?.status !== 403) {
		return (
			<div className="lv-page">
				<div className="lv-access-denied" role="alert">
					<WifiOff size={30} aria-hidden="true" />
					<h2 style={{ margin: 0, fontSize: "1.3rem", fontWeight: 850 }}>Leave Management could not be loaded</h2>
					<p style={{ color: "var(--lv-text-muted)", margin: 0, fontSize: "0.9rem" }}>{loadError?.message}</p>
					<div style={{ display: "flex", gap: 10, marginTop: 10, flexWrap: "wrap", justifyContent: "center" }}>
						<button type="button" className="lv-btn lv-btn--primary" onClick={() => { setMe(undefined); bumpRefresh(); }}>
							<RefreshCw size={16} /> Try again
						</button>
						<button type="button" className="lv-btn lv-btn--ghost" onClick={() => navigate("/dashboard")}>
							<ArrowLeft size={16} /> Return to Portal Dashboard
						</button>
					</div>
				</div>
			</div>
		);
	}

	if (me === null) {
		return (
			<div className="lv-page">
				<div className="lv-access-denied">
					<div className="lv-header__icon-badge" style={{ background: "var(--lv-grad-danger)" }}>
						<Lock size={24} />
					</div>
					<h2 style={{ margin: 0, fontSize: "1.3rem", fontWeight: 850 }}>Access Restricted</h2>
					<p style={{ color: "var(--lv-text-muted)", margin: 0, fontSize: "0.9rem" }}>
						Leave Management is only accessible to authorized IT Department personnel. If you require access, please contact system administration.
					</p>
					<button type="button" className="lv-btn lv-btn--ghost" onClick={() => navigate("/dashboard")} style={{ marginTop: 10 }}>
						<ArrowLeft size={16} /> Return to Portal Dashboard
					</button>
				</div>
			</div>
		);
	}

	const isOfficer = me.role === "REPORTING_OFFICER" || me.role === "HOD";
	const isHod = me.role === "HOD";

	return (
		<div className="lv-page">
			<Toast ref={toastRef} position="top-right" />

			<div className="lv-header sso-banner">
				<div className="lv-header__title-row">
					<div className="lv-header__icon-badge">
						<CalendarPlus size={24} strokeWidth={2.2} />
					</div>
					<div>
						<h1>Leave Management</h1>
						<p>Information Technology (IT) Department Portal</p>
					</div>
				</div>
				<div className="lv-header__actions">
					<NotificationBell onNavigateApplication={setSelectedApplicationId} />
					<button type="button" className="lv-btn lv-btn--ghost lv-btn--sm" onClick={() => navigate("/dashboard")}>
						<ArrowLeft size={15} /> Exit to Portal
					</button>
				</div>
			</div>

			<nav className="lv-tabs" aria-label="Leave Management navigation">
				<NavLink to="/leave" end className={({ isActive }) => `lv-tab ${isActive ? "active" : ""}`}>
					<LayoutDashboard size={16} />
					<span>Dashboard</span>
				</NavLink>
				<NavLink to="/leave/apply" className={({ isActive }) => `lv-tab ${isActive ? "active" : ""}`}>
					<Sparkles size={16} />
					<span>{editingApplication ? "Edit Application" : "Apply Leave"}</span>
				</NavLink>
				<NavLink to="/leave/applications" className={({ isActive }) => `lv-tab ${isActive ? "active" : ""}`}>
					<FileText size={16} />
					<span>My Applications</span>
				</NavLink>
				<NavLink to="/leave/calendar" className={({ isActive }) => `lv-tab ${isActive ? "active" : ""}`}>
					<Calendar size={16} />
					<span>Calendar</span>
				</NavLink>
				{isOfficer && (
					<NavLink to="/leave/approvals" className={({ isActive }) => `lv-tab ${isActive ? "active" : ""}`}>
						<ShieldCheck size={16} />
						<span>{isHod ? "Pending Final Approval" : "Pending Approvals"}</span>
						{pendingApprovalsCount > 0 && (
							<span className="lv-tab-badge">{pendingApprovalsCount}</span>
						)}
					</NavLink>
				)}
				{isOfficer && (
					<NavLink to="/leave/history" className={({ isActive }) => `lv-tab ${isActive ? "active" : ""}`}>
						<History size={16} />
						<span>{isHod ? "Leave History" : "Team Leave History"}</span>
					</NavLink>
				)}
				{isHod && (
					<NavLink to="/leave/admin" className={({ isActive }) => `lv-tab ${isActive ? "active" : ""}`}>
						<SlidersHorizontal size={16} />
						<span>Admin Settings</span>
					</NavLink>
				)}
			</nav>

			<CasualLeaveBalance balances={me.cl_balances} />

			<Routes>
				<Route index element={
					<LeaveDashboard me={me} colorFor={colorFor} onPlan={handlePlan}
						onApply={() => { setEditingApplication(null); navigate("/leave/apply"); }}
						onSelectApplication={setSelectedApplicationId}
						onGoToApprovals={() => navigate("/leave/approvals")} />
				} />
				<Route path="apply" element={
					<LeaveApplicationForm
						me={me}
						toastRef={toastRef}
						editingApplication={editingApplication}
						initialDates={location.state?.dates}
						onCancelEdit={() => { setEditingApplication(null); navigate("/leave"); }}
						onSubmitted={() => { setEditingApplication(null); bumpRefresh(); navigate("/leave"); }}
					/>
				} />
				<Route path="applications" element={
					<LeaveHistoryTable key={refreshKey} scope="mine" title="My Applications" leaveTypes={leaveTypes}
						onSelectApplication={setSelectedApplicationId}
						onEditApplication={handleStartEdit}
						currentUserId={me.employee_id} />
				} />
				<Route path="calendar" element={
					<LeaveCalendar me={me} employees={employees} leaveTypes={leaveTypes} refreshKey={refreshKey}
						onSelectApplication={setSelectedApplicationId} onPlan={handlePlan} toastRef={toastRef} />
				} />
				{isOfficer && (
					<Route path="approvals" element={
						<ApprovalQueue key={refreshKey} colorFor={colorFor} toastRef={toastRef}
							onSelectApplication={setSelectedApplicationId} onChanged={bumpRefresh} />
					} />
				)}
				{isOfficer && (
					<Route path="history" element={
						<LeaveHistoryTable key={refreshKey} scope={isHod ? "department" : "team"}
							title={isHod ? "Department Leave History" : "Team Leave History"}
							employees={employees} leaveTypes={leaveTypes} showEmployeeColumn
							onSelectApplication={setSelectedApplicationId}
							currentUserId={me.employee_id} />
					} />
				)}
				{isHod && <Route path="admin" element={<LeaveAdminSettings toastRef={toastRef} />} />}
			</Routes>

			<LeaveDetailsDrawer
				applicationId={selectedApplicationId}
				colorFor={colorFor}
				toastRef={toastRef}
				currentUserId={me.employee_id}
				onHide={() => setSelectedApplicationId(null)}
				onEdit={handleStartEdit}
				onChanged={bumpRefresh}
			/>
		</div>
	);
}
