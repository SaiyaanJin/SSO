import { render, screen } from "@testing-library/react";
import StatusBadge from "../StatusBadge";

test("renders the approved status with the approved tone class, distinct from other statuses", () => {
	render(<StatusBadge status="APPROVED" />);
	const badge = screen.getByText("Approved");
	expect(badge).toHaveClass("lv-pill--approved");
});

test("renders pending and rejected statuses with distinct tone classes", () => {
	const { rerender } = render(<StatusBadge status="PENDING_REPORTING_OFFICER" />);
	expect(screen.getByText(/Pending/)).toHaveClass("lv-pill--pending");

	rerender(<StatusBadge status="REJECTED_BY_HOD" />);
	expect(screen.getByText(/Rejected/)).toHaveClass("lv-pill--rejected");

	rerender(<StatusBadge status="WITHDRAWN" />);
	expect(screen.getByText("Withdrawn")).toHaveClass("lv-pill--neutral");
});
