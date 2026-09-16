import { render, screen } from "@testing-library/react";
import PriorityBadge from "../PriorityBadge";
import { computeLeavePriorities, getLeavePriority } from "../utils";

test("renders priority badge with P1 High Priority for 1st applicant when multiple exist", () => {
	render(<PriorityBadge rank={1} totalCompeting={2} />);
	expect(screen.getByText(/P1 · High Priority/)).toBeInTheDocument();
});

test("renders P2 badge for 2nd applicant", () => {
	render(<PriorityBadge rank={2} totalCompeting={3} />);
	expect(screen.getByText(/P2 · 2nd Applied/)).toBeInTheDocument();
});

test("computes priority rank correctly based on submission timestamp for overlapping dates", () => {
	const apps = [
		{ id: 101, from_date: "2026-10-10", to_date: "2026-10-12", submitted_at: "2026-09-15 09:00:00", status: "APPROVED" },
		{ id: 102, from_date: "2026-10-11", to_date: "2026-10-13", submitted_at: "2026-09-15 09:30:00", status: "PENDING_REPORTING_OFFICER" },
	];

	const prioMap = computeLeavePriorities(apps);

	expect(prioMap[101].priorityRank).toBe(1);
	expect(prioMap[101].totalCompeting).toBe(2);

	expect(prioMap[102].priorityRank).toBe(2);
	expect(prioMap[102].totalCompeting).toBe(2);
});
