// Software installs need two people. This file holds the pieces for that in the
// admin console: the password + emailed code dialog, the approval state of an
// installer, and the list of install requests. The server enforces the rules;
// what is hidden or disabled here is only for convenience.
import React, { useEffect, useRef, useState } from "react";
import axios from "axios";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import "./SoftwareApproval.css";

const when = (seconds) => seconds ? new Date(seconds * 1000).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "";
const errorText = (err) => err.response?.data?.error || err.message;
const sameUser = (a, b) => (a || "").toLowerCase() === (b || "").toLowerCase();
const person = (name, id) => id ? `${name} (${id})` : "Found in the folder on the server";

const Details = ({ rows }) => (
	<dl className="sa-details">
		{rows.filter(([, value]) => value).map(([label, value]) => (
			<div key={label}><dt>{label}</dt><dd>{value}</dd></div>
		))}
	</dl>
);

const fileRows = (f) => [
	["File", f.name],
	["Software", [f.checks?.signature?.product, f.checks?.signature?.version].filter(Boolean).join(" ")],
	["Publisher", f.checks?.signature?.text],
	["Virus scan", f.checks?.virus?.text],
	["Uploaded by", `${person(f.uploaded_name, f.uploaded_by)}, ${when(f.uploaded_at)}`],
	["SHA-256", <code key="sha">{f.sha256}</code>],
];

const pcText = (pc) => `${pc.name} · ${pc.ip}${pc.user ? ` · ${pc.user}` : ""}`;

const requestRows = (r, file) => [
	...(file && file.sha256 === r.sha256 ? fileRows(file) : [["File", r.file_name], ["SHA-256", <code key="sha">{r.sha256}</code>]]),
	["Switches", r.silent_args || "Chosen automatically"],
	["Reason", r.reason],
	["Requested by", `${person(r.requested_name, r.requested_by)}, ${when(r.requested_at)}`],
];

/* What the password + code dialog needs for each kind of step */
export const approveFileStep = (f) => ({
	title: "Approve installer", rows: fileRows(f),
	body: { action: "approve-file", filename: f.name, sha256: f.sha256 },
});
const approveInstallStep = (r, file) => ({
	title: "Approve installation", rows: requestRows(r, file), pcs: r.pcs.map(pcText),
	body: { action: "approve-install", request_id: r.id },
});

