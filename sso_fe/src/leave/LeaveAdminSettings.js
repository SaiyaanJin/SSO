import React, { useEffect, useState } from "react";
import { Plus, SlidersHorizontal, Calendar, Users, Shield, Settings } from "lucide-react";
import { leaveApi } from "./api";
import EmployeeChip from "./EmployeeChip";

const TABS = [
	{ key: "types", label: "Leave Types", icon: SlidersHorizontal },
	{ key: "holidays", label: "Holidays", icon: Calendar },
	{ key: "hierarchy", label: "Hierarchy Roster", icon: Users },
	{ key: "config", label: "Policy Config", icon: Settings },
];

function Switch({ checked, onChange }) {
	return (
		<button type="button" className={`lv-switch ${checked ? "lv-switch--on" : ""}`} onClick={() => onChange(!checked)}
			role="switch" aria-checked={checked} />
	);
}

function LeaveTypesTab({ toastRef }) {
	const [types, setTypes] = useState([]);
	const [form, setForm] = useState({ code: "", name: "", description: "", max_consecutive_days: "", requires_document: false });

	const load = () => { leaveApi.getLeaveTypes().then(setTypes).catch(() => {}); };
	useEffect(load, []);

	const create = async () => {
		try {
			await leaveApi.createLeaveType({ ...form, max_consecutive_days: form.max_consecutive_days ? Number(form.max_consecutive_days) : null });
			setForm({ code: "", name: "", description: "", max_consecutive_days: "", requires_document: false });
			load();
			toastRef?.current?.show({ severity: "success", summary: "Leave type added successfully" });
		} catch (err) {
			toastRef?.current?.show({ severity: "error", summary: "Could not add leave type", detail: err.message });
		}
	};

	const toggleActive = async (t) => {
		await leaveApi.updateLeaveType(t.id, { active: !t.active });
		load();
	};

	return (
		<div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
			<div className="lv-table-wrap">
				<table className="lv-table">
					<thead><tr><th>Code</th><th>Name</th><th>Max Consecutive Days</th><th>Requires Document</th><th>Active Status</th></tr></thead>
					<tbody>
						{types.map((t) => (
							<tr key={t.id}>
								<td style={{ fontWeight: 800, color: "var(--lv-teal)" }}>{t.code}</td>
								<td style={{ fontWeight: 700 }}>{t.name}</td>
								<td>{t.max_consecutive_days || "— (No Limit)"}</td>
								<td>{t.requires_document ? "Yes (Mandatory)" : "No"}</td>
								<td><Switch checked={!!t.active} onChange={() => toggleActive(t)} /></td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			<div className="lv-panel">
				<div className="lv-ro-label" style={{ marginBottom: 12 }}>Add New Leave Category</div>
				<div className="lv-form-grid">
					<input className="lv-input" placeholder="Category Code (e.g. LOP, SICK)" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} />
					<input className="lv-input" placeholder="Category Name (e.g. Casual Leave)" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
					<input className="lv-input" type="number" min="0" placeholder="Max consecutive days (optional)" value={form.max_consecutive_days} onChange={(e) => setForm({ ...form, max_consecutive_days: e.target.value })} />
					<input className="lv-input" placeholder="Description / notes (optional)" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
				</div>
				<button type="button" className="lv-btn lv-btn--primary" onClick={create} disabled={!form.code || !form.name} style={{ marginTop: 14 }}>
					<Plus size={16} /> Add Leave Category
				</button>
			</div>
		</div>
	);
}

function HolidaysTab({ toastRef }) {
	const [holidays, setHolidays] = useState([]);
	const [date, setDate] = useState("");
	const [name, setName] = useState("");

	const load = () => { leaveApi.getHolidays().then(setHolidays).catch(() => {}); };
	useEffect(load, []);

	const create = async () => {
		try {
			await leaveApi.createHoliday({ holiday_date: date, name });
			setDate(""); setName("");
			load();
			toastRef?.current?.show({ severity: "success", summary: "Holiday added successfully" });
		} catch (err) {
			toastRef?.current?.show({ severity: "error", summary: "Could not add holiday", detail: err.message });
		}
	};

	const toggleActive = async (h) => {
		await leaveApi.updateHoliday(h.id, { active: !h.active });
		load();
	};

	return (
		<div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
			<div className="lv-table-wrap">
				<table className="lv-table">
					<thead><tr><th>Holiday Date</th><th>Holiday Name</th><th>Classification</th><th>Active Status</th></tr></thead>
					<tbody>
						{holidays.map((h) => (
							<tr key={h.id}>
								<td style={{ fontWeight: 800 }}>{h.holiday_date}</td>
								<td style={{ fontWeight: 700 }}>{h.name}</td>
								<td><span className="lv-type-tag">{h.holiday_type}</span></td>
								<td><Switch checked={!!h.active} onChange={() => toggleActive(h)} /></td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			<div className="lv-panel" style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
				<div className="lv-field">
					<label>Holiday Date</label>
					<input className="lv-input" type="date" style={{ width: "auto" }} value={date} onChange={(e) => setDate(e.target.value)} />
				</div>
				<div className="lv-field" style={{ flex: 1, minWidth: 200 }}>
					<label>Holiday Name</label>
					<input className="lv-input" placeholder="e.g. Independence Day" value={name} onChange={(e) => setName(e.target.value)} />
				</div>
				<button type="button" className="lv-btn lv-btn--primary" onClick={create} disabled={!date || !name}>
					<Plus size={16} /> Add Official Holiday
				</button>
			</div>
		</div>
	);
}

function HierarchyTab({ toastRef }) {
	const [roster, setRoster] = useState([]);
	const load = () => { leaveApi.getHierarchy().then(setRoster).catch(() => {}); };
	useEffect(load, []);

	const officers = roster.filter((r) => r.role !== "EMPLOYEE");

	const updateField = async (row, field, value) => {
		try {
			await leaveApi.updateHierarchy(row.employee_id, { [field]: value });
			load();
		} catch (err) {
			toastRef?.current?.show({ severity: "error", summary: "Update failed", detail: err.message });
		}
	};

	return (
		<div className="lv-table-wrap">
			<table className="lv-table">
				<thead><tr><th>Employee</th><th>Assigned Role</th><th>Reporting Officer</th><th>Reviewing Officer</th><th>Active</th></tr></thead>
				<tbody>
					{roster.map((r) => (
						<tr key={r.employee_id}>
							<td><EmployeeChip name={r.name} color={r.color} size="sm" /></td>
							<td>
								<select className="lv-select" style={{ width: "auto" }} value={r.role} onChange={(e) => updateField(r, "role", e.target.value)}>
									<option value="EMPLOYEE">Employee</option>
									<option value="REPORTING_OFFICER">Reporting Officer</option>
									<option value="HOD">HOD</option>
								</select>
							</td>
							<td>
								<select className="lv-select" style={{ width: "auto" }} value={r.reporting_officer_id || ""} onChange={(e) => updateField(r, "reporting_officer_id", e.target.value || null)}>
									<option value="">— (None / Top Level)</option>
									{officers.map((o) => <option key={o.employee_id} value={o.employee_id}>{o.name}</option>)}
								</select>
							</td>
							<td>
								<select className="lv-select" style={{ width: "auto" }} value={r.reviewing_officer_id || ""} onChange={(e) => updateField(r, "reviewing_officer_id", e.target.value || null)}>
									<option value="">— (None / Top Level)</option>
									{officers.map((o) => <option key={o.employee_id} value={o.employee_id}>{o.name}</option>)}
								</select>
							</td>
							<td><Switch checked={!!r.active} onChange={(v) => updateField(r, "active", v)} /></td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

function ConfigTab({ toastRef }) {
	const [config, setConfig] = useState(null);
	useEffect(() => { leaveApi.getConfig().then(setConfig).catch(() => {}); }, []);

	if (!config) return <div className="lv-skeleton" style={{ height: 180, borderRadius: 16 }} />;

	const save = async (patch) => {
		try {
			const updated = await leaveApi.updateConfig(patch);
			setConfig(updated);
			toastRef?.current?.show({ severity: "success", summary: "Policy config updated" });
		} catch (err) {
			toastRef?.current?.show({ severity: "error", summary: "Could not update policy", detail: err.message });
		}
	};

	return (
		<div className="lv-admin-grid">
			<div className="lv-panel" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
				<div>
					<strong style={{ fontSize: "0.92rem", color: "var(--lv-text)" }}>Exclude weekends from deduction</strong>
					<p style={{ margin: "3px 0 0", fontSize: "0.78rem", color: "var(--lv-text-faint)" }}>Saturdays and Sundays inside a leave span will not count towards deducted days.</p>
				</div>
				<Switch checked={config.exclude_weekends_from_count} onChange={(v) => save({ exclude_weekends_from_count: v })} />
			</div>

			<div className="lv-panel" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
				<div>
					<strong style={{ fontSize: "0.92rem", color: "var(--lv-text)" }}>Exclude holidays from deduction</strong>
					<p style={{ margin: "3px 0 0", fontSize: "0.78rem", color: "var(--lv-text-faint)" }}>Official holidays inside a leave span will not count towards deducted days.</p>
				</div>
				<Switch checked={config.exclude_holidays_from_count} onChange={(v) => save({ exclude_holidays_from_count: v })} />
			</div>

			<div className="lv-panel">
				<strong style={{ fontSize: "0.92rem", color: "var(--lv-text)" }}>Allow backdating limit (days)</strong>
				<p style={{ margin: "3px 0 10px", fontSize: "0.78rem", color: "var(--lv-text-faint)" }}>Maximum days in the past an employee can apply for retroactively.</p>
				<input className="lv-input" type="number" min="0" max="30" style={{ width: 120 }}
					value={config.allow_backdated_days} onChange={(e) => save({ allow_backdated_days: Number(e.target.value) })} />
			</div>

			<div className="lv-panel">
				<strong style={{ fontSize: "0.92rem", color: "var(--lv-text)" }}>High concentration alert threshold</strong>
				<p style={{ margin: "3px 0 10px", fontSize: "0.78rem", color: "var(--lv-text-faint)" }}>Number of concurrent employee leaves before triggering staffing warning alert.</p>
				<input className="lv-input" type="number" min="1" max="20" style={{ width: 120 }}
					value={config.high_concentration_threshold} onChange={(e) => save({ high_concentration_threshold: Number(e.target.value) })} />
			</div>
		</div>
	);
}

export default function LeaveAdminSettings({ toastRef }) {
	const [tab, setTab] = useState("types");
	return (
		<div className="lv-panel">
			<div className="lv-panel__head">
				<h2><Shield size={20} /> Leave Administration & Policy Settings</h2>
			</div>

			<div className="lv-tabs" style={{ marginBottom: 20 }}>
				{TABS.map((t) => {
					const Icon = t.icon;
					return (
						<button key={t.key} type="button" className={`lv-tab ${tab === t.key ? "active" : ""}`} onClick={() => setTab(t.key)}>
							<Icon size={16} />
							<span>{t.label}</span>
						</button>
					);
				})}
			</div>

			{tab === "types" && <LeaveTypesTab toastRef={toastRef} />}
			{tab === "holidays" && <HolidaysTab toastRef={toastRef} />}
			{tab === "hierarchy" && <HierarchyTab toastRef={toastRef} />}
			{tab === "config" && <ConfigTab toastRef={toastRef} />}
		</div>
	);
}
