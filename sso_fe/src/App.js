import * as React from "react";
import { Routes, Route, useLocation, useNavigate } from "react-router-dom";
import LoginApp from "./LoginPage.js";
import Dashboard from "./Dashboard.js";
import ResetPassword from "./ResetPassword.js";
import AdminConsole from "./AdminConsole.js";
import ConferenceBookingPage from "./conference/ConferenceBookingPage.js";
import CircularsPage from "./CircularsPage.js";
import LeavePage from "./leave/LeavePage.js";
import HolidaysPage from "./leave/HolidaysPage.js";
import { ThemeContext, ThemeToggle } from "./components/ThemeContext.js";
import { keepSessionAlive, restoreSession } from "./session.js";
import "./App.css";

/* Pages that render the theme toggle inside their own header */
const PAGES_WITH_OWN_TOGGLE = ["/dashboard", "/"];

export default function App() {
	const location = useLocation();
	const [theme, setTheme] = React.useState(() => {
		return localStorage.getItem("sso-theme") || "light";
	});

	// Pages read the token as they open, so a lapsed one is renewed first
	const [sessionReady, setSessionReady] = React.useState(false);
	const navigate = useNavigate();
	const navigateRef = React.useRef(navigate);
	navigateRef.current = navigate;
	const pathRef = React.useRef(location.pathname);
	pathRef.current = location.pathname;

	React.useEffect(() => {
		restoreSession().finally(() => setSessionReady(true));
		return keepSessionAlive(() => {
			if (!["/", "/reset-password"].includes(pathRef.current)) navigateRef.current("/");
		});
	}, []);

	React.useEffect(() => {
		document.documentElement.dataset.theme = theme;
		localStorage.setItem("sso-theme", theme);
	}, [theme]);

	const themeValue = React.useMemo(
		() => ({
			theme,
			toggleTheme: () => setTheme((current) => (current === "light" ? "dark" : "light")),
		}),
		[theme]
	);

	const showFloatingToggle = !PAGES_WITH_OWN_TOGGLE.includes(location.pathname);

	return (
		<ThemeContext.Provider value={themeValue}>
			<div className="App" data-theme={theme}>
				{showFloatingToggle && <ThemeToggle className="theme-toggle" />}
				<div className="route-stage" key={location.pathname.split("/")[1] || "login"}>
					{sessionReady && <Routes>
						<Route path="/" element={<LoginApp />} />
						<Route path="dashboard" element={<Dashboard />} />
						<Route path="reset-password" element={<ResetPassword />} />
						<Route path="admin" element={<AdminConsole />} />
						<Route path="conference-rooms" element={<ConferenceBookingPage />} />
						<Route path="circulars" element={<CircularsPage />} />
						<Route path="leave/*" element={<LeavePage />} />
						<Route path="holidays" element={<HolidaysPage />} />
					</Routes>}
				</div>
			</div>
		</ThemeContext.Provider>
	);
}
