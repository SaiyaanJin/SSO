import { render, screen } from "@testing-library/react";
import EmployeeChip from "../EmployeeChip";

test("renders the employee's permanently assigned color and initials consistently", () => {
	const { rerender } = render(<EmployeeChip name="Tapobrata Paul" color="#0369a1" />);
	const avatar = screen.getByText("TP");
	expect(avatar).toHaveStyle({ "--lv-chip-color": "#0369a1" });
	expect(screen.getByText("Tapobrata Paul")).toBeInTheDocument();

	// Re-rendering (e.g. calendar vs. approval queue vs. history table) with the
	// same color prop must keep producing the same visual identity.
	rerender(<EmployeeChip name="Tapobrata Paul" color="#0369a1" />);
	expect(screen.getByText("TP")).toHaveStyle({ "--lv-chip-color": "#0369a1" });
});
