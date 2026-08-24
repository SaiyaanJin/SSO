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
				: "Something went wrong. Please try again in a moment.");
		const wrapped = new Error(message);
		wrapped.status = status;
		wrapped.fields = err?.response?.data?.fields || null;
		wrapped.conflicts = err?.response?.data?.conflicts || null;
		wrapped.suggestions = err?.response?.data?.suggestions || null;
		throw wrapped;
	});
}

export const conferenceApi = {
	getRooms: () =>
		unwrap(axios.get(`${SSO_API}/conference/rooms`, { headers: authHeaders() })),

	getDepartments: () =>
		unwrap(axios.get(`${SSO_API}/conference/departments`, { headers: authHeaders() })),

	searchEmployees: (params) =>
		unwrap(axios.get(`${SSO_API}/conference/employees`, { headers: authHeaders(), params })),

	getDashboard: () =>
		unwrap(axios.get(`${SSO_API}/conference/dashboard`, { headers: authHeaders() })),

	listBookings: (params) =>
		unwrap(axios.get(`${SSO_API}/conference/bookings`, { headers: authHeaders(), params })),

	getBooking: (id) =>
		unwrap(axios.get(`${SSO_API}/conference/bookings/${id}`, { headers: authHeaders() })),

	getAvailability: (params) =>
		unwrap(axios.get(`${SSO_API}/conference/availability`, { headers: authHeaders(), params })),

	createBooking: (payload) =>
		unwrap(axios.post(`${SSO_API}/conference/bookings`, payload, { headers: authHeaders() })),

	updateBooking: (id, payload) =>
		unwrap(axios.put(`${SSO_API}/conference/bookings/${id}`, payload, { headers: authHeaders() })),

	cancelBooking: (id, payload) =>
		unwrap(axios.delete(`${SSO_API}/conference/bookings/${id}`, { headers: authHeaders(), data: payload })),

	resendNotification: (id) =>
		unwrap(axios.post(`${SSO_API}/conference/bookings/${id}/notify`, {}, { headers: authHeaders() })),
};
