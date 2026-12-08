import React, { useState, useRef, useEffect } from "react";
import "./App.css";

export default function AppCard({
	imageName,
	linkTo,
	title,
	desc,
	category,
	accent,
	icon = "pi pi-box",
	links,           // optional: [{ label, url, icon }]
	index = 0,       // position in the grid, drives the entrance stagger
	showEditOption = false,
	showDeleteOption = false,
	onEdit,
	onDelete,
}) {
	const [dropdownOpen, setDropdownOpen] = useState(false);
	const cardRef = useRef(null);

	let imageSrc;
	if (imageName && (imageName.startsWith("data:image/") || imageName.startsWith("http://") || imageName.startsWith("https://"))) {
		imageSrc = imageName;
	} else {
		try {
			imageSrc = require("./staticFiles/" + imageName);
		} catch (e) {
			imageSrc = "";
		}
	}

	// Close dropdown on outside click or Escape
	useEffect(() => {
		if (!dropdownOpen) return;
		const handleClick = (e) => {
			if (cardRef.current && !cardRef.current.contains(e.target)) setDropdownOpen(false);
		};
		const handleKey = (e) => { if (e.key === "Escape") setDropdownOpen(false); };
		document.addEventListener("mousedown", handleClick);
		document.addEventListener("keydown", handleKey);
		return () => {
			document.removeEventListener("mousedown", handleClick);
			document.removeEventListener("keydown", handleKey);
		};
	}, [dropdownOpen]);

	const openUrl = (url) => {
		const token = localStorage.getItem("token"); // read fresh at click time
		let targetUrl = url || "";
		if (targetUrl && !/^https?:\/\//i.test(targetUrl) && !/^\/\//.test(targetUrl) && !/^[/#]/.test(targetUrl)) {
			targetUrl = `https://${targetUrl}`;
		}
		const separator = targetUrl.includes("?") ? "&" : "?";
		const hasToken = targetUrl.includes("token=");
		const tokenQuery = (token && !hasToken) ? `${separator}token=${encodeURIComponent(token)}` : "";
		window.open(`${targetUrl}${tokenQuery}`, "_blank", "noopener,noreferrer");
	};

	const hasLinks = Boolean(links && links.length > 0);

	const openApplication = () => {
		if (hasLinks) {
			setDropdownOpen((prev) => !prev);
		} else {
			openUrl(linkTo);
		}
	};

	return (
		<article
			ref={cardRef}
			className={`app-card app-card--${accent || "blue"}${dropdownOpen ? " app-card--menu-open" : ""}`}
			style={{ "--i": Math.min(index, 12) }}
		>
			{/* Glow that follows the spark circling the border */}
			<span className="app-card__spark" aria-hidden="true"><span /></span>

			{/* Stretched hit area: the whole card opens the application */}
			<button
				type="button"
				className="app-card__hit"
				aria-label={hasLinks ? `Choose a version of ${title}` : `Open ${title}`}
				aria-haspopup={hasLinks ? "menu" : undefined}
				aria-expanded={hasLinks ? dropdownOpen : undefined}
				onClick={openApplication}
			/>

			{(showEditOption || showDeleteOption) && (
				<div className="app-card__admin-controls">
					{showEditOption && (
						<button
							type="button"
							className="app-card__admin-btn app-card__admin-btn--edit"
							onClick={(e) => { e.stopPropagation(); if (onEdit) onEdit(); }}
							title="Edit Application"
							aria-label={`Edit ${title}`}
						>
							<i className="pi pi-pencil" />
						</button>
					)}
					{showDeleteOption && (
						<button
							type="button"
							className="app-card__admin-btn app-card__admin-btn--delete"
							onClick={(e) => { e.stopPropagation(); if (onDelete) onDelete(); }}
							title="Delete Application"
							aria-label={`Delete ${title}`}
						>
							<i className="pi pi-trash" />
						</button>
					)}
				</div>
			)}

			<div className="app-card__media">
				{imageSrc ? <img src={imageSrc} alt="" loading="lazy" /> : <span className="app-card__media-fallback" />}
				<span className="app-card__scan" aria-hidden="true" />
				<span className="app-card__corners" aria-hidden="true" />
				{category && <span className="app-card__category">{category}</span>}
				<span className="app-card__status" aria-hidden="true">SSO</span>
			</div>

			<span className="app-card__icon" aria-hidden="true">
				<i className={icon} />
			</span>

			<div className="app-card__body">
				<div className="app-card__text">
					<h2>{title}</h2>
					<p>{desc}</p>
				</div>
			</div>

			<div className="app-card__foot" aria-hidden="true">
				<span className="app-card__wave">
					<svg viewBox="0 0 240 26" preserveAspectRatio="none">
						<path d="M0 13 Q7.5 3 15 13 T30 13 T45 13 T60 13 L66 13 L70 2 L74 24 L78 13 Q85.5 3 93 13 T108 13 L120 13 M120 13 Q127.5 3 135 13 T150 13 T165 13 T180 13 L186 13 L190 2 L194 24 L198 13 Q205.5 3 213 13 T228 13 L240 13" />
					</svg>
				</span>
				<span className="app-card__go">
					{hasLinks ? "Versions" : "Launch"}
					<span className="app-card__go-icon">
						<i className={hasLinks ? "pi pi-chevron-down" : "pi pi-arrow-right"} />
					</span>
				</span>
			</div>

			{hasLinks && dropdownOpen && (
				<div className="app-card__links-dropdown" role="menu" aria-label={`${title} versions`}>
					<p className="app-card__links-dropdown__label">Choose version</p>
					{links.map((link) => (
						<button
							key={link.label}
							type="button"
							className="app-card__links-dropdown__item"
							role="menuitem"
							onClick={() => { setDropdownOpen(false); openUrl(link.url); }}
						>
							<i className={link.icon || "pi pi-link"} />
							<span>{link.label}</span>
							<i className="pi pi-arrow-up-right app-card__links-dropdown__arrow" />
						</button>
					))}
				</div>
			)}
		</article>
	);
}