/** Asks for the password, then for the emailed code, then runs the step. */
export function StepUpDialog({ step, apiBase, getHeaders, onClose, onDone }) {
	const [password, setPassword] = useState("");
	const [code, setCode] = useState("");
	const [sent, setSent] = useState(null); // { challenge_id, masked_email }
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const codeRef = useRef(null);

	useEffect(() => {
		setPassword(""); setCode(""); setSent(null); setError(""); setBusy(false);
	}, [step]);
	useEffect(() => { if (sent) codeRef.current?.focus(); }, [sent]);

	const submit = async (e) => {
		e.preventDefault();
		setBusy(true);
		setError("");
		try {
			if (!sent) {
				const res = await axios.post(`${apiBase}/admin/software/stepup`, { ...step.body, password }, getHeaders());
				setPassword("");
				setSent(res.data);
			} else {
				const res = await axios.post(`${apiBase}/admin/software/stepup/confirm`,
					{ challenge_id: sent.challenge_id, code }, getHeaders());
				onDone(res.data.message, step);
				return;
			}
		} catch (err) {
			setError(errorText(err));
			setCode("");
			// The code is used up or expired: begin again with the password
			if (sent && (err.response?.status !== 400 || /start again/i.test(errorText(err)))) setSent(null);
		}
		setBusy(false);
	};

	return (
		<Dialog
			visible={!!step} modal className="admin-dialog" style={{ width: "560px" }}
			header={<span style={{ color: "#fff", fontWeight: 900 }}><i className="pi pi-shield" style={{ marginRight: 10 }} />{step?.title}</span>}
			onHide={onClose} closable={!busy}
		>
			{step && (
				<form onSubmit={submit}>
					<Details rows={step.rows} />
					{step.pcs && (
						<div className="sa-pcs">
							<strong>{step.pcs.length} PC{step.pcs.length !== 1 ? "s" : ""}</strong>
							<ul>{step.pcs.map((pc) => <li key={pc}>{pc}</li>)}</ul>
						</div>
					)}
					{!sent ? (
						<div className="admin-field" key="password">
							<label htmlFor="sa-password">Your password *</label>
							<InputText id="sa-password" type="password" autoComplete="current-password" value={password}
								onChange={(e) => setPassword(e.target.value)} disabled={busy} autoFocus />
							<small>A code for exactly this action is then emailed to you.</small>
						</div>
					) : (
						<div className="admin-field" key="code">
							<label htmlFor="sa-code">Code sent to {sent.masked_email} *</label>
							<InputText id="sa-code" ref={codeRef} className="sa-code" value={code} inputMode="numeric"
								autoComplete="one-time-code" maxLength={6} disabled={busy}
								onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
							<small>It works once, for 10 minutes. Check that the email describes what you see here.</small>
						</div>
					)}
					{error && <p className="sa-error" role="alert"><i className="pi pi-exclamation-triangle" /> {error}</p>}
					<div className="admin-dialog-footer">
						<Button type="button" label="Cancel" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={onClose} disabled={busy} />
						<Button type="submit" className="admin-save-btn" icon={sent ? "pi pi-check" : "pi pi-envelope"} loading={busy}
							label={sent ? "Confirm" : "Email me a code"} disabled={sent ? code.length !== 6 : !password} />
					</div>
				</form>
			)}
		</Dialog>
	);
}

const FILE_STATES = {
	checking: ["blue", "pi-spin pi-spinner", "Being checked"],
	pending: ["amber", "pi-lock", "Locked: needs approval"],
	approved: ["green", "pi-check-circle", "Approved"],
	refused: ["red", "pi-ban", "Refused by the checks"],
	rejected: ["red", "pi-times-circle", "Rejected"],
};
const REQUEST_STATES = {
	pending: ["amber", "pi-clock", "Waiting for approval"],
	running: ["blue", "pi-spin pi-spinner", "Installing"],
	done: ["green", "pi-check-circle", "Finished"],
	rejected: ["red", "pi-times-circle", "Rejected"],
	cancelled: ["grey", "pi-times", "Cancelled"],
	expired: ["grey", "pi-clock", "Expired"],
	interrupted: ["red", "pi-exclamation-triangle", "Server restarted: check the PCs"],
};

const Chip = ({ state }) => {
	const [colour, icon, text] = state;
	return <span className={`sa-chip sa-chip--${colour}`}><i className={`pi ${icon}`} /> {text}</span>;
};

/** State of one installer in the repository, with the approver's buttons. */
export function InstallerState({ file, me, onApprove, onReject }) {
	const { virus, signature } = file.checks || {};
	const mine = sameUser(file.uploaded_by, me?.id);
	return (
		<div className="sa-file">
			<Chip state={FILE_STATES[file.status]} />
			{virus && <p className={virus.ok ? "sa-ok" : "sa-bad"}><i className={`pi ${virus.ok ? "pi-check" : "pi-times"}`} /> {virus.text}</p>}
			{signature && <p className={signature.ok ? "sa-ok" : "sa-bad"}><i className={`pi ${signature.ok ? "pi-check" : "pi-times"}`} /> {signature.text}</p>}
			<p>Uploaded by {person(file.uploaded_name, file.uploaded_by)}</p>
			{file.decided_by && <p>{file.status === "approved" ? "Approved" : "Rejected"} by {person(file.decided_name, file.decided_by)}</p>}
			{file.status === "pending" && me?.approver && (mine
				? <p>The other approver has to approve your upload.</p>
				: <div className="sa-buttons">
					<button className="sa-btn sa-btn--yes" onClick={() => onApprove(file)}><i className="pi pi-lock-open" /> Approve</button>
					<button className="sa-btn" onClick={() => onReject(file)}>Reject</button>
				</div>)}
		</div>
	);
}

