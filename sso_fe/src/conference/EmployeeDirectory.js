import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownLeft, Check, GripVertical, Plus, Search, Users, X } from "lucide-react";
import { conferenceApi } from "./api";
import { classNames, colorForName, getInitials } from "./utils";

const STAGGER_CAP = 10; // only the first N rows get a staggered delay — keeps long lists snappy

/**
 * Left: searchable/filterable Employee Directory, each row draggable and
 * click-to-add. Right: the selected Meeting Participants list, itself
 * drag-reorderable and drop-target for new employees. Every drag
 * interaction has a click/keyboard equivalent (Add / Remove buttons),
 * per the accessibility requirement — drag-and-drop is never the only way
 * to select someone.
 */
export default function EmployeeDirectory({ value, onChange, excludeEmployeeId }) {
	const [employees, setEmployees] = useState([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [query, setQuery] = useState("");
	const [department, setDepartment] = useState("");
	const [departments, setDepartments] = useState([]);
	const [dragOverZone, setDragOverZone] = useState(false);
	const [dragActive, setDragActive] = useState(false);

	useEffect(() => {
		let alive = true;
		setLoading(true);
		Promise.all([conferenceApi.searchEmployees({ limit: 500 }), conferenceApi.getDepartments()])
			.then(([emps, depts]) => {
				if (!alive) return;
				setEmployees(emps);
				setDepartments(depts);
				setError("");
			})
			.catch((err) => {
				if (alive) setError(err.message);
			})
			.finally(() => alive && setLoading(false));
		return () => {
			alive = false;
		};
	}, []);

	const selectedIds = useMemo(() => new Set(value.map((p) => p.employee_id)), [value]);

	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase();
		return employees.filter((e) => {
			if (excludeEmployeeId && e.Emp_id === excludeEmployeeId) return false;
			if (department && e.Department !== department) return false;
			if (!q) return true;
			return [e.Name, e.Emp_id, e.Mail, e.Department, e.Designation]
				.filter(Boolean)
				.join(" ")
				.toLowerCase()
				.includes(q);
		});
	}, [employees, query, department, excludeEmployeeId]);

	const insertAt = useCallback(
		(emp, targetIndex) => {
			if (selectedIds.has(emp.Emp_id)) return;
			const next = [...value];
			const clampedIndex = Math.max(0, Math.min(targetIndex, next.length));
			next.splice(clampedIndex, 0, {
				employee_id: emp.Emp_id,
				name: emp.Name,
				email: emp.Mail,
				department: emp.Department,
				designation: emp.Designation,
			});
			onChange(next);
		},
		[value, onChange, selectedIds]
	);

	const addParticipant = useCallback((emp) => insertAt(emp, value.length), [insertAt, value.length]);

	const removeParticipant = useCallback(
		(employeeId) => onChange(value.filter((p) => p.employee_id !== employeeId)),
		[value, onChange]
	);

	const reorder = useCallback(
		(fromIndex, toIndex) => {
			if (fromIndex === toIndex || fromIndex < 0 || fromIndex >= value.length) return;
			const next = [...value];
			const [moved] = next.splice(fromIndex, 1);
			const clampedTarget = Math.max(0, Math.min(toIndex, next.length));
			next.splice(clampedTarget, 0, moved);
			onChange(next);
		},
		[value, onChange]
	);

	const handleDropAtIndex = (e, targetIndex) => {
		e.preventDefault();
		e.stopPropagation();
		setDragOverZone(false);
		const empId = e.dataTransfer.getData("application/x-employee-id");
		if (empId) {
			const emp = employees.find((x) => x.Emp_id === empId);
			if (emp) insertAt(emp, targetIndex);
			return;
		}
		const fromRaw = e.dataTransfer.getData("application/x-participant-index");
		if (fromRaw !== "") reorder(Number(fromRaw), targetIndex);
	};

	return (
		<div className="cb-directory">
			<div className="cb-directory__panel">
				<div className="cb-directory__header">
					<h3>Employee Directory</h3>
					<span className="cb-directory__count">{filtered.length}</span>
				</div>
				<div className="cb-directory__filters">
					<div className="cb-search-field">
						<Search size={15} strokeWidth={2} aria-hidden="true" />
						<input
							type="text"
							placeholder="Search employees…"
							value={query}
							onChange={(e) => setQuery(e.target.value)}
							aria-label="Search employees"
						/>
					</div>
					<select
						className="cb-select"
						value={department}
						onChange={(e) => setDepartment(e.target.value)}
						aria-label="Filter by department"
					>
						<option value="">All departments</option>
						{departments.map((d) => (
							<option key={d} value={d}>
								{d}
							</option>
						))}
					</select>
				</div>

				<ul className="cb-directory__list" aria-label="Employee directory results">
					{loading &&
						Array.from({ length: 6 }).map((_, i) => (
							<li key={i} className="cb-emp-card cb-emp-card--skeleton" aria-hidden="true">
								<span className="cb-skeleton cb-skeleton--avatar" />
								<span className="cb-emp-card__info">
									<span className="cb-skeleton cb-skeleton--line" style={{ width: "70%" }} />
									<span className="cb-skeleton cb-skeleton--line" style={{ width: "45%" }} />
								</span>
							</li>
						))}

					{!loading && error && (
						<li className="cb-directory__empty">
							<Search size={20} strokeWidth={1.5} aria-hidden="true" />
							<p>{error}</p>
						</li>
					)}

					{!loading && !error && filtered.length === 0 && (
						<li className="cb-directory__empty">
							<Users size={20} strokeWidth={1.5} aria-hidden="true" />
							<p>No employees found.</p>
						</li>
					)}

					{!loading &&
						!error &&
						filtered.map((e, idx) => {
							const added = selectedIds.has(e.Emp_id);
							return (
								<li
									key={e.Emp_id}
									className={classNames("cb-emp-card", added && "cb-emp-card--added")}
									style={idx < STAGGER_CAP ? { "--cb-stagger": idx } : undefined}
									draggable={!added}
									onDragStart={(ev) => {
										ev.dataTransfer.setData("application/x-employee-id", e.Emp_id);
										ev.dataTransfer.effectAllowed = "copy";
										setDragActive(true);
									}}
									onDragEnd={() => setDragActive(false)}
								>
									<GripVertical size={14} strokeWidth={2} className="cb-emp-card__drag" aria-hidden="true" />
									<span className="cb-avatar" style={{ "--cb-accent": colorForName(e.Name) }} aria-hidden="true">
										{getInitials(e.Name)}
									</span>
									<span className="cb-emp-card__info">
										<span className="cb-emp-card__name">{e.Name}</span>
										<span className="cb-emp-card__desig">
											{e.Designation || "Employee"} · {e.Department}
										</span>
										<span className="cb-emp-card__mail">{e.Mail}</span>
									</span>
									<button
										type="button"
										className="cb-emp-card__add"
										onClick={() => addParticipant(e)}
										disabled={added}
										aria-label={added ? `${e.Name} already added` : `Add ${e.Name} as participant`}
									>
										{added ? <Check size={14} strokeWidth={2.25} /> : <Plus size={14} strokeWidth={2.25} />}
									</button>
								</li>
							);
						})}
				</ul>
			</div>

			<div className="cb-directory__panel cb-directory__panel--participants">
				<div className="cb-directory__header">
					<h3>Meeting Participants</h3>
					{value.length > 0 && <span className="cb-directory__count">{value.length}</span>}
				</div>

				<div
					className={classNames(
						"cb-dropzone",
						dragOverZone && "cb-dropzone--active",
						dragActive && !dragOverZone && "cb-dropzone--hint"
					)}
					onDragOver={(e) => {
						e.preventDefault();
						if (!dragOverZone) setDragOverZone(true);
					}}
					onDragLeave={(e) => {
						if (!e.currentTarget.contains(e.relatedTarget)) setDragOverZone(false);
					}}
					onDrop={(e) => handleDropAtIndex(e, value.length)}
				>
					{value.length === 0 ? (
						<div className="cb-dropzone__empty">
							<ArrowDownLeft size={22} strokeWidth={1.5} aria-hidden="true" />
							<p>{dragOverZone ? "Drop to add participant" : "Drop employees here"}</p>
							<span>or click the + button on any employee to add them</span>
						</div>
					) : (
						<ul className="cb-participant-list">
							{value.map((p, idx) => (
								<li
									key={p.employee_id}
									className="cb-participant-chip cb-participant-chip--enter"
									draggable
									onDragStart={(e) => {
										e.dataTransfer.setData("application/x-participant-index", String(idx));
										e.dataTransfer.effectAllowed = "move";
									}}
									onDragOver={(e) => e.preventDefault()}
									onDrop={(e) => handleDropAtIndex(e, idx)}
								>
									<GripVertical size={14} strokeWidth={2} className="cb-participant-chip__handle" aria-hidden="true" title="Drag to reorder" />
									<span className="cb-avatar cb-avatar--sm" style={{ "--cb-accent": colorForName(p.name) }} aria-hidden="true">
										{getInitials(p.name)}
									</span>
									<span className="cb-participant-chip__info">
										<span className="cb-participant-chip__name">{p.name}</span>
										<span className="cb-participant-chip__meta">
											{p.designation ? `${p.designation} · ` : ""}
											{p.department}
										</span>
									</span>
									<button
										type="button"
										className="cb-participant-chip__remove"
										onClick={() => removeParticipant(p.employee_id)}
										aria-label={`Remove ${p.name} from participants`}
									>
										<X size={14} strokeWidth={2} />
									</button>
								</li>
							))}
						</ul>
					)}
				</div>
			</div>
		</div>
	);
}
