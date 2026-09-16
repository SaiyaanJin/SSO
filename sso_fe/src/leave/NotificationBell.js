import React, { useEffect, useRef, useState } from "react";
import { Bell, CheckCheck } from "lucide-react";
import { leaveApi } from "./api";

function timeAgo(iso) {
	if (!iso) return "";
	const diffMs = Date.now() - new Date(iso.replace(" ", "T")).getTime();
	const mins = Math.floor(diffMs / 60000);
	if (mins < 1) return "just now";
	if (mins < 60) return `${mins}m ago`;
	const hrs = Math.floor(mins / 60);
	if (hrs < 24) return `${hrs}h ago`;
	return `${Math.floor(hrs / 24)}d ago`;
}

export default function NotificationBell({ onNavigateApplication }) {
	const [notifications, setNotifications] = useState([]);
	const [unread, setUnread] = useState(0);
	const [open, setOpen] = useState(false);
	const wrapRef = useRef(null);

	const load = () => {
		leaveApi.getNotifications()
			.then((res) => { setNotifications(res.notifications || []); setUnread(res.unread_count || 0); })
			.catch(() => {});
	};

	useEffect(() => {
		load();
		const id = setInterval(load, 60000);
		return () => clearInterval(id);
	}, []);

	useEffect(() => {
		if (!open) return undefined;
		const onClickOutside = (e) => {
			if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
		};
		document.addEventListener("mousedown", onClickOutside);
		return () => document.removeEventListener("mousedown", onClickOutside);
	}, [open]);

	const openItem = async (n) => {
		if (!n.is_read) {
			try { await leaveApi.markNotificationRead(n.id); } catch { /* best-effort */ }
			load();
		}
		setOpen(false);
		if (n.leave_application_id) onNavigateApplication?.(n.leave_application_id);
	};

	const markAll = async () => {
		try { await leaveApi.markAllNotificationsRead(); load(); } catch { /* best-effort */ }
	};

	return (
		<div className="lv-bell-wrap" ref={wrapRef}>
			<button type="button" className="lv-icon-btn" onClick={() => setOpen((v) => !v)} aria-label="Notifications">
				<Bell size={18} />
				{unread > 0 && <span className="lv-bell__badge">{unread > 9 ? "9+" : unread}</span>}
			</button>
			{open && (
				<div className="lv-notif-panel">
					<div className="lv-notif-panel__head">
						<strong>Notifications</strong>
						<button type="button" className="lv-btn lv-btn--text" style={{ fontSize: 12 }} onClick={markAll} disabled={unread === 0}>
							<CheckCheck size={14} /> Mark all read
						</button>
					</div>
					{notifications.length === 0 ? (
						<p style={{ fontSize: "0.84rem", color: "var(--lv-text-faint)", margin: "14px 6px", textAlign: "center" }}>
							No notifications right now.
						</p>
					) : (
						notifications.map((n) => (
							<div key={n.id} className={`lv-notif-item ${n.is_read ? "" : "lv-notif-item--unread"}`} onClick={() => openItem(n)}>
								<span className="lv-notif-item__title">{n.title}</span>
								<span className="lv-notif-item__msg">{n.message}</span>
								<span className="lv-notif-item__time">{timeAgo(n.created_at)}</span>
							</div>
						))
					)}
				</div>
			)}
		</div>
	);
}
