import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Plus, Inbox, Users, Clock, CheckCircle2, Calendar, ArrowRight, Activity, PieChart, Network } from "lucide-react";
import UpcomingBreaks from "./UpcomingBreaks";
import { leaveApi } from "./api";
import StatusBadge from "./StatusBadge";
import EmployeeChip from "./EmployeeChip";
import PriorityBadge from "./PriorityBadge";
import { formatDateCompact, computeLeavePriorities } from "./utils";

function StatCard({ label, value, hint, icon: Icon, accent, onClick }) {
	const Component = onClick ? "button" : "div";
	return (
		<Component
			type={onClick ? "button" : undefined}
			onClick={onClick}
			className={`lv-stat-card ${onClick ? "lv-stat-card--clickable" : ""}`}
			style={{ "--lv-stat-accent": accent }}
		>
			<div className="lv-stat-card__head">
				<span className="lv-stat-card__label">{label}</span>
				{Icon && (
					<div className="lv-stat-card__icon">
						<Icon size={16} />
					</div>
				)}
			</div>
			<span className="lv-stat-card__value">{value}</span>
			{hint && <span className="lv-stat-card__hint">{hint}</span>}
			{onClick && <ArrowRight size={14} className="lv-stat-card__arrow" />}
		</Component>
	);
}

function BarRow({ name, count, max }) {
	const pct = max ? Math.round((count / max) * 100) : 0;
	return (
		<div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 13 }}>
			<span style={{ width: 130, flexShrink: 0, color: "var(--lv-text-muted)", fontWeight: 650 }}>{name}</span>
			<div style={{ flex: 1, background: "var(--lv-surface-alt)", borderRadius: 999, height: 10, overflow: "hidden", border: "1px solid var(--lv-border)" }}>
				<div style={{
					width: `${pct}%`,
					background: "var(--lv-grad-primary)",
					height: "100%",
					borderRadius: 999,
					transition: "width 600ms var(--lv-ease)"
				}} />
			</div>
			<span style={{ width: 28, textAlign: "right", fontWeight: 800, color: "var(--lv-text)" }}>{count}</span>
		</div>
	);
}

