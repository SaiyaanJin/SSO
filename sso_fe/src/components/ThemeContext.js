import React, { createContext, useContext } from "react";

export const ThemeContext = createContext({ theme: "light", toggleTheme: () => {} });

export const useTheme = () => useContext(ThemeContext);

/** Sun/moon toggle wired to the portal-wide theme. Styling comes from `className`. */
export function ThemeToggle({ className = "" }) {
	const { theme, toggleTheme } = useTheme();
	const next = theme === "light" ? "dark" : "light";

	return (
		<button
			type="button"
			className={className}
			aria-label={`Switch to ${next} theme`}
			title={`Switch to ${next} theme`}
			onClick={toggleTheme}
		>
			<i className={theme === "light" ? "pi pi-moon" : "pi pi-sun"} aria-hidden="true" />
		</button>
	);
}
