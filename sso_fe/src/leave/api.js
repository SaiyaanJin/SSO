import axios from "axios";

export const SSO_API = "https://sso.erldc.in:5000";

function authHeaders() {
	return { Token: localStorage.getItem("token") || "" };
}

function unwrap(promise) {
	return promise.then((res) => res.data).catch((err) => {
		const status = err?.response?.status;
		const message =
			err?.response?.data?.error ||
			(status === 401
				? "Your session has expired. Please sign in again."
				: status === 403
				? "You do not have access to this Leave Management area."
				: "Something went wrong. Please try again in a moment.");
		const wrapped = new Error(message);
		wrapped.status = status;
		wrapped.fields = err?.response?.data?.fields || null;
		wrapped.conflicts = err?.response?.data?.conflicts || null;
		throw wrapped;
	});
}

export const leaveApi = {
	getMe: () => unwrap(axios.get(`${SSO_API}/leave/me`, { headers: authHeaders() })),
	getEmployees: () => unwrap(axios.get(`${SSO_API}/leave/employees`, { headers: authHeaders() })),
	getLeaveTypes: () => unwrap(axios.get(`${SSO_API}/leave/leave-types`, { headers: authHeaders() })),
	createLeaveType: (payload) => unwrap(axios.post(`${SSO_API}/leave/leave-types`, payload, { headers: authHeaders() })),
	updateLeaveType: (id, payload) => unwrap(axios.put(`${SSO_API}/leave/leave-types/${id}`, payload, { headers: authHeaders() })),

	getHolidays: () => unwrap(axios.get(`${SSO_API}/leave/holidays`, { headers: authHeaders() })),
	createHoliday: (payload) => unwrap(axios.post(`${SSO_API}/leave/holidays`, payload, { headers: authHeaders() })),
	updateHoliday: (id, payload) => unwrap(axios.put(`${SSO_API}/leave/holidays/${id}`, payload, { headers: authHeaders() })),

	getConfig: () => unwrap(axios.get(`${SSO_API}/leave/config`, { headers: authHeaders() })),
	updateConfig: (payload) => unwrap(axios.put(`${SSO_API}/leave/config`, payload, { headers: authHeaders() })),

	getHierarchy: () => unwrap(axios.get(`${SSO_API}/leave/hierarchy`, { headers: authHeaders() })),
	updateHierarchy: (employeeId, payload) =>
		unwrap(axios.put(`${SSO_API}/leave/hierarchy/${employeeId}`, payload, { headers: authHeaders() })),

	calculateDays: (payload) => unwrap(axios.post(`${SSO_API}/leave/calculate-days`, payload, { headers: authHeaders() })),

	createApplication: (payload) => unwrap(axios.post(`${SSO_API}/leave/applications`, payload, { headers: authHeaders() })),
	listApplications: (params) => unwrap(axios.get(`${SSO_API}/leave/applications`, { headers: authHeaders(), params })),
	getApplication: (id) => unwrap(axios.get(`${SSO_API}/leave/applications/${id}`, { headers: authHeaders() })),
	updateApplication: (id, payload) => unwrap(axios.put(`${SSO_API}/leave/applications/${id}`, payload, { headers: authHeaders() })),
	withdrawApplication: (id, payload) => unwrap(axios.post(`${SSO_API}/leave/applications/${id}/withdraw`, payload || {}, { headers: authHeaders() })),
	approveApplication: (id, payload) => unwrap(axios.post(`${SSO_API}/leave/applications/${id}/approve`, payload || {}, { headers: authHeaders() })),
	rejectApplication: (id, payload) => unwrap(axios.post(`${SSO_API}/leave/applications/${id}/reject`, payload || {}, { headers: authHeaders() })),
	returnApplication: (id, payload) => unwrap(axios.post(`${SSO_API}/leave/applications/${id}/return`, payload || {}, { headers: authHeaders() })),

	uploadAttachment: (id, file) => {
		const form = new FormData();
		form.append("file", file);
		return unwrap(axios.post(`${SSO_API}/leave/applications/${id}/attachments`, form, { headers: authHeaders() }));
	},
	attachmentUrl: (appId, attachmentId) => `${SSO_API}/leave/applications/${appId}/attachments/${attachmentId}`,
	downloadAttachment: (appId, attachmentId) =>
		axios.get(`${SSO_API}/leave/applications/${appId}/attachments/${attachmentId}`, {
			headers: authHeaders(),
			responseType: "blob",
		}),

	getCalendar: (params) => unwrap(axios.get(`${SSO_API}/leave/calendar`, { headers: authHeaders(), params })),
	getToday: () => unwrap(axios.get(`${SSO_API}/leave/today`, { headers: authHeaders() })),
	getTeamAvailability: () => unwrap(axios.get(`${SSO_API}/leave/team-availability`, { headers: authHeaders() })),

	getDashboard: () => unwrap(axios.get(`${SSO_API}/leave/dashboard`, { headers: authHeaders() })),
	getPendingApprovals: () => unwrap(axios.get(`${SSO_API}/leave/pending-approvals`, { headers: authHeaders() })),
	getHistory: (params) => unwrap(axios.get(`${SSO_API}/leave/history`, { headers: authHeaders(), params })),
	exportHistoryCsv: () => unwrap(axios.get(`${SSO_API}/leave/export`, { headers: authHeaders(), responseType: "blob" })),

	getMonthlyReport: (params) => unwrap(axios.get(`${SSO_API}/leave/reports/monthly`, { headers: authHeaders(), params })),
	getDepartmentReport: (params) => unwrap(axios.get(`${SSO_API}/leave/reports/department`, { headers: authHeaders(), params })),
	getPendingReport: () => unwrap(axios.get(`${SSO_API}/leave/reports/pending`, { headers: authHeaders() })),

	getNotifications: () => unwrap(axios.get(`${SSO_API}/leave/notifications`, { headers: authHeaders() })),
	markNotificationRead: (id) => unwrap(axios.post(`${SSO_API}/leave/notifications/${id}/read`, {}, { headers: authHeaders() })),
	markAllNotificationsRead: () => unwrap(axios.post(`${SSO_API}/leave/notifications/read-all`, {}, { headers: authHeaders() })),

	authHeaders,
};
