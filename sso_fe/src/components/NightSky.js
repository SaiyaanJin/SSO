import React, { useMemo } from "react";
import "./NightSky.css";

/* Deterministic pseudo-random generator so the sky is identical on every
   render (no layout jump on re-render) without hard-coding star lists. */
function mulberry32(seed) {
	let a = seed;
	return () => {
		a |= 0;
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * Animated overlay for the dusk artwork: twinkling stars, occasional
 * shooting stars, slow-drifting aurora glow, sparks rising from the
 * horizon and fireflies wandering over the hills. Purely decorative
 * (aria-hidden) and disabled for prefers-reduced-motion users via
 * NightSky.css.
 */
export default function NightSky({ stars = 90, shooting = 3, sparks = 14, fireflies = 18, className = "" }) {
	const { starList, sparkList, fireflyList } = useMemo(() => {
		const rnd = mulberry32(1307);
		const starList = Array.from({ length: stars }, (_, i) => {
			const size = rnd() < 0.12 ? 3 : rnd() < 0.45 ? 2 : 1.4;
			return {
				key: i,
				style: {
					left: `${(rnd() * 100).toFixed(2)}%`,
					/* Bias toward the upper sky, thinning out toward the horizon */
					top: `${(Math.pow(rnd(), 1.6) * 62).toFixed(2)}%`,
					width: `${size}px`,
					height: `${size}px`,
					"--tw-dur": `${(2.4 + rnd() * 4.2).toFixed(2)}s`,
					"--tw-delay": `${(-rnd() * 6).toFixed(2)}s`,
					"--tw-min": (0.15 + rnd() * 0.25).toFixed(2),
				},
				bright: size === 3,
			};
		});
		const sparkList = Array.from({ length: sparks }, (_, i) => ({
			key: i,
			style: {
				left: `${(4 + rnd() * 92).toFixed(2)}%`,
				"--sp-dur": `${(7 + rnd() * 8).toFixed(2)}s`,
				"--sp-delay": `${(-rnd() * 14).toFixed(2)}s`,
				"--sp-drift": `${(-30 + rnd() * 60).toFixed(0)}px`,
			},
		}));
		/* Fireflies wander over the hills in the lower part of the scene */
		const fireflyList = Array.from({ length: fireflies }, (_, i) => {
			const r = (n) => `${(-n + rnd() * n * 2).toFixed(0)}px`;
			return {
				key: i,
				style: {
					left: `${(2 + rnd() * 96).toFixed(2)}%`,
					top: `${(58 + rnd() * 36).toFixed(2)}%`,
					"--ff-x1": r(60),
					"--ff-y1": r(40),
					"--ff-x2": r(70),
					"--ff-y2": r(45),
					"--ff-x3": r(55),
					"--ff-y3": r(35),
					"--ff-wander": `${(14 + rnd() * 14).toFixed(2)}s`,
					"--ff-blink": `${(1.8 + rnd() * 2.6).toFixed(2)}s`,
					"--ff-delay": `${(-rnd() * 20).toFixed(2)}s`,
					"--ff-size": `${(3 + rnd() * 2.5).toFixed(1)}px`,
				},
			};
		});
		return { starList, sparkList, fireflyList };
	}, [stars, sparks, fireflies]);

	return (
		<div className={`night-sky ${className}`} aria-hidden="true">
			<span className="night-sky__aurora night-sky__aurora--a" />
			<span className="night-sky__aurora night-sky__aurora--b" />
			{starList.map((s) => (
				<span key={s.key} className={`night-sky__star${s.bright ? " night-sky__star--bright" : ""}`} style={s.style} />
			))}
			{Array.from({ length: shooting }, (_, i) => (
				<span key={i} className={`night-sky__meteor night-sky__meteor--${i + 1}`} />
			))}
			{sparkList.map((s) => (
				<span key={s.key} className="night-sky__spark" style={s.style} />
			))}
			{fireflyList.map((f) => (
				<span key={f.key} className="night-sky__firefly" style={f.style} />
			))}
		</div>
	);
}
