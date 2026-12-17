import React, { useEffect, useState, useCallback, useRef } from "react";
import axios from "axios";
import { jwtDecode as jwt_decode } from "jwt-decode";
import { useNavigate, Link } from "react-router-dom";
import GILogo from "./staticFiles/GILogo.png";
import { ThemeToggle } from "./components/ThemeContext.js";
import "./LoginPage.css";
import NightSky from "./components/NightSky.js";
import { canRenew, clearSessionEnded, sessionHasEnded, storeToken } from "./session.js";

const SSO_API = "https://sso.erldc.in:5000";
const PASSWORD_EXPIRY_WARNING_DAYS = 7;
const REMEMBER_KEY = "sso_remember_user";

function LoginApp() {
	// Restore remembered username on mount
	const [password, setPassword] = useState("");
	const [user, setUser] = useState(() => localStorage.getItem(REMEMBER_KEY) || "");
	const [rememberUser, setRememberUser] = useState(() => !!localStorage.getItem(REMEMBER_KEY));
	const [isLoading, setIsLoading] = useState(false);
	const [errorMessage, setErrorMessage] = useState(() => (
		sessionHasEnded() ? "Your session ended after an hour without activity. Please sign in again." : ""
	));
	const [showPassword, setShowPassword] = useState(false);
	const [capsLock, setCapsLock] = useState(false);

	// Site visit counter
	const [siteVisits, setSiteVisits] = useState(null);
	const [displayedVisits, setDisplayedVisits] = useState(null);

	// Password-expiry warning state
	const [expiryWarning, setExpiryWarning] = useState(null); // { daysRemaining: number }
	const [expiryChecked, setExpiryChecked] = useState(false);
	const [pendingToken, setPendingToken] = useState(null); // token held while warning is shown

	const navigate = useNavigate();

	// Detect Caps Lock via keyboard and mouse events
	const handleKeyEvent = (e) => {
		if (e.getModifierState) setCapsLock(e.getModifierState("CapsLock"));
	};


	useEffect(() => { clearSessionEnded(); }, []);

	useEffect(() => {
		const token = localStorage.getItem("token");
		if (!token) return;
		try {
			const decoded = jwt_decode(token);
			if (decoded.Login) navigate("/dashboard");
		} catch {
			localStorage.removeItem("token");
		}
	}, [navigate]);

	// Fetch site visit count with count-up animation
	useEffect(() => {
		axios.get("https://sso.erldc.in:5000/site-visits")
			.then((res) => {
				const total = res.data.count;
				setSiteVisits(total);
				const start = Math.max(0, total - 60);
				let current = start;
				const step = Math.ceil((total - start) / 40);
				const interval = setInterval(() => {
					current = Math.min(current + step, total);
					setDisplayedVisits(current);
					if (current >= total) clearInterval(interval);
				}, 28);
			})
			.catch(() => {});
	}, []);

	/** Check password expiry for the just-authenticated user. */
	const checkPasswordExpiry = useCallback(async (token) => {
		try {
			const res = await axios.post(
				`${SSO_API}/password-expiry`,
				{},
				{ headers: { Token: token } }
			);
			const { days_remaining, never_expires } = res.data;
			if (!never_expires && days_remaining !== null && days_remaining <= PASSWORD_EXPIRY_WARNING_DAYS) {
				return days_remaining;
			}
		} catch {
			// Non-critical — silently ignore
		}
		return null;
	}, []);

	const onClickLogin = async (event) => {
		event.preventDefault();
		setErrorMessage("");
		setExpiryWarning(null);
		setExpiryChecked(false);
		setPendingToken(null);

		const trimmedUser = user.trim();
		if (!/^(?:\d+|RTSD)$/i.test(trimmedUser)) {
			setErrorMessage(
				"You are not authorized to use this SSO portal. " +
				"Please contact the IT Department."
			);
			return;
		}

		// Persist or clear remembered username
		if (rememberUser) {
			localStorage.setItem(REMEMBER_KEY, trimmedUser);
		} else {
			localStorage.removeItem(REMEMBER_KEY);
		}

		setIsLoading(true);
		try {
			const sign = require("jwt-encode");
			const jwt = sign(
				{ username: trimmedUser, password: password },
				"frontendss0@posoco"
			);
			const response = await axios.post(`${SSO_API}/token`, {
				headers: { token: jwt },
			}, { withCredentials: canRenew }); // to receive the refresh cookie
			const decoded = jwt_decode(response.data.Token);

			if (decoded.Login) {
				const token = response.data.Token;
				const daysLeft = await checkPasswordExpiry(token);

				if (daysLeft !== null) {
					// Store token & show warning instead of navigating immediately
					setPendingToken(token);
					setExpiryWarning({ daysRemaining: daysLeft });
					setExpiryChecked(true);
				} else {
					storeToken(token);
					axios.post(`${SSO_API}/site-visits/increment`).catch(() => {});
					navigate("/dashboard");
				}
			} else {
				localStorage.removeItem("token");
				setErrorMessage("Invalid credentials. Please check your Employee ID and password.");
			}
		} catch {
			setErrorMessage("Unable to complete sign in. Please try again.");
		} finally {
			setIsLoading(false);
		}
	};

	/** User acknowledges warning and proceeds to dashboard anyway. */
	const handleProceedToDashboard = () => {
		if (pendingToken) {
			storeToken(pendingToken);
			axios.post(`${SSO_API}/site-visits/increment`).catch(() => {});
			navigate("/dashboard");
		}
	};

	/** User wants to reset their password via OTP immediately. */
	const handleResetNow = () => {
		// Navigate to the OTP reset page; no need to persist the token first.
		navigate("/reset-password");
	};

	return (
		<main className="login-page">
			<div className="login-page__art" aria-hidden="true" />
			<div className="login-page__veil" aria-hidden="true" />
			<NightSky className="login-sky" stars={120} shooting={3} sparks={16} fireflies={26} />

			<header className="login-topbar">
				<span className="login-topbar__brand">
					<span className="login-topbar__logo"><img src={GILogo} alt="Grid India" /></span>
					<span className="login-topbar__divider" aria-hidden="true" />
					<span className="login-topbar__text">
						<strong>ERLDC</strong>
						<span>Eastern Regional Load Dispatch Centre</span>
					</span>
				</span>
				<ThemeToggle className="login-theme-btn" />
			</header>

			<div className="login-shell">
				<section className="login-intro" aria-label="Portal identity">
					<p className="login-eyebrow">Grid-India Single Sign-On</p>
					<h1>
						One login for every
						<span> ERLDC application.</span>
					</h1>
					<p className="login-copy">
						Authorized access to ERLDC in-house grid operation, metering, analytics and HR applications.
					</p>
					<div className="login-assurance" aria-label="Security highlights">
						<span>
							<i className="pi pi-shield" aria-hidden="true" />
							LDAP backed
						</span>
						<span>
							<i className="pi pi-clock" aria-hidden="true" />
							1 hr idle sign-out
						</span>
						<span>
							<i className="pi pi-lock" aria-hidden="true" />
							Secured token
						</span>
					</div>
				</section>

				<section className="login-card" aria-label="SSO login">
					<div className="login-card__header">
						<span className="login-card__icon">
							<i className="pi pi-user" aria-hidden="true" />
						</span>
						<div>
							<h2>Sign in</h2>
							<p>Use your desktop (Active Directory) credentials</p>
						</div>
					</div>

					{/* ── Password-expiry warning banner ── */}
					{expiryChecked && expiryWarning && (
						<div className="login-expiry-warning" role="alert" aria-live="assertive">
							<div className="login-expiry-warning__icon">
								<i className="pi pi-exclamation-triangle" aria-hidden="true" />
							</div>
							<div className="login-expiry-warning__body">
								<p className="login-expiry-warning__title">
									{expiryWarning.daysRemaining === 0
										? "Your password expires today!"
										: `Your password expires in ${expiryWarning.daysRemaining} day${expiryWarning.daysRemaining === 1 ? "" : "s"}!`}
								</p>
								<p className="login-expiry-warning__sub">
									Please reset your password before it expires to avoid being locked out.
								</p>
								<div className="login-expiry-warning__actions">
									<button
										id="btnResetPasswordOtp"
										type="button"
										className="login-expiry-btn login-expiry-btn--primary"
										onClick={handleResetNow}
									>
										<i className="pi pi-refresh" aria-hidden="true" />
										Reset Password (OTP)
									</button>
									<button
										id="btnProceedToDashboard"
										type="button"
										className="login-expiry-btn login-expiry-btn--secondary"
										onClick={handleProceedToDashboard}
									>
										<i className="pi pi-arrow-right" aria-hidden="true" />
										Continue to Dashboard
									</button>
								</div>
							</div>
						</div>
					)}

					<form className="login-form" onSubmit={onClickLogin}>
						<label htmlFor="formUsername">Employee ID</label>
						<div className="login-field">
							<i className="pi pi-id-card" aria-hidden="true" />
							<input
								id="formUsername"
								type="text"
								placeholder="Enter Employee ID"
								value={user}
								onChange={(event) => setUser(event.target.value)}
								autoComplete="username"
								required
							/>
						</div>

						{/* Remember me */}
						<label className="login-remember" htmlFor="rememberMe">
							<input
								id="rememberMe"
								type="checkbox"
								checked={rememberUser}
								onChange={(e) => {
									setRememberUser(e.target.checked);
									if (!e.target.checked) localStorage.removeItem(REMEMBER_KEY);
								}}
							/>
							<span>Remember my Employee ID</span>
						</label>

						<label htmlFor="formPassword">Desktop Password</label>
						<div className="login-field">
							<i className="pi pi-key" aria-hidden="true" />
							<input
								id="formPassword"
								type={showPassword ? "text" : "password"}
								placeholder="Enter desktop password"
								value={password}
								onChange={(event) => setPassword(event.target.value)}
								autoComplete="current-password"
								onKeyDown={handleKeyEvent}
								onMouseDown={handleKeyEvent}
								onFocus={handleKeyEvent}
								required
							/>
							<button
								type="button"
								className="login-password-toggle"
								aria-label={showPassword ? "Hide password" : "Show password"}
								onClick={() => setShowPassword((isVisible) => !isVisible)}
							>
								<i
									className={showPassword ? "pi pi-eye-slash" : "pi pi-eye"}
									aria-hidden="true"
								/>
							</button>
						</div>

						{/* Caps Lock warning */}
						{capsLock && !showPassword && (
							<p className="login-capslock-warn" role="alert">
								<i className="pi pi-exclamation-circle" /> Caps Lock is ON
							</p>
						)}

						<div className="login-forgot-row">
							<Link to="/reset-password" className="login-forgot-link">
								Forgot Password?
							</Link>
						</div>

						{errorMessage && (
							<p className="login-error" role="alert">
								{errorMessage}
							</p>
						)}

						<button
							id="btnLogin"
							className="login-submit"
							type="submit"
							disabled={isLoading || (expiryChecked && !!expiryWarning)}
						>
							<span>{isLoading ? "Signing in" : "Login"}</span>
							<i
								className={isLoading ? "pi pi-spin pi-spinner" : "pi pi-arrow-right"}
								aria-hidden="true"
							/>
						</button>
					</form>
				</section>
			</div>

			{/* ── Site Visit Counter (bottom-centre) ── */}
			{siteVisits !== null && (
				<div className="login-visit-counter" aria-label="Site visit counter">
					<i className="pi pi-eye" aria-hidden="true" />
					<span className="login-visit-counter__num">
						{(displayedVisits ?? siteVisits).toLocaleString("en-IN")}
					</span>
					<span>Site Visits</span>
				</div>
			)}
		</main>
	);
}

export default LoginApp;