function OrgHierarchyTree({ todayOnLeave = [], availableToday = [], colorFor, metricsRight }) {
	const [simMode, setSimMode] = useState("live");

	const structure = {
		hod: {
			title: "HOD IT-CS & CISO ERLDC",
			name: "Anwaya Bilas Sengupta",
		},
		reporting: {
			title: "Reporting IT-CS & Alt CISO ERLDC",
			name: "Tapobrata Paul",
		},
		cyberSecurity: {
			title: "Cyber Security",
			members: ["Diksha Kumari", "Ritik Pal"],
		},
		it: {
			title: "IT",
			members: ["Sanjay Kumar", "Munesh Kumar Prajapati", "Neha Meena"],
		}
	};

	const getLeaveStatus = (name) => {
		if (simMode === "all_cs_leave") {
			if (structure.cyberSecurity.members.includes(name)) return { onLeave: true, leaveType: "Casual Leave" };
			return { onLeave: false };
		}
		if (simMode === "all_it_leave") {
			if (structure.it.members.includes(name)) return { onLeave: true, leaveType: "Earned Leave" };
			return { onLeave: false };
		}
		if (simMode === "all_present") {
			return { onLeave: false };
		}
		const leaveItem = todayOnLeave.find(
			(item) => item.employee_name && item.employee_name.toLowerCase().includes(name.toLowerCase().split(" ")[0])
		);
		if (leaveItem) {
			return { onLeave: true, leaveType: leaveItem.leave_type_name || "On Leave" };
		}
		return { onLeave: false };
	};

	const csStatuses = structure.cyberSecurity.members.map((name) => ({
		name,
		...getLeaveStatus(name)
	}));

	const itStatuses = structure.it.members.map((name) => ({
		name,
		...getLeaveStatus(name)
	}));

	const hodStatus = getLeaveStatus(structure.hod.name);
	const reportingStatus = getLeaveStatus(structure.reporting.name);

	const isCsAllLeave = csStatuses.every((m) => m.onLeave);
	const isCsPartLeave = csStatuses.some((m) => m.onLeave) && !isCsAllLeave;

	const isItAllLeave = itStatuses.every((m) => m.onLeave);
	const isItPartLeave = itStatuses.some((m) => m.onLeave) && !isItAllLeave;

	return (
		<div className="lv-org-container">
			<div className="lv-org-toolbar">
				<div className="lv-org-toolbar__title">
					<Network size={20} style={{ color: "var(--lv-teal)" }} />
					<span>Department Organizational Structure & Workforce Metrics</span>
				</div>
			</div>

			<div className="lv-org-split-grid">
				{/* Left Column: Visual Tree */}
				<div className="lv-org-tree-col">
					<div className="lv-org-tree">
						{/* Top Node: HOD */}
						<div className={`lv-org-card ${hodStatus.onLeave ? "lv-org-card--warning" : ""}`}>
							<div className="lv-org-card__header">
								<div className="lv-org-card__title">{structure.hod.title}</div>
								<div className="lv-org-card__subtitle">{structure.hod.name}</div>
							</div>
							<div className="lv-org-card__body">
								<div className="lv-org-member-item">
									<div className="lv-org-member-info">
										<EmployeeChip name={structure.hod.name} size="sm" />
									</div>
									<span className={`lv-org-status-badge ${hodStatus.onLeave ? "lv-org-status-badge--absent" : "lv-org-status-badge--present"}`}>
										{hodStatus.onLeave ? `On Leave (${hodStatus.leaveType})` : "Present"}
									</span>
								</div>
							</div>
						</div>

						{/* Connector Line 1 */}
						<div className="lv-org-connector-line">
							<div className="lv-org-connector-node">–</div>
						</div>

						{/* Middle Node: Reporting Officer */}
						<div className={`lv-org-card ${reportingStatus.onLeave ? "lv-org-card--warning" : ""}`}>
							<div className="lv-org-card__header">
								<div className="lv-org-card__title">{structure.reporting.title}</div>
								<div className="lv-org-card__subtitle">{structure.reporting.name}</div>
							</div>
							<div className="lv-org-card__body">
								<div className="lv-org-member-item">
									<div className="lv-org-member-info">
										<EmployeeChip name={structure.reporting.name} size="sm" />
									</div>
									<span className={`lv-org-status-badge ${reportingStatus.onLeave ? "lv-org-status-badge--absent" : "lv-org-status-badge--present"}`}>
										{reportingStatus.onLeave ? `On Leave (${reportingStatus.leaveType})` : "Present"}
									</span>
								</div>
							</div>
						</div>

						{/* Bottom Row with Fork Connectors */}
						<div className="lv-org-bottom-row">
							<div className="lv-org-branch-drop lv-org-branch-drop--left" />
							<div className="lv-org-branch-drop lv-org-branch-drop--right" />

							{/* Bottom Left Node: Cyber Security */}
							<div className={`lv-org-card ${isCsAllLeave ? "lv-org-card--critical" : isCsPartLeave ? "lv-org-card--warning" : ""}`}>
								<div className="lv-org-card__header">
									<div className="lv-org-card__title">
										{isCsAllLeave ? "🚨 CRITICAL ALERT: 100% ON LEAVE!" : structure.cyberSecurity.title}
									</div>
									{isCsAllLeave && (
										<div style={{ fontSize: "0.72rem", fontWeight: 700, marginTop: 2, background: "rgba(0,0,0,0.2)", padding: "2px 6px", borderRadius: 4 }}>
											NO CYBER SECURITY COVERAGE
										</div>
									)}
								</div>
								<div className="lv-org-card__body">
									{csStatuses.map((m) => (
										<div className="lv-org-member-item" key={m.name}>
											<div className="lv-org-member-info">
												<EmployeeChip name={m.name} size="sm" color={colorFor?.(m.name)} />
											</div>
											<span className={`lv-org-status-badge ${m.onLeave ? "lv-org-status-badge--absent" : "lv-org-status-badge--present"}`}>
												{m.onLeave ? `On Leave (${m.leaveType})` : "Present"}
											</span>
										</div>
									))}
								</div>
							</div>

							{/* Bottom Right Node: IT */}
							<div className={`lv-org-card ${isItAllLeave ? "lv-org-card--critical" : isItPartLeave ? "lv-org-card--warning" : ""}`}>
								<div className="lv-org-card__header">
									<div className="lv-org-card__title">
										{isItAllLeave ? "🚨 CRITICAL ALERT: 100% ON LEAVE!" : structure.it.title}
									</div>
								</div>
								<div className="lv-org-card__body">
									{itStatuses.map((m) => (
										<div className="lv-org-member-item" key={m.name}>
											<div className="lv-org-member-info">
												<EmployeeChip name={m.name} size="sm" color={colorFor?.(m.name)} />
											</div>
											<span className={`lv-org-status-badge ${m.onLeave ? "lv-org-status-badge--absent" : "lv-org-status-badge--present"}`}>
												{m.onLeave ? `On Leave (${m.leaveType})` : "Present"}
											</span>
										</div>
									))}
								</div>
							</div>
						</div>
					</div>
				</div>

				{/* Right Column: Clickable Metrics Cards */}
				<div className="lv-org-metrics-col">
					{metricsRight}
				</div>
			</div>
		</div>
	);
}

