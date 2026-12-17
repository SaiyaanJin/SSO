import axios from "axios";
import { jwtDecode } from "jwt-decode";

/*
 * Keeps the login session alive while the user is active.
 *
 * The server ends a session after an hour without activity. While the user
 * works, the access token in localStorage is renewed every few minutes with the
 * refresh token, an HttpOnly cookie that scripts cannot read. The server has
 * the last word: a session may also have been used in another tab or app.
 */

const SSO_API = "https://sso.erldc.in:5000";
const RENEW_AFTER_MS = 2 * 60 * 1000;
const CHECK_EVERY_MS = 15 * 1000;
const OFFSET_KEY = "sso-clock-offset";
const ENDED_KEY = "sso-session-ended";
const TOKEN_EVENT = "sso-token";
const ACTIVITY_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"];

// The refresh cookie only works on the real site. Opened by IP address, the
// portal still works, but the session then simply ends after an hour.
export const canRenew =
	window.location.protocol === "https:" && window.location.hostname === new URL(SSO_API).hostname;

let lastActivity = 0;
let pending = null;

// Server time, so that a PC with a wrong clock is not signed out early
const serverNow = () => Date.now() + (Number(localStorage.getItem(OFFSET_KEY)) || 0);

function readToken(value = localStorage.getItem("token")) {
	try {
		const token = jwtDecode(value);
		return token.Login ? token : null;
	} catch {
		return null;
	}
}

export function storeToken(token) {
	localStorage.setItem(OFFSET_KEY, String(jwtDecode(token).iat * 1000 - Date.now()));
	localStorage.setItem("token", token);
	window.dispatchEvent(new Event(TOKEN_EVENT));
}

/** Milliseconds until the stored token expires; 0 without a usable token. */
export function sessionTimeLeft() {
	const token = readToken();
	return token ? Math.max(0, token.exp * 1000 - serverNow()) : 0;
}

/** Calls back when the token was renewed, in this tab or another. */
export function onTokenChange(callback) {
	const fromOtherTab = (e) => { if (e.key === "token") callback(); };
	window.addEventListener(TOKEN_EVENT, callback);
	window.addEventListener("storage", fromOtherTab);
	return () => {
		window.removeEventListener(TOKEN_EVENT, callback);
		window.removeEventListener("storage", fromOtherTab);
	};
}

/**
 * Ask the server for a new token. `active` says the user did something, which
 * starts the hour again. Resolves to "ok", "ended" or "retry" (no answer).
 */
export function renewSession(active) {
	if (!canRenew) return Promise.resolve(sessionTimeLeft() > 0 ? "retry" : "ended");
	if (!pending) {
		const before = localStorage.getItem("token");
		pending = axios
			.post(`${SSO_API}/token/refresh`, { active }, { withCredentials: true, timeout: 20000 })
			.then((res) => {
				// Signed out while waiting: do not bring the session back
				if (!localStorage.getItem("token") && before) return "ended";
				storeToken(res.data.Token);
				return "ok";
			})
			.catch((err) => (err.response?.status === 401 ? "ended" : "retry"))
			.finally(() => { pending = null; });
	}
	return pending;
}

/** Sign out everywhere (the user asked for it). */
export function signOut() {
	const token = localStorage.getItem("token");
	localStorage.removeItem("token");
	return axios
		.post(`${SSO_API}/logout`, { headers: { token } }, { withCredentials: canRenew })
		.catch(() => {});
}

/** True once, after a session ended by itself: the login page explains it. */
export const sessionHasEnded = () => sessionStorage.getItem(ENDED_KEY) === "1";
export const clearSessionEnded = () => sessionStorage.removeItem(ENDED_KEY);

/** Before the first page shows: renew a token that expired while away. */
export async function restoreSession() {
	if (!localStorage.getItem("token") || sessionTimeLeft() > 0) return;
	if ((await renewSession(false)) !== "ok") localStorage.removeItem("token");
}

/** Watches for activity; returns a function that stops it. */
export function keepSessionAlive(onEnded) {
	const end = () => {
		localStorage.removeItem("token");
		sessionStorage.setItem(ENDED_KEY, "1");
		onEnded();
	};

	const check = async () => {
		const token = readToken();
		if (!token || pending) return;
		const now = serverNow();
		const wasActive = Date.now() - lastActivity < now - token.iat * 1000;
		const due = wasActive && now - token.iat * 1000 >= RENEW_AFTER_MS;
		if (!due && sessionTimeLeft() > CHECK_EVERY_MS) return;
		const result = await renewSession(wasActive);
		// "retry": the server did not answer; the next check tries again
		if (result === "ended" && localStorage.getItem("token")) end();
	};

	let lastCheck = 0;
	const onActivity = () => {
		lastActivity = Date.now();
		if (lastActivity - lastCheck < 1000) return;
		lastCheck = lastActivity;
		check();
	};
	// Signed out in another tab: by the user, or because the hour had passed
	const onStorage = (e) => {
		if (e.key !== "token" || e.newValue) return;
		const old = readToken(e.oldValue);
		if (old && old.exp * 1000 - serverNow() <= CHECK_EVERY_MS) sessionStorage.setItem(ENDED_KEY, "1");
		onEnded();
	};

	const timer = window.setInterval(check, CHECK_EVERY_MS);
	const options = { passive: true, capture: true };
	ACTIVITY_EVENTS.forEach((name) => window.addEventListener(name, onActivity, options));
	document.addEventListener("visibilitychange", check);
	window.addEventListener("storage", onStorage);
	return () => {
		window.clearInterval(timer);
		ACTIVITY_EVENTS.forEach((name) => window.removeEventListener(name, onActivity, options));
		document.removeEventListener("visibilitychange", check);
		window.removeEventListener("storage", onStorage);
	};
}