/** Install requests: approve or reject another person's, cancel your own. */
export function InstallRequests({ requests, files, me, loading, error, onRefresh, onApprove, onStop }) {
	const [open, setOpen] = useState(false);
	const [all, setAll] = useState(false);
	const forMe = me?.approver ? requests.filter((r) => r.status === "pending" && !sameUser(r.requested_by, me.id)).length : 0;
	const active = requests.filter((r) => r.status === "pending" || r.status === "running").length;
	const shown = all ? requests : requests.slice(0, Math.max(5, active));

	useEffect(() => { if (forMe > 0) setOpen(true); }, [forMe]);

	return (
		<div className="software-repo-panel">
			<button type="button" className="software-repo-header sa-header" aria-expanded={open} onClick={() => setOpen(!open)}>
				<span className="sa-header__title">
					<i className="pi pi-shield" />
					<span>Install Requests</span>
					<span className="software-repo-badge">{active} open</span>
					{forMe > 0 && <span className="sa-chip sa-chip--amber">{forMe} waiting for you</span>}
				</span>
				<i className={`pi ${open ? "pi-chevron-up" : "pi-chevron-down"}`} />
			</button>
			{open && (
				<div className="software-repo-body">
					<div className="software-repo-toolbar">
						<button className="software-refresh-btn" onClick={onRefresh} disabled={loading}>
							<i className={`pi ${loading ? "pi-spin pi-spinner" : "pi-refresh"}`} /> Refresh
						</button>
						<span className="sa-hint">Every installation needs a second person: Tapobrata Paul or A. B. Sengupta.</span>
					</div>
					{error && <p className="sa-error" role="alert">{error}</p>}
					{!error && requests.length === 0 && !loading && (
						<div className="software-repo-empty"><p>No install requests yet. Start one with Install Software on a PC.</p></div>
					)}
					{shown.map((r) => {
						const file = files.find((f) => sameUser(f.name, r.file_name));
						const results = new Map(r.results.map((x) => [x.id, x]));
						const mine = sameUser(r.requested_by, me?.id);
						return (
							<article key={r.id} className="sa-request">
								<header>
									<strong>{r.file_name}</strong>
									<Chip state={REQUEST_STATES[r.status]} />
								</header>
								<p className="sa-meta">
									{person(r.requested_name, r.requested_by)} · {when(r.requested_at)} · {r.reason}
									{r.decided_by && <><br />{r.status === "rejected" ? "Rejected" : r.status === "cancelled" ? "Cancelled" : "Approved"} by {person(r.decided_name, r.decided_by)} · {when(r.decided_at)}{r.note && ` · ${r.note}`}</>}
								</p>
								<ul className="sa-pc-results">
									{r.pcs.map((pc) => {
										const res = results.get(pc.id);
										return (
											<li key={pc.id} className={!res ? "" : res.ok ? "sa-ok" : "sa-bad"}>
												{res && <i className={`pi ${res.ok ? "pi-check" : "pi-times"}`} />} {pcText(pc)}{res && `: ${res.message}`}
											</li>
										);
									})}
								</ul>
								{r.status === "pending" && (
									<div className="sa-buttons">
										{me?.approver && !mine && <>
											<button className="sa-btn sa-btn--yes" onClick={() => onApprove(approveInstallStep(r, file))}><i className="pi pi-check" /> Approve and install</button>
											<button className="sa-btn" onClick={() => onStop(r, "reject")}>Reject</button>
										</>}
										{mine && <button className="sa-btn" onClick={() => onStop(r, "cancel")}>Cancel request</button>}
									</div>
								)}
							</article>
						);
					})}
					{requests.length > shown.length && <button className="sa-btn" onClick={() => setAll(true)}>Show all {requests.length}</button>}
				</div>
			)}
		</div>
	);
}