function MetricRow({ label, value, icon: Icon, accent, onClick }) {
	return (
		<button
			type="button"
			onClick={onClick}
			className="lv-metric-row"
			style={{ "--row-accent": accent }}
		>
			<div className="lv-metric-row__info">
				<span className="lv-metric-row__icon-wrap">
					{Icon && <Icon size={13} />}
				</span>
				<span className="lv-metric-row__label">{label}</span>
			</div>
			<div className="lv-metric-row__value-wrap">
				<span className="lv-metric-row__value">{value}</span>
				<ArrowRight size={13} className="lv-metric-row__arrow" />
			</div>
		</button>
	);
}

export default function LeaveDashboard({ me, colorFor, onApply, onSelectApplication, onGoToApprovals, onPlan }) {
	const navigate = useNavigate();
	const [data, setData] = useState(null);
	const [loading, setLoading] = useState(true);

	const load = () => {
		setLoading(true);
		leaveApi.getDashboard().then(setData).catch(() => setData(null)).finally(() => setLoading(false));
	};

	useEffect(load, []);

	const priorityMap = useMemo(() => {
		if (!data) return {};
		return computeLeavePriorities([...(data.upcoming || []), ...(data.recent || [])]);
	}, [data]);

	if (loading || !data) {
		return (
			<div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
				<div className="lv-skeleton" style={{ height: 80, borderRadius: 18 }} />
				<div className="lv-skeleton" style={{ height: 380, borderRadius: 18 }} />
			</div>
		);
	}

	const isOfficer = me.role === "REPORTING_OFFICER" || me.role === "HOD";
	const isHod = me.role === "HOD";

	// Clickable right side metrics cards for the unified card
	const metricsRight = (
		<div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
			<div style={{ fontSize: "0.74rem", fontWeight: 850, color: "var(--lv-teal)", textTransform: "uppercase", letterSpacing: "0.04em", display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 2 }}>
				<span>Quick Metrics</span>
				<span style={{ fontSize: "0.66rem", fontWeight: 600, color: "var(--lv-text-faint)", textTransform: "none" }}>Click to view</span>
			</div>

			<MetricRow
				label="Available Today"
				value={`${data.manpower.available} / ${data.manpower.total}`}
				icon={Users}
				accent="#0d9488"
				onClick={() => navigate("/leave/calendar")}
			/>

			<MetricRow
				label="Pending Applications"
				value={data.pending_count}
				icon={Clock}
				accent="#f59e0b"
				onClick={() => navigate("/leave/applications")}
			/>

			<MetricRow
				label="Approved Leaves"
				value={data.approved_count}
				icon={CheckCircle2}
				accent="#10b981"
				onClick={() => navigate("/leave/history")}
			/>

			<MetricRow
				label="Next Upcoming"
				value={data.upcoming.length ? formatDateCompact(data.upcoming[0].from_date) : "—"}
				icon={Calendar}
				accent="#6366f1"
				onClick={() => navigate("/leave/calendar")}
			/>

			{isOfficer && data.officer && (
				<MetricRow
					label="Awaiting Approval"
					value={data.officer.pending_my_approval}
					icon={Inbox}
					accent="#ef4444"
					onClick={() => navigate("/leave/approvals")}
				/>
			)}

			{isHod && data.hod && (
				<MetricRow
					label="Leaves This Month"
					value={data.hod.leaves_this_month}
					icon={Calendar}
					accent="#0284c7"
					onClick={() => navigate("/leave/history")}
				/>
			)}
		</div>
	);

	return (
		<div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
			{/* Compact Hero Greeting Header */}
			<div className="lv-panel" style={{
				background: "linear-gradient(135deg, var(--lv-surface-glass) 0%, var(--lv-teal-tint) 100%)",
				display: "flex",
				alignItems: "center",
				justifyContent: "space-between",
				flexWrap: "wrap",
				padding: "14px 20px",
				gap: 12
			}}>
				<div>
					<h2 style={{ margin: "0 0 4px", fontSize: "1.2rem", fontWeight: 850 }}>
						Welcome back, {me.name.split(" ")[0]} 👋
					</h2>
					<p style={{ margin: 0, color: "var(--lv-text-muted)", fontSize: "0.86rem", fontWeight: 500 }}>
						Department workforce availability, attendance hierarchy & quick leave metrics.
					</p>
				</div>
				<button type="button" className="lv-btn lv-btn--primary" onClick={onApply}>
					<Plus size={16} /> Apply Leave
				</button>
			</div>

			<UpcomingBreaks onPlan={onPlan} />

			{/* Unified Card: Visual Org Tree + Clickable Stat Cards Beside It */}
			<OrgHierarchyTree
				todayOnLeave={data.today_on_leave}
				availableToday={data.available_today}
				colorFor={colorFor}
				metricsRight={metricsRight}
			/>

			{/* Compact Feed: Upcoming & Recent Applications */}
			<div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16 }}>
				<div className="lv-panel" style={{ padding: "16px 18px" }}>
					<div className="lv-panel__head" style={{ marginBottom: 12 }}>
						<h2><Calendar size={17} /> Upcoming Approved Leave</h2>
					</div>
					{data.upcoming.length === 0 ? (
						<div className="lv-empty" style={{ padding: "20px 10px" }}>
							<Calendar size={22} />
							<p style={{ fontSize: "0.84rem" }}>No upcoming leave scheduled.</p>
						</div>
					) : (
						<div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
							{data.upcoming.slice(0, 3).map((a) => {
								const prio = priorityMap[a.id] || { priorityRank: 1, totalCompeting: 1 };
								return (
									<button key={a.id} type="button" onClick={() => onSelectApplication?.(a.id)}
										style={{
											all: "unset", cursor: "pointer", display: "flex", alignItems: "center",
											justifyContent: "space-between", padding: "10px 12px",
											background: "var(--lv-surface-alt)", borderRadius: "var(--lv-radius-sm)",
											border: "1px solid var(--lv-border)", transition: "all 160ms ease"
										}}
										className="lv-row--hover"
									>
										<div>
											<div style={{ fontSize: "0.84rem", fontWeight: 750, color: "var(--lv-text)" }}>
												{formatDateCompact(a.from_date)} – {formatDateCompact(a.to_date)}
											</div>
											<div style={{ fontSize: "0.74rem", color: "var(--lv-text-faint)", fontWeight: 600, marginTop: 1 }}>
												{a.leave_type.name} · {a.total_days} day(s)
											</div>
										</div>
										<div style={{ display: "flex", gap: 6, alignItems: "center" }}>
											<PriorityBadge rank={prio.priorityRank} totalCompeting={prio.totalCompeting} size="sm" compact />
											<StatusBadge status={a.status} />
										</div>
									</button>
								);
							})}
						</div>
					)}
				</div>

				<div className="lv-panel" style={{ padding: "16px 18px" }}>
					<div className="lv-panel__head" style={{ marginBottom: 12 }}>
						<h2><Inbox size={17} /> Recent Applications</h2>
					</div>
					{data.recent.length === 0 ? (
						<div className="lv-empty" style={{ padding: "20px 10px" }}>
							<Inbox size={22} />
							<p style={{ fontSize: "0.84rem" }}>No applications found.</p>
						</div>
					) : (
						<div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
							{data.recent.slice(0, 3).map((a) => {
								const prio = priorityMap[a.id] || { priorityRank: 1, totalCompeting: 1 };
								return (
									<button key={a.id} type="button" onClick={() => onSelectApplication?.(a.id)}
										style={{
											all: "unset", cursor: "pointer", display: "flex", alignItems: "center",
											justifyContent: "space-between", padding: "10px 12px",
											background: "var(--lv-surface-alt)", borderRadius: "var(--lv-radius-sm)",
											border: "1px solid var(--lv-border)", transition: "all 160ms ease"
										}}
										className="lv-row--hover"
									>
										<div>
											<div style={{ fontSize: "0.84rem", fontWeight: 750, color: "var(--lv-text)" }}>
												{a.application_no} · {a.leave_type.name}
											</div>
											<div style={{ fontSize: "0.74rem", color: "var(--lv-text-faint)", fontWeight: 600, marginTop: 1 }}>
												{formatDateCompact(a.from_date)} to {formatDateCompact(a.to_date)}
											</div>
										</div>
										<div style={{ display: "flex", gap: 6, alignItems: "center" }}>
											<PriorityBadge rank={prio.priorityRank} totalCompeting={prio.totalCompeting} size="sm" compact />
											<StatusBadge status={a.status} />
										</div>
									</button>
								);
							})}
						</div>
					)}
				</div>
			</div>
		</div>
	);
}
