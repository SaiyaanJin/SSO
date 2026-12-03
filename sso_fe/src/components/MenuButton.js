import React, { useCallback, useEffect, useId, useRef, useState } from "react";

/**
 * A trigger button with an anchored popover panel.
 * Closes on outside click and Escape (returning focus to the trigger).
 * `children` is a render function receiving `close`.
 */
export default function MenuButton({
	label,
	ariaLabel,
	buttonClassName = "",
	panelClassName = "",
	align = "right",
	children,
}) {
	const [open, setOpen] = useState(false);
	const wrapRef = useRef(null);
	const btnRef = useRef(null);
	const panelId = useId();

	const close = useCallback(() => setOpen(false), []);

	useEffect(() => {
		if (!open) return undefined;
		const onPointer = (event) => {
			if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false);
		};
		const onKey = (event) => {
			if (event.key === "Escape") {
				setOpen(false);
				btnRef.current?.focus();
			}
		};
		document.addEventListener("mousedown", onPointer);
		document.addEventListener("keydown", onKey);
		return () => {
			document.removeEventListener("mousedown", onPointer);
			document.removeEventListener("keydown", onKey);
		};
	}, [open]);

	return (
		<div className="sso-menu" ref={wrapRef}>
			<button
				ref={btnRef}
				type="button"
				className={buttonClassName}
				aria-label={ariaLabel}
				aria-haspopup="true"
				aria-expanded={open}
				aria-controls={open ? panelId : undefined}
				onClick={() => setOpen((value) => !value)}
			>
				{label}
			</button>
			{open && (
				<div id={panelId} className={`sso-menu__panel sso-menu__panel--${align} ${panelClassName}`}>
					{children(close)}
				</div>
			)}
		</div>
	);
}
