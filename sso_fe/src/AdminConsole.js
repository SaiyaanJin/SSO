import React, { useState, useEffect, useCallback, useRef } from "react";
import { flushSync } from "react-dom";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import { jwtDecode as jwt_decode } from "jwt-decode";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InstallerState, InstallRequests, StepUpDialog, approveFileStep } from "./SoftwareApproval";
import { InputText } from "primereact/inputtext";
import { Dropdown } from "primereact/dropdown";
import { Menu } from "primereact/menu";
import { Toast } from "primereact/toast";
import { FilterMatchMode } from "primereact/api";
import GILogo from "./staticFiles/GILogo.png";
import NightSky from "./components/NightSky.js";
import { signOut } from "./session.js";
import "./AdminConsole.css";
import "./actionMenu.css";
import { DEVICE_TYPES, getDeviceType } from "./deviceType";

const API_BASE = "https://sso.erldc.in:5000";

// User workstations live in 10.3.101.51 – 10.3.101.254. Everything else
// (servers, SCADA/critical PCs) is "critical" and should be handled with care.
const USER_PC_SUBNET = "10.3.101.";
const USER_PC_HOST_MIN = 51;
const USER_PC_HOST_MAX = 254;
const isUserPcIp = (ip) => {
	if (!ip || !ip.startsWith(USER_PC_SUBNET)) return false;
	const host = Number(ip.slice(USER_PC_SUBNET.length));
	return Number.isInteger(host) && host >= USER_PC_HOST_MIN && host <= USER_PC_HOST_MAX;
};

const DEPARTMENTS = [
	{ label: "Information Technology (IT)", value: "IT" },
	{ label: "Market Operation (MO)",        value: "MO" },
	{ label: "System Operation (SO)",        value: "SO" },
	{ label: "Control Room (CR)",            value: "CR" },
	{ label: "SCADA",                        value: "SCADA" },
	{ label: "Contracts & Services (CS)",    value: "CS" },
	{ label: "Technical Services (TS)",      value: "TS" },
	{ label: "Human Resource (HR)",          value: "HR" },
	{ label: "Communication",               value: "COMMUNICATION" },
	{ label: "Finance & Accounts (F&A)",    value: "F&A" },
];

const EMPTY_FORM = { username: "", name: "", department: "", email: "", phone: "", title: "", description: "", password: "" };

export default function AdminConsole() {
	const navigate = useNavigate();
	const [users, setUsers] = useState([]);
	const [loading, setLoading] = useState(true);
	const [globalFilterValue, setGlobalFilterValue] = useState("");
	const [filters, setFilters] = useState({ global: { value: null, matchMode: FilterMatchMode.CONTAINS } });

	// Dialog visibility
	const [userDialog,         setUserDialog]         = useState(false);
	const [pwdDialog,          setPwdDialog]          = useState(false);
	const [delDialog,          setDelDialog]          = useState(false);
	const [unlockDialog,       setUnlockDialog]       = useState(false);
	const [detailDialog,       setDetailDialog]       = useState(false);
	const [forceChangeDialog,  setForceChangeDialog]  = useState(false);
	const [sendOtpDialog,      setSendOtpDialog]      = useState(false);

	const [selectedUser, setSelectedUser] = useState(null);
	const [formData, setFormData]         = useState(EMPTY_FORM);
	const [isEdit, setIsEdit]             = useState(false);
	const [submitting, setSubmitting]     = useState(false);

	// New feature state
	const [quickFilter,   setQuickFilter]   = useState("all");
	const [deptFilter,    setDeptFilter]    = useState(null);
	const [detailData,    setDetailData]    = useState(null);
	const [detailLoading, setDetailLoading] = useState(false);
	const [otpResult,     setOtpResult]     = useState(null);
	const [lastRefresh,   setLastRefresh]   = useState(null); // Date object
	const [copiedId,      setCopiedId]      = useState(null); // tracks which cell just copied

	// Tab state: 'users' | 'computers' | 'sessions'
	const [activeTab,             setActiveTab]             = useState("users");
	const [computerDelDialog,     setComputerDelDialog]     = useState(false);
	const [computerDetailDialog,  setComputerDetailDialog]  = useState(false);
	const [computerDetailData,    setComputerDetailData]    = useState(null);

	// Bulk operations
	const [selectedRows,          setSelectedRows]          = useState([]);
	const [bulkResultDialog,      setBulkResultDialog]      = useState(false);
	const [bulkResult,            setBulkResult]            = useState(null);

	// Group management
	const [groupDialog,           setGroupDialog]           = useState(false);
	const [allGroups,             setAllGroups]             = useState([]);
	const [groupsLoading,         setGroupsLoading]         = useState(false);
	const [groupSearchVal,        setGroupSearchVal]        = useState("");
	const [groupActionLoading,    setGroupActionLoading]    = useState(false);

	// Password-never-expires toggle
	const [pwdExpiryDialog,       setPwdExpiryDialog]       = useState(false);
	const [pwdExpiryTarget,       setPwdExpiryTarget]       = useState(null); // the user object

	// Account expiry date
	const [acctExpiryDialog,      setAcctExpiryDialog]      = useState(false);
	const [acctExpiryDate,        setAcctExpiryDate]        = useState("");
	const [acctExpiryLoading,     setAcctExpiryLoading]     = useState(false);

	// Computer: machine-account reset
	const [computerResetDialog,   setComputerResetDialog]   = useState(false);

	// Computer: move OU
	const [computerMoveDialog,    setComputerMoveDialog]    = useState(false);
	const [computerMoveOu,        setComputerMoveOu]        = useState("");

	// Computer: edit (description / location)
	const [computerEditDialog,    setComputerEditDialog]    = useState(false);
	const [computerEditDesc,      setComputerEditDesc]      = useState("");
	const [computerEditLocation,  setComputerEditLocation]  = useState("");

	// Active sessions
	const [sessions,              setSessions]              = useState([]);
	const [sessionsLoading,       setSessionsLoading]       = useState(false);
	const [kickDialog,            setKickDialog]            = useState(false);
	const [kickTarget,            setKickTarget]            = useState(null);

	// Remote shutdown / restart
	const [shutdownDialog,        setShutdownDialog]        = useState(false);
	const [shutdownTarget,        setShutdownTarget]        = useState(null);
	const [shutdownType,          setShutdownType]          = useState("shutdown"); // "shutdown" | "restart"
	const [shutdownDelay,         setShutdownDelay]         = useState(30);
	const [shutdownMessage,       setShutdownMessage]       = useState("");
	const [shutdownForce,         setShutdownForce]         = useState(true);
	const [shutdownConfirmText,   setShutdownConfirmText]   = useState("");
	const [shutdownResultDialog,  setShutdownResultDialog]  = useState(false);
	const [shutdownResult,        setShutdownResult]        = useState(null);
	const [selectedComputers,     setSelectedComputers]     = useState([]);

	const [deviceTypeFilter,      setDeviceTypeFilter]      = useState(null);

	// Computer IP addresses — DNS-resolved on demand, cached until Refresh is clicked
	const [computerIps,           setComputerIps]           = useState({}); // Emp_id -> ip | null
	const [ipsLoading,            setIpsLoading]            = useState(false);
	const [ipsResolvedAt,         setIpsResolvedAt]         = useState(null);
	const [computerStatus,        setComputerStatus]        = useState({}); // Emp_id -> { Online, User, Monitored, Error }
	const [statusLoading,         setStatusLoading]         = useState(false);
	const [statusCheckedAt,       setStatusCheckedAt]       = useState(null);

	// Software Repository
	// Shared printers published in Active Directory (read-only)
	const [printers,              setPrinters]              = useState([]);
	const [printersLoading,       setPrintersLoading]       = useState(false);
	const [printersError,         setPrintersError]         = useState(null);
	const [printersOpen,          setPrintersOpen]          = useState(false);

	const [softwareRepoFiles,     setSoftwareRepoFiles]     = useState([]);
	const [softwareRepoLoading,   setSoftwareRepoLoading]   = useState(false);
	const [softwareRepoOpen,      setSoftwareRepoOpen]      = useState(false);
	const [uploadingFile,         setUploadingFile]         = useState(false);

	// Install Software Dialog
	const [installSoftwareDialog, setInstallSoftwareDialog] = useState(false);
	const [installTarget,         setInstallTarget]         = useState(null);   // single computer or null for bulk
	const [installFilename,       setInstallFilename]       = useState("");
	const [installSilentArgs,     setInstallSilentArgs]     = useState("");
	const [installBulkMode,       setInstallBulkMode]       = useState(false);
	const [installReason,         setInstallReason]         = useState("");
	const [installRequests,       setInstallRequests]       = useState([]);
	const [installMe,             setInstallMe]             = useState(null);   // { id, approver }
	const [installReqLoading,     setInstallReqLoading]     = useState(false);
	const [installReqError,       setInstallReqError]       = useState("");
	const [stepUp,                setStepUp]                = useState(null);   // step waiting for password + code
	const [installResultDialog,   setInstallResultDialog]   = useState(false);
	const [installResult,         setInstallResult]         = useState(null);

	// Scan Updates Dialog
	const [scanUpdatesDialog,     setScanUpdatesDialog]     = useState(false);
	const [scanTarget,            setScanTarget]            = useState(null);
	const [scanResults,           setScanResults]           = useState([]);
	const [scanLoading,           setScanLoading]           = useState(false);
	const [scanError,             setScanError]             = useState("");
	const [selectedKBs,           setSelectedKBs]           = useState([]);
	const [installUpdatesLoading, setInstallUpdatesLoading] = useState(false);

	// Installed Software Dialog
	const [installedSwDialog,     setInstalledSwDialog]     = useState(false);
	const [installedSwTarget,     setInstalledSwTarget]     = useState(null);
	const [installedSwList,       setInstalledSwList]       = useState([]);
	const [installedSwLoading,    setInstalledSwLoading]    = useState(false);
	const [installedSwError,      setInstalledSwError]      = useState("");
	const [installedSwSearch,     setInstalledSwSearch]     = useState("");
	const [installedSwScope,      setInstalledSwScope]      = useState("All");
	const [installedSwShowSystem, setInstalledSwShowSystem] = useState(false);
	const [installedSwExpanded,   setInstalledSwExpanded]   = useState(null);
	const [installedSwExporting,  setInstalledSwExporting]  = useState("");
	const installedSwPcRef = useRef(null); // PC whose list is on screen

	// Uninstall one program from the PC shown in the Installed Software dialog
	const [uninstallItem,         setUninstallItem]         = useState(null);   // { computer, program }
	const [uninstallArgs,         setUninstallArgs]         = useState("");
	const [uninstallError,        setUninstallError]        = useState("");
	const [uninstallNeedsArgs,    setUninstallNeedsArgs]    = useState(false);
	const [uninstalling,          setUninstalling]          = useState(false);

	// Update History Dialog
	const [updateHistoryDialog,   setUpdateHistoryDialog]   = useState(false);
	const [updateHistoryTarget,   setUpdateHistoryTarget]   = useState(null);
	const [updateHistoryList,     setUpdateHistoryList]     = useState([]);
	const [updateHistoryLoading,  setUpdateHistoryLoading]  = useState(false);
	const [updateHistoryError,    setUpdateHistoryError]    = useState("");

	const toastRef = useRef(null);

	// Helper: show toast instead of alert()
	const toast = useCallback((severity, summary, detail) => {
		toastRef.current?.show({ severity, summary, detail, life: 4000 });
	}, []);

	// Helper: copy text to clipboard with visual feedback
	const copyToClipboard = (text, id) => {
		navigator.clipboard?.writeText(text).then(() => {
			setCopiedId(id);
			setTimeout(() => setCopiedId(null), 1800);
			toast("success", "Copied!", `"${text}" copied to clipboard`);
		});
	};

	// ── Auth guard ──────────────────────────────────────────────────────
	useEffect(() => {
		const token = localStorage.getItem("token");
		if (!token) { navigate("/"); return; }
		try {
			const decoded = jwt_decode(token);
			if (!decoded.Login || decoded.Department !== "Information Technology (IT)") {
				navigate("/dashboard");
			}
		} catch { navigate("/"); }
	}, [navigate]);

	// ── Data ────────────────────────────────────────────────────────────
	const getHeaders = useCallback(() => ({
		headers: { Token: localStorage.getItem("token") }
	}), []);

	// Long remote operations run as background jobs on the server; poll until
	// done so no request outlives the browser or gateway timeout. Failures are
	// thrown in the shape of an axios error.
	const runRemoteJob = useCallback(async (path, body) => {
		const started = await axios.post(`${API_BASE}${path}?async=1`, body, getHeaders());
		const jobId = started.data?.job_id;
		if (!jobId) return started.data;
		let misses = 0;
		for (;;) {
			await new Promise((resolve) => setTimeout(resolve, 3000));
			let job;
			try {
				job = (await axios.get(`${API_BASE}/admin/jobs/${jobId}`, getHeaders())).data;
				misses = 0;
			} catch (err) {
				const gatewayError = !err.response || err.response.status >= 502;
				if (gatewayError && ++misses < 10) continue;
				throw err;
			}
			if (job.status !== "done") continue;
			if (job.http_status >= 400) {
				const err = new Error(job.result?.error || "Operation failed");
				err.response = { status: job.http_status, data: job.result };
				throw err;
			}
			return job.result;
		}
	}, [getHeaders]);

	const fetchUsers = useCallback(async () => {
		setLoading(true);
		try {
			const res = await axios.get(`${API_BASE}/admin/users`, getHeaders());
			setUsers(res.data);
			setLastRefresh(new Date());
		} catch (err) {
			if (err.response?.status === 401 || err.response?.status === 403) {
				navigate("/dashboard");
			} else {
				toast("error", "Load Failed", "Could not fetch user list. Check network or backend.");
			}
		} finally {
			setLoading(false);
		}
	}, [getHeaders, navigate, toast]);

	useEffect(() => { fetchUsers(); }, [fetchUsers]);

	// Resolve computer IP addresses once on load; afterwards only the Refresh button re-fetches.
	const fetchComputerIps = useCallback(async () => {
		setIpsLoading(true);
		try {
			const res = await axios.get(`${API_BASE}/admin/computers/ip-addresses`, getHeaders());
			const map = {};
			(res.data.computers || []).forEach(c => { map[c.Emp_id] = c.IP; });
			setComputerIps(map);
			setIpsResolvedAt(new Date());
		} catch (err) {
			if (err.response?.status === 401 || err.response?.status === 403) {
				navigate("/dashboard");
			} else {
				toast("error", "IP Refresh Failed", err.response?.data?.error || "Could not resolve computer IP addresses.");
			}
		} finally {
			setIpsLoading(false);
		}
	}, [getHeaders, navigate, toast]);

	useEffect(() => { fetchComputerIps(); }, [fetchComputerIps]);

	// Online state of every computer, and who is signed in to user PCs. The
	// backend only pings servers and critical PCs, nothing more. On load we only read the last saved result;
	// PCs are probed again only when "Refresh Status" is clicked (force=true).
	const fetchComputerStatus = useCallback(async (force = false) => {
		setStatusLoading(true);
		try {
			const res = await axios.get(`${API_BASE}/admin/computers/status${force ? "?refresh=1" : ""}`, getHeaders());
			const map = {};
			(res.data.computers || []).forEach(c => { map[c.Emp_id] = c; });
			setComputerStatus(map);
			setStatusCheckedAt(res.data.checked_at ? new Date(res.data.checked_at) : null);
			if (force) toast("success", "Status Refreshed", (() => {
				const on = (res.data.computers || []).filter(c => c.Online);
				const servers = on.filter(c => c.PingOnly).length;
				return `${on.length - servers} user PCs and ${servers} servers / critical PCs online`;
			})());
		} catch (err) {
			if (err.response?.status === 401 || err.response?.status === 403) {
				navigate("/dashboard");
			} else {
				toast("error", "Status Refresh Failed", err.response?.data?.error || "Could not query computer status.");
			}
		} finally {
			setStatusLoading(false);
		}
	}, [getHeaders, navigate, toast]);

	useEffect(() => { fetchComputerStatus(); }, [fetchComputerStatus]);

	// ── Filter ──────────────────────────────────────────────────────────
	const onGlobalFilterChange = (e) => {
		const value = e.target.value;
		setFilters(f => ({ ...f, global: { value, matchMode: FilterMatchMode.CONTAINS } }));
		setGlobalFilterValue(value);
	};

	// Split raw users list into user accounts and computer accounts
	const userAccounts     = users.filter(u => u.ObjectType !== "computer");
	const computerAccounts = users
		.filter(u => u.ObjectType === "computer")
		.map(c => {
			const st = computerStatus[c.Emp_id];
			const device = getDeviceType({ ...c, Hardware: st?.Hardware });
			return {
				...c,
				Device: device,
				DeviceType: device.label,
				IP: computerIps[c.Emp_id],
				Online: st ? st.Online : undefined,          // true | false | null (unknown) | undefined (not loaded)
				Monitored: st ? st.Monitored : undefined,
				PingOnly: !!st?.PingOnly,                    // server / critical PC: pinged, never logged on to
				StatusError: st ? st.Error : null,
				LoggedOnUser: st ? st.User : null,
			};
		});

	// Filtered user list based on quick-filter pill + dept dropdown
	const filteredUsers = userAccounts.filter(u => {
		if (deptFilter && u.Department !== deptFilter) return false;
		switch (quickFilter) {
			case "active":   return u.Status === "Active";
			case "disabled": return u.Status === "Disabled";
			case "locked":   return u.Locked;
			case "expiring": return u.PwdExpiry !== null && u.PwdExpiry !== undefined && u.PwdExpiry > 0 && u.PwdExpiry <= 7;
			case "expired":  return u.PwdExpiry === 0;
			default:         return true;
		}
	});

	// ── Computer search ─────────────────────────────────────────────────
	// Searches the text actually rendered in every visible column (plus the raw
	// values behind it). Supports plain substrings (case-insensitive), regular
	// expressions (bare, e.g. ^10\.3\.101\.(5|6)\d$, or /pattern/flags), and
	// multiple whitespace-separated terms (every term must match some column).
	const userNameById = new Map(userAccounts.map(u => [(u.Emp_id || "").toLowerCase(), u.Name]));

	const computerSearchFields = (c) => {
		const name = c.Name || "";
		let online;
		if (c.Online === undefined)       online = statusLoading ? "Checking… Not checked" : "Not checked";
		else if (c.Monitored === false)   online = "Not checked";
		else if (c.Online === null)       online = "Unknown";
		else if (c.PingOnly && !c.Online) online = "No reply Offline";
		else                              online = c.Online ? "Online" : "Offline";

		let signedIn = [];
		if (!c.Online || c.PingOnly)      signedIn = ["—"];
		else if (!c.LoggedOnUser)         signedIn = [c.StatusError || "No one signed in"];
		else signedIn = c.LoggedOnUser.split(", ").flatMap(id => {
			const nm = userNameById.get(id.toLowerCase());
			return nm ? [id, nm, `${nm} (${id})`] : [id];
		});

		return [
			name, name.replace(/\$$/, ""), c.Emp_id,                // Computer Name
			c.DeviceType, c.Device.detail,                           // Device Type
			c.DNSHostName || "—",                                    // DNS Hostname
			c.IP || (c.IP === null ? "Unresolved" : "—"),            // IP Address
			c.OS || "—", c.OSVersion, [c.OS, c.OSVersion].filter(Boolean).join(" "), // Operating System
			online,                                                  // Online
			...signedIn,                                             // Signed-in User
			c.Status, c.Locked ? "Locked" : "",                      // Status
		].filter(v => v !== undefined && v !== null && v !== "").map(String);
	};

	const buildMatcher = (term) => {
		const lower = term.toLowerCase();
		let re = null;
		const slash = term.match(/^\/(.+)\/([a-z]*)$/i);
		try {
			re = slash ? new RegExp(slash[1], slash[2].includes("i") ? slash[2] : slash[2] + "i")
			           : new RegExp(term, "i");
		} catch { re = null; }
		return (s) => s.toLowerCase().includes(lower) || (re ? re.test(s) : false);
	};

	const computerQuery = globalFilterValue.trim();
	const computerMatches = (() => {
		if (!computerQuery) return () => true;
		const whole = buildMatcher(computerQuery);
		const terms = computerQuery.split(/\s+/).filter(Boolean);
		const termMatchers = terms.length > 1 ? terms.map(buildMatcher) : null;
		return (c) => {
			const fields = computerSearchFields(c);
			if (fields.some(whole)) return true;
			return !!termMatchers && termMatchers.every(m => fields.some(m));
		};
	})();

	// Filtered computer list based on dept dropdown, quick-filter pill and search
	const filteredComputers = computerAccounts.filter(c => {
		if (deptFilter && c.Department !== deptFilter) return false;
		if (deviceTypeFilter && c.Device.key !== deviceTypeFilter) return false;
		if (!computerMatches(c)) return false;
		switch (quickFilter) {
			case "active":   return c.Status === "Active";
			case "disabled": return c.Status === "Disabled";
			case "userpcs":  return isUserPcIp(c.IP);
			case "online":   return c.Online === true;
			case "offline":  return c.Online === false;
			case "critical": return !!c.IP && !isUserPcIp(c.IP);
			case "criticalon":  return c.PingOnly && c.Online === true;
			case "criticaloff": return c.PingOnly && c.Online === false;
			default:         return true;
		}
	});

	// Only device types that actually occur are offered, with their counts
	const deviceTypeOptions = [
		{ label: "All Device Types", value: null },
		...Object.entries(DEVICE_TYPES)
			.map(([key, t]) => ({ label: t.label, value: key, count: computerAccounts.filter(c => c.Device.key === key).length }))
			.filter(o => o.count > 0)
			.map(o => ({ label: `${o.label} (${o.count})`, value: o.value })),
	];

	// ── Dialog helpers ──────────────────────────────────────────────────
	const hideAll = () => {
		setUserDialog(false); setPwdDialog(false); setDelDialog(false); setUnlockDialog(false);
		setDetailDialog(false); setForceChangeDialog(false); setSendOtpDialog(false);
		setComputerDelDialog(false); setComputerDetailDialog(false);
		setGroupDialog(false); setPwdExpiryDialog(false); setAcctExpiryDialog(false);
		setComputerResetDialog(false); setComputerMoveDialog(false);
		setComputerEditDialog(false); setComputerEditDesc(""); setComputerEditLocation("");
		setKickDialog(false); setBulkResultDialog(false);
		setShutdownDialog(false); setShutdownResultDialog(false);
		setShutdownTarget(null); setShutdownConfirmText(""); setShutdownMessage("");
		setShutdownType("shutdown"); setShutdownDelay(30); setShutdownForce(true);
		setSelectedUser(null); setFormData(EMPTY_FORM); setSubmitting(false);
		setOtpResult(null); setComputerDetailData(null); setPwdExpiryTarget(null);
		setAcctExpiryDate(""); setComputerMoveOu(""); setKickTarget(null);
	};

	const openNewUser = () => {
		setIsEdit(false); setFormData(EMPTY_FORM); setUserDialog(true);
	};

	const openEditUser = (user) => {
		setIsEdit(true); setSelectedUser(user);
		// Pre-populate department: match the user's displayed department name to a DEPARTMENTS value
		const deptEntry = DEPARTMENTS.find(d => d.label === user.Department);
		setFormData({
			...EMPTY_FORM,
			username: user.Emp_id,
			name: user.Name,
			email: user.Mail,
			phone: user.Mobile,
			department: deptEntry ? deptEntry.value : "",
		});
		setUserDialog(true);
	};

	const openResetPwd   = (user) => { setSelectedUser(user); setFormData(EMPTY_FORM); setPwdDialog(true); };
	const openDelDialog  = (user) => { setSelectedUser(user); setDelDialog(true); };
	const openUnlockDialog = (user) => { setSelectedUser(user); setUnlockDialog(true); };

	// ── API calls ────────────────────────────────────────────────────────
	const handleSaveUser = async () => {
		setSubmitting(true);
		try {
			if (isEdit) {
				await axios.put(`${API_BASE}/admin/users/${selectedUser.Emp_id}`, formData, getHeaders());
				toast("success", "User Updated", `${formData.name || selectedUser.Name} has been updated successfully.`);
			} else {
				await axios.post(`${API_BASE}/admin/users`, formData, getHeaders());
				toast("success", "User Created", `${formData.name} has been added to Active Directory.`);
			}
			hideAll(); fetchUsers();
		} catch (err) {
			toast("error", "Save Failed", err.response?.data?.error || err.message);
			setSubmitting(false);
		}
	};

	const handleDeleteUser = async () => {
		setSubmitting(true);
		const name = selectedUser.Name;
		try {
			await axios.delete(`${API_BASE}/admin/users/${selectedUser.Emp_id}`, getHeaders());
			toast("warn", "User Deleted", `${name} has been permanently removed from Active Directory.`);
			hideAll(); fetchUsers();
		} catch (err) {
			toast("error", "Delete Failed", err.response?.data?.error || err.message);
			setSubmitting(false);
		}
	};

	const handleResetPassword = async () => {
		setSubmitting(true);
		try {
			await axios.post(`${API_BASE}/admin/users/${selectedUser.Emp_id}/reset-password`, { password: formData.password }, getHeaders());
			toast("success", "Password Reset", `Password for ${selectedUser.Name} has been reset successfully.`);
			hideAll();
		} catch (err) {
			toast("error", "Reset Failed", err.response?.data?.error || err.message);
			setSubmitting(false);
		}
	};

	const toggleStatus = async (user) => {
		const enable = user.Status === "Disabled";
		try {
			await axios.post(`${API_BASE}/admin/users/${user.Emp_id}/toggle-status`, { enable }, getHeaders());
			toast("success", enable ? "Account Enabled" : "Account Disabled", `${user.Name} is now ${enable ? "active" : "disabled"}.`);
			fetchUsers();
		} catch (err) {
			toast("error", "Action Failed", err.response?.data?.error || err.message);
		}
	};

	const handleUnlockUser = async () => {
		setSubmitting(true);
		try {
			await axios.post(`${API_BASE}/admin/users/${selectedUser.Emp_id}/unlock`, {}, getHeaders());
			toast("success", "Account Unlocked", `${selectedUser.Name}'s account lockout has been cleared.`);
			hideAll(); fetchUsers();
		} catch (err) {
			toast("error", "Unlock Failed", err.response?.data?.error || err.message);
			setSubmitting(false);
		}
	};

	const openDetailPanel = async (user) => {
		setSelectedUser(user);
		setDetailData(null);
		setDetailDialog(true);
		setDetailLoading(true);
		try {
			const res = await axios.get(`${API_BASE}/admin/users/${user.Emp_id}/detail`, getHeaders());
			setDetailData(res.data);
		} catch (err) {
			setDetailData({ error: err.response?.data?.error || err.message });
		} finally {
			setDetailLoading(false);
		}
	};

	const handleForcePasswordChange = async () => {
		setSubmitting(true);
		try {
			await axios.post(`${API_BASE}/admin/users/${selectedUser.Emp_id}/force-password-change`, {}, getHeaders());
			toast("warn", "Force Change Set", `${selectedUser.Name} will be prompted to change their password at next login.`);
			hideAll(); fetchUsers();
		} catch (err) {
			toast("error", "Action Failed", err.response?.data?.error || err.message);
			setSubmitting(false);
		}
	};

	const handleSendResetOtp = async () => {
		setSubmitting(true);
		try {
			const res = await axios.post(`${API_BASE}/admin/users/${selectedUser.Emp_id}/send-reset-otp`, {}, getHeaders());
			setOtpResult(res.data);
			setSubmitting(false);
		} catch (err) {
			toast("error", "OTP Failed", err.response?.data?.error || err.message);
			setSubmitting(false);
		}
	};

	const handleExportCsv = async () => {
		toast("info", "Exporting…", "Preparing CSV, download will start shortly.");
		try {
			const res = await axios.get(`${API_BASE}/admin/export`, {
				...getHeaders(),
				responseType: "blob",   // tells axios to give us raw bytes, not parsed JSON
			});
			// Pull filename from Content-Disposition if present, otherwise use default
			const disposition = res.headers["content-disposition"] || "";
			const match = disposition.match(/filename="?([^"]+)"?/);
			const filename = match ? match[1] : `ERLDC_AD_Users_${new Date().toISOString().slice(0,10)}.csv`;

			const url = URL.createObjectURL(new Blob([res.data], { type: "text/csv" }));
			const a = document.createElement("a");
			a.href = url;
			a.download = filename;
			document.body.appendChild(a);
			a.click();
			document.body.removeChild(a);
			URL.revokeObjectURL(url);
			toast("success", "Export Complete", `Downloaded: ${filename}`);
		} catch (err) {
			// When axios gets a non-2xx with responseType:blob, parse the error body manually
			let msg = "Could not generate CSV. Please try again.";
			if (err.response?.data instanceof Blob) {
				try {
					const text = await err.response.data.text();
					const parsed = JSON.parse(text);
					msg = parsed.error || msg;
				} catch { /* ignore */ }
			} else {
				msg = err.response?.data?.error || err.message || msg;
			}
			toast("error", "Export Failed", msg);
		}
	};

	// ── New: fetch sessions for active-sessions tab ────────────────────────
	const fetchSessions = useCallback(async () => {
		setSessionsLoading(true);
		try {
			const res = await axios.get(`${API_BASE}/admin/active-sessions`, getHeaders());
			setSessions(res.data.sessions || []);
		} catch (err) {
			toast("error", "Sessions Error", err.response?.data?.error || err.message);
		} finally {
			setSessionsLoading(false);
		}
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	useEffect(() => {
		if (activeTab === "sessions") fetchSessions();
	}, [activeTab, fetchSessions]);

	// ── New: kick session ──────────────────────────────────────────
	const handleKickSession = async () => {
		if (!kickTarget) return;
		setSubmitting(true);
		try {
			await axios.post(`${API_BASE}/admin/active-sessions/${kickTarget.username}/kick`, {}, getHeaders());
			toast("warn", "Session Terminated", `${kickTarget.username} has been logged out.`);
			setKickDialog(false); setKickTarget(null);
			fetchSessions();
		} catch (err) {
			toast("error", "Failed", err.response?.data?.error || err.message);
		} finally {
			setSubmitting(false);
		}
	};

	// ── New: bulk operations ─────────────────────────────────────────
	const handleBulkAction = async (action) => {
		const usernames = selectedRows.map(u => u.Emp_id);
		if (!usernames.length) return;
		setSubmitting(true);
		try {
			const res = await axios.post(`${API_BASE}/admin/bulk`, { action, usernames }, getHeaders());
			setBulkResult({ action, ...res.data });
			setBulkResultDialog(true);
			setSelectedRows([]);
			fetchUsers();
		} catch (err) {
			toast("error", "Bulk Action Failed", err.response?.data?.error || err.message);
		} finally {
			setSubmitting(false);
		}
	};

	// ── New: group management ────────────────────────────────────────
	const openGroupDialog = async (user) => {
		setSelectedUser(user);
		setGroupDialog(true);
		setGroupsLoading(true);
		setGroupSearchVal("");
		try {
			const [groupsRes, detailRes] = await Promise.all([
				axios.get(`${API_BASE}/admin/groups`, getHeaders()),
				axios.get(`${API_BASE}/admin/users/${user.Emp_id}/detail`, getHeaders()),
			]);
			setAllGroups(groupsRes.data);
			// Update detailData with fresh groups info
			setDetailData(prev => ({ ...prev, Groups: detailRes.data.Groups || [] }));
			setSelectedUser(prev => ({ ...prev, _groups: detailRes.data.Groups || [] }));
		} catch (err) {
			toast("error", "Failed to load groups", err.response?.data?.error || err.message);
		} finally {
			setGroupsLoading(false);
		}
	};

	const handleAddToGroup = async (groupCn) => {
		if (!selectedUser) return;
		setGroupActionLoading(true);
		try {
			const res = await axios.post(
				`${API_BASE}/admin/users/${selectedUser.Emp_id}/groups`,
				{ group_cn: groupCn },
				getHeaders()
			);
			if (res.data.status === "already_member") {
				toast("info", "Already Member", res.data.message);
			} else {
				toast("success", "Group Added", res.data.message);
				setSelectedUser(prev => ({ ...prev, _groups: [...(prev._groups || []), groupCn] }));
			}
		} catch (err) {
			toast("error", "Failed", err.response?.data?.error || err.message);
		} finally {
			setGroupActionLoading(false);
		}
	};

	const handleRemoveFromGroup = async (groupCn) => {
		if (!selectedUser) return;
		setGroupActionLoading(true);
		try {
			await axios.delete(
				`${API_BASE}/admin/users/${selectedUser.Emp_id}/groups/${encodeURIComponent(groupCn)}`,
				getHeaders()
			);
			toast("success", "Removed from Group", `${selectedUser.Name} removed from ${groupCn}`);
			setSelectedUser(prev => ({ ...prev, _groups: (prev._groups || []).filter(g => g !== groupCn) }));
		} catch (err) {
			toast("error", "Failed", err.response?.data?.error || err.message);
		} finally {
			setGroupActionLoading(false);
		}
	};

	// ── New: password-never-expires toggle ───────────────────────────
	const handleTogglePwdExpiry = async (neverExpires) => {
		if (!pwdExpiryTarget) return;
		setSubmitting(true);
		try {
			await axios.post(
				`${API_BASE}/admin/users/${pwdExpiryTarget.Emp_id}/toggle-pwd-expiry`,
				{ never_expires: neverExpires },
				getHeaders()
			);
			toast("success", "Password Expiry Updated",
				neverExpires
					? `Password set to never expire for ${pwdExpiryTarget.Name}`
					: `Password will now follow domain policy for ${pwdExpiryTarget.Name}`
			);
			hideAll(); fetchUsers();
		} catch (err) {
			toast("error", "Failed", err.response?.data?.error || err.message);
		} finally {
			setSubmitting(false);
		}
	};

	// ── New: account expiry date ─────────────────────────────────────
	const openAcctExpiryDialog = async (user) => {
		setSelectedUser(user);
		setAcctExpiryLoading(true);
		setAcctExpiryDialog(true);
		setAcctExpiryDate("");
		try {
			const res = await axios.get(`${API_BASE}/admin/users/${user.Emp_id}/expiry-info`, getHeaders());
			setAcctExpiryDate(res.data.expires_on || "");
		} catch {
			setAcctExpiryDate("");
		} finally {
			setAcctExpiryLoading(false);
		}
	};

	const handleSetAcctExpiry = async () => {
		if (!selectedUser) return;
		setSubmitting(true);
		try {
			await axios.post(
				`${API_BASE}/admin/users/${selectedUser.Emp_id}/set-expiry`,
				{ expires_on: acctExpiryDate || null },
				getHeaders()
			);
			toast("success", "Account Expiry Set",
				acctExpiryDate ? `Account will expire on ${acctExpiryDate}` : "Account set to never expire"
			);
			hideAll(); fetchUsers();
		} catch (err) {
			toast("error", "Failed", err.response?.data?.error || err.message);
		} finally {
			setSubmitting(false);
		}
	};

	// ── New: computer machine-account reset ───────────────────────────
	const handleComputerReset = async () => {
		if (!selectedUser) return;
		setSubmitting(true);
		try {
			const res = await axios.post(
				`${API_BASE}/admin/computers/${selectedUser.Emp_id}/reset`,
				{},
				getHeaders()
			);
			toast("warn", "Machine Account Reset", res.data.message);
			hideAll();
		} catch (err) {
			toast("error", "Reset Failed", err.response?.data?.error || err.message);
		} finally {
			setSubmitting(false);
		}
	};

	// ── New: computer OU move ─────────────────────────────────────────
	const handleMoveComputer = async () => {
		if (!selectedUser || !computerMoveOu) return;
		setSubmitting(true);
		try {
			await axios.post(
				`${API_BASE}/admin/computers/${selectedUser.Emp_id}/move`,
				{ ou_code: computerMoveOu },
				getHeaders()
			);
			toast("success", "Computer Moved", `${selectedUser.Name} moved to OU: ${computerMoveOu}`);
			hideAll(); fetchUsers();
		} catch (err) {
			toast("error", "Move Failed", err.response?.data?.error || err.message);
		} finally {
			setSubmitting(false);
		}
	};

	// ── New: computer edit (description / location) ────────────────────
	const openEditComputer = (computer) => {
		setSelectedUser(computer);
		setComputerEditDesc(computer.Description || "");
		setComputerEditLocation(computer.Location || "");
		setComputerEditDialog(true);
	};

	const handleEditComputer = async () => {
		if (!selectedUser) return;
		setSubmitting(true);
		try {
			await axios.put(
				`${API_BASE}/admin/computers/${selectedUser.Emp_id}`,
				{ description: computerEditDesc, location: computerEditLocation },
				getHeaders()
			);
			toast("success", "Computer Updated", `${selectedUser.Name?.replace(/\$$/, "")} details saved.`);
			hideAll(); fetchUsers();
		} catch (err) {
			toast("error", "Update Failed", err.response?.data?.error || err.message);
		} finally {
			setSubmitting(false);
		}
	};


	// ── Printers ─────────────────────────────────────────────────────────
	const fetchPrinters = useCallback(async () => {
		setPrintersLoading(true);
		try {
			const res = await axios.get(`${API_BASE}/admin/printers`, getHeaders());
			setPrinters(res.data.printers || []);
			setPrintersError(null);
		} catch (err) {
			setPrintersError(err.response?.data?.error || "Could not load the printers list.");
		} finally {
			setPrintersLoading(false);
		}
	}, [getHeaders]);

	useEffect(() => { fetchPrinters(); }, [fetchPrinters]);

	// ── Remote Shutdown / Restart ─────────────────────────────────────
	// ── Software Repository ──────────────────────────────────────────────
	const fetchSoftwareRepo = useCallback(async () => {
		setSoftwareRepoLoading(true);
		try {
			const res = await axios.get(`${API_BASE}/admin/software/repo`, getHeaders());
			setSoftwareRepoFiles(res.data || []);
		} catch (err) {
			toast("error", "Repo Error", err.response?.data?.error || err.message);
		} finally {
			setSoftwareRepoLoading(false);
		}
	}, [getHeaders, toast]);

	const handleUploadInstaller = async (e) => {
		const file = e.target.files?.[0];
		if (!file) return;
		const ext = file.name.split(".").pop().toLowerCase();
		if (!["msi", "exe", "msp", "msu"].includes(ext)) {
			toast("warn", "Invalid File", "Only .msi, .exe, .msp, .msu files are allowed.");
			return;
		}
		setUploadingFile(true);
		try {
			const formData = new FormData();
			formData.append("file", file);
			await axios.post(`${API_BASE}/admin/software/upload`, formData, {
				headers: { Token: localStorage.getItem("token"), "Content-Type": "multipart/form-data" },
			});
			toast("success", "Uploaded", "The file is being checked. It stays locked until it is approved.");
			fetchSoftwareRepo();
		} catch (err) {
			toast("error", "Upload Failed", err.response?.data?.error || err.message);
		} finally {
			setUploadingFile(false);
			e.target.value = "";
		}
	};

	const fetchInstallRequests = useCallback(async () => {
		setInstallReqLoading(true);
		try {
			const res = await axios.get(`${API_BASE}/admin/software/requests`, getHeaders());
			setInstallRequests(res.data.requests);
			setInstallMe(res.data.me);
			setInstallReqError("");
		} catch (err) {
			setInstallReqError(err.response?.data?.error || err.message);
		} finally {
			setInstallReqLoading(false);
		}
	}, [getHeaders]);

	const refreshInstalls = useCallback(() => { fetchSoftwareRepo(); fetchInstallRequests(); }, [fetchSoftwareRepo, fetchInstallRequests]);

	useEffect(() => { if (activeTab === "computers") refreshInstalls(); }, [activeTab, refreshInstalls]);

	// Follow a running check or installation; nothing is polled otherwise
	const installsMoving = softwareRepoFiles.some(f => f.status === "checking") || installRequests.some(r => r.status === "running");
	useEffect(() => {
		if (!installsMoving) return undefined;
		const timer = setInterval(refreshInstalls, 8000);
		return () => clearInterval(timer);
	}, [installsMoving, refreshInstalls]);

	// Steps that cannot start anything on a PC need no code
	const softwareAction = async (send) => {
		try {
			const res = await send();
			toast("success", "Done", res.data.message);
		} catch (err) {
			toast("error", "Not Done", err.response?.data?.error || err.message);
		}
		refreshInstalls();
	};

	const handleDeleteInstaller = (filename) => {
		if (!window.confirm(`Delete "${filename}" from the repository?`)) return;
		softwareAction(() => axios.delete(`${API_BASE}/admin/software/repo/${encodeURIComponent(filename)}`, getHeaders()));
	};

	const handleRejectInstaller = (file) => {
		if (!window.confirm(`Reject "${file.name}"? It stays locked.`)) return;
		softwareAction(() => axios.post(`${API_BASE}/admin/software/repo/${encodeURIComponent(file.name)}/reject`, {}, getHeaders()));
	};

	const handleStopRequest = (r, decision) => {
		const note = decision === "reject" ? window.prompt("Why is this request rejected? (optional)") : "";
		if (note === null || (decision === "cancel" && !window.confirm("Cancel this install request?"))) return;
		softwareAction(() => axios.post(`${API_BASE}/admin/software/requests/${r.id}/${decision}`, { note }, getHeaders()));
	};

	const handleStepUpDone = (message, step) => {
		setStepUp(null);
		if (step.body.action === "install") setInstallSoftwareDialog(false);
		toast("success", step.title, message);
		refreshInstalls();
	};

	// ── Install Software ────────────────────────────────────────────────
	const openInstallSoftwareDialog = (computer = null, bulk = false) => {
		setInstallTarget(computer);
		setInstallBulkMode(bulk);
		setInstallFilename("");
		setInstallSilentArgs("");
		setInstallReason("");
		fetchSoftwareRepo();
		setInstallSoftwareDialog(true);
	};

	const handleInstallSoftware = () => {
		const pcs = installBulkMode ? selectedComputers : [installTarget];
		const file = softwareRepoFiles.find(f => f.name === installFilename);
		setStepUp({
			title: "Request installation",
			rows: [["File", file.name], ["Publisher", file.checks?.signature?.text], ["Switches", installSilentArgs || "Chosen automatically"], ["Reason", installReason]],
			pcs: pcs.map(c => `${c.Name?.replace(/\$$/, "")}${computerIps[c.Emp_id] ? ` · ${computerIps[c.Emp_id]}` : ""}`),
			body: { action: "install", filename: file.name, silent_args: installSilentArgs, reason: installReason, computer_ids: pcs.map(c => c.Emp_id) },
		});
	};

	// ── Scan & Install Updates ──────────────────────────────────────────
	const openScanUpdatesDialog = async (computer) => {
		setScanTarget(computer);
		setScanResults([]);
		setSelectedKBs([]);
		setScanError("");
		setScanLoading(true);
		setScanUpdatesDialog(true);
		try {
			const data = await runRemoteJob(`/admin/computers/${computer.Emp_id}/scan-updates`, {});
			setScanResults(Array.isArray(data) ? data : []);
		} catch (err) {
			const msg = err.response?.data?.error || err.message;
			setScanError(msg);
			toast("error", "Scan Failed", msg);
		} finally {
			setScanLoading(false);
		}
	};

	const handleInstallUpdates = async (autoReboot = false) => {
		if (!scanTarget) return;
		setInstallUpdatesLoading(true);
		try {
			const kb_ids = selectedKBs.length > 0 ? selectedKBs.map(u => u.KB) : [];
			const data = await runRemoteJob(`/admin/computers/${scanTarget.Emp_id}/install-updates`,
				{ kb_ids, auto_reboot: autoReboot });
			toast("success", "Updates Installed", data.message || "Updates installed successfully.");
			setScanUpdatesDialog(false);
		} catch (err) {
			toast("error", "Install Failed", err.response?.data?.error || err.message);
		} finally {
			setInstallUpdatesLoading(false);
		}
	};

	const handleBulkInstallUpdates = async () => {
		if (selectedComputers.length === 0) return;
		setSubmitting(true);
		try {
			const computer_ids = selectedComputers.map(c => c.Emp_id);
			const data = await runRemoteJob("/admin/computers/bulk-install-updates",
				{ computer_ids, auto_reboot: false });
			setInstallResult({ type: "bulk-updates", ...data });
			setInstallResultDialog(true);
			toast("info", "Bulk Update Complete", `Success: ${data.success?.length || 0}, Failed: ${data.failed?.length || 0}`);
		} catch (err) {
			toast("error", "Bulk Update Failed", err.response?.data?.error || err.message);
		} finally {
			setSubmitting(false);
		}
	};

	// ── View Installed Software ─────────────────────────────────────────
	const openInstalledSoftwareDialog = (computer) => {
		installedSwPcRef.current = computer.Emp_id;
		setInstalledSwTarget(computer);
		setInstalledSwList([]);
		setInstalledSwError("");
		setInstalledSwSearch("");
		setInstalledSwScope("All");
		setInstalledSwShowSystem(false);
		setInstalledSwDialog(true);
		loadInstalledSoftware(computer);
	};

	// Reads the list again, keeping the dialog's search and filters. Answers for
	// a PC that is no longer on screen are ignored.
	const loadInstalledSoftware = async (computer) => {
		const current = () => installedSwPcRef.current === computer.Emp_id;
		setInstalledSwExpanded(null);
		setInstalledSwError("");
		setInstalledSwLoading(true);
		try {
			const res = await axios.get(`${API_BASE}/admin/computers/${computer.Emp_id}/installed-software`, getHeaders());
			if (!current()) return;
			setInstalledSwList(Array.isArray(res.data) ? res.data.map((s, i) => ({
				...s,
				_key: i,
				services: Array.isArray(s.services) ? s.services : [],
				autoruns: Array.isArray(s.autoruns) ? s.autoruns : [],
			})) : []);
		} catch (err) {
			if (!current()) return;
			const msg = err.response?.data?.error || err.message;
			setInstalledSwError(msg);
			toast("error", "Query Failed", msg);
		} finally {
			if (current()) setInstalledSwLoading(false);
		}
	};

	const openUninstallDialog = (program) => {
		setUninstallItem({ computer: installedSwTarget, program });
		setUninstallArgs("");
		setUninstallError("");
		setUninstallNeedsArgs(false);
	};

	const handleUninstallSoftware = async () => {
		const { computer, program } = uninstallItem;
		setUninstalling(true);
		setUninstallError("");
		try {
			const data = await runRemoteJob(`/admin/computers/${computer.Emp_id}/uninstall-software`, {
				name: program.name,
				...(program.scope === "Store" ? { package: program.productCode } : { registryKey: program.registryKey }),
				silent_args: uninstallArgs,
			});
			toast("success", "Software Uninstalled", data.message);
			setUninstallItem(null);
			if (installedSwPcRef.current === computer.Emp_id) loadInstalledSoftware(computer);
		} catch (err) {
			setUninstallError(err.response?.data?.error || err.message);
			setUninstallNeedsArgs(!!err.response?.data?.needs_switches);
		} finally {
			setUninstalling(false);
		}
	};

	const SW_SCOPE_LABEL = { Machine: "Machine-wide (all users)", User: "Per-user", Store: "Store app" };

	// Rows after the dialog's filters: shared by the table and the exports
	const getInstalledSwView = () => {
		const visibleBase = installedSwList.filter((s) => installedSwShowSystem || !s.systemComponent);
		const q = installedSwSearch.trim().toLowerCase();
		const rows = visibleBase.filter((s) =>
			(installedSwScope === "All" || s.scope === installedSwScope) &&
			(!q || [s.name, s.publisher, s.version, s.account, s.installedBy, s.installLocation, s.productCode]
				.some((v) => (v || "").toLowerCase().includes(q)))
		);
		return { visibleBase, rows };
	};

	const SW_EXPORT_COLUMNS = [
		{ header: "S.No.",        value: (s, i) => i + 1,                              pdf: true,  width: 5 },
		{ header: "Program",      value: (s) => s.name,                                pdf: true,  width: 22 },
		{ header: "Version",      value: (s) => s.version,                             pdf: true,  width: 9 },
		{ header: "Publisher",    value: (s) => s.publisher,                           pdf: true,  width: 13 },
		{ header: "Installed on", value: (s) => s.installDate,                         pdf: true,  width: 9 },
		{ header: "Date source",  value: (s) => s.dateSource,                          pdf: false, width: 12 },
		{ header: "Privileges",   value: (s) => s.privilege,                           pdf: true,  width: 8 },
		{ header: "Scope",        value: (s) => SW_SCOPE_LABEL[s.scope] || s.scope,    pdf: false, width: 18 },
		{ header: "Account",      value: (s) => s.account,                             pdf: true,  width: 12 },
		{ header: "Installed by", value: (s) => s.installedBy,                         pdf: true,  width: 10 },
		{ header: "Type",         value: (s) => s.type,                                pdf: true,  width: 7 },
		{ header: "Arch",         value: (s) => s.arch,                                pdf: true,  width: 5 },
		{ header: "Size (MB)",    value: (s) => s.sizeMB,                              pdf: false, width: 9 },
		{ header: "Install location",       value: (s) => s.installLocation,  pdf: false, width: 40 },
		{ header: "Install source",         value: (s) => s.installSource,    pdf: false, width: 30 },
		{ header: "Uninstall command",      value: (s) => s.uninstallString,  pdf: false, width: 45 },
		{ header: "Silent uninstall",       value: (s) => s.quietUninstall,   pdf: false, width: 45 },
		{ header: "Product code / package", value: (s) => s.productCode,      pdf: false, width: 40 },
		{ header: "Registry key",           value: (s) => s.registryKey,      pdf: false, width: 50 },
		{ header: "Windows services", value: (s) => s.services.map((v) => `${v.displayName || v.name} [runs as ${v.runAs || "?"}, ${v.state}, ${v.startMode}]`).join("; "), pdf: false, width: 45 },
		{ header: "Autostart entries", value: (s) => s.autoruns.map((a) => `${a.name} (${a.account}): ${a.command}`).join("; "), pdf: false, width: 45 },
		{ header: "System component", value: (s) => (s.systemComponent ? "Yes" : "No"), pdf: false, width: 10 },
		{ header: "Removable",        value: (s) => (s.canRemove ? "Yes" : "No"),       pdf: false, width: 10 },
	];

	const exportInstalledSoftware = async (format) => {
		const { rows } = getInstalledSwView();
		if (!rows.length) return;
		const pc = (installedSwTarget?.Name || "PC").replace(/\$$/, "");
		const generated = new Date().toLocaleString("en-IN");
		const today = new Date().toISOString().slice(0, 10);
		const fileBase = `Installed_Software_${pc}_${today}`;
		const scopeText = installedSwScope === "All" ? "All programs" : SW_SCOPE_LABEL[installedSwScope];
		const filterText = [scopeText, installedSwSearch.trim() && `search "${installedSwSearch.trim()}"`, !installedSwShowSystem && "system components hidden"]
			.filter(Boolean).join(", ");
		const title = `Installed Software — ${pc}${installedSwTarget?.IP ? ` (${installedSwTarget.IP})` : ""}`;
		const subtitle = `${rows.length} programs  |  ${filterText}  |  Generated ${generated}`;
		const cell = (v) => (v === null || v === undefined ? "" : String(v));
		const cols = format === "excel" ? SW_EXPORT_COLUMNS : SW_EXPORT_COLUMNS.filter((c) => c.pdf);
		const body = rows.map((s, i) => cols.map((c) => cell(c.value(s, i))));

		setInstalledSwExporting(format);
		try {
			if (format === "excel") {
				const XLSX = await import("xlsx");
				const ws = XLSX.utils.aoa_to_sheet([[title], [subtitle], [], cols.map((c) => c.header), ...body]);
				ws["!cols"] = cols.map((c) => ({ wch: c.width }));
				ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 3, c: 0 }, e: { r: 3 + body.length, c: cols.length - 1 } }) };
				const wb = XLSX.utils.book_new();
				XLSX.utils.book_append_sheet(wb, ws, "Installed Software");
				XLSX.writeFile(wb, `${fileBase}.xlsx`);
			} else if (format === "pdf") {
				const [{ jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
				const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
				doc.setFont("helvetica", "bold");
				doc.setFontSize(14);
				doc.text(title.replace("—", "-"), 32, 36);
				doc.setFont("helvetica", "normal");
				doc.setFontSize(8.5);
				doc.setTextColor(100, 116, 139);
				doc.text(subtitle, 32, 52);
				autoTable(doc, {
					startY: 64,
					head: [cols.map((c) => c.header)],
					body,
					margin: { left: 32, right: 32, bottom: 32 },
					styles: { fontSize: 7, cellPadding: 3, overflow: "linebreak", valign: "top" },
					headStyles: { fillColor: [30, 58, 95], textColor: 255, fontStyle: "bold" },
					alternateRowStyles: { fillColor: [244, 247, 251] },
					columnStyles: { 0: { cellWidth: 26, halign: "right" }, 1: { cellWidth: 150 } },
					didDrawPage: () => {
						const h = doc.internal.pageSize.getHeight();
						const w = doc.internal.pageSize.getWidth();
						doc.setFontSize(7.5);
						doc.setTextColor(100, 116, 139);
						doc.text(`Page ${doc.internal.getNumberOfPages()}`, w - 32, h - 16, { align: "right" });
						doc.text(`${pc} installed software`, 32, h - 16);
					},
				});
				doc.save(`${fileBase}.pdf`);
			} else if (format === "word") {
				// require(): docx's ESM build uses syntax CRA's Babel cannot compile (same as Dashboard.js)
				const docx = require("docx");
				const { saveAs } = await import("file-saver");
				const { Document, Packer, Paragraph, Table, TableRow, TableCell, TextRun, WidthType, PageOrientation, ShadingType } = docx;
				const totalWidth = 15398; // A4 landscape minus 0.5" margins, in twips
				const weight = cols.reduce((a, c) => a + c.width, 0);
				const widths = cols.map((c) => Math.round((c.width / weight) * totalWidth));
				const makeCell = (text, idx, isHeader) => new TableCell({
					width: { size: widths[idx], type: WidthType.DXA },
					shading: isHeader ? { type: ShadingType.CLEAR, color: "auto", fill: "1E3A5F" } : undefined,
					margins: { top: 40, bottom: 40, left: 60, right: 60 },
					children: [new Paragraph({ children: [new TextRun({ text, bold: isHeader, color: isHeader ? "FFFFFF" : "1F2937", size: 15, font: "Calibri" })] })],
				});
				const table = new Table({
					width: { size: totalWidth, type: WidthType.DXA },
					columnWidths: widths,
					rows: [
						new TableRow({ tableHeader: true, children: cols.map((c, i) => makeCell(c.header, i, true)) }),
						...body.map((r) => new TableRow({ cantSplit: true, children: r.map((v, i) => makeCell(v, i, false)) })),
					],
				});
				const doc = new Document({
					sections: [{
						properties: {
							page: {
								size: { orientation: PageOrientation.LANDSCAPE },
								margin: { top: 720, bottom: 720, left: 720, right: 720 },
							},
						},
						children: [
							new Paragraph({ children: [new TextRun({ text: title, bold: true, color: "1E3A5F", size: 32, font: "Calibri" })] }),
							new Paragraph({ spacing: { after: 200 }, children: [new TextRun({ text: subtitle, italics: true, color: "64748B", size: 18, font: "Calibri" })] }),
							table,
						],
					}],
				});
				saveAs(await Packer.toBlob(doc), `${fileBase}.docx`);
			}
		} catch (err) {
			toast("error", "Export Failed", err.message || String(err));
		} finally {
			setInstalledSwExporting("");
		}
	};

	const renderInstalledSwDetail = (s) => {
		const fields = [
			["Install location", s.installLocation],
			["Install source", s.installSource],
			["Uninstall command", s.uninstallString],
			["Silent uninstall command", s.quietUninstall],
			["Product code / package", s.productCode],
			["Registry key", s.registryKey],
			["Install scope", SW_SCOPE_LABEL[s.scope] || s.scope],
			["Privileges needed to install", s.privilege],
			["Available to", s.account],
			["Installed by", s.installedBy],
			["Install date", s.installDate ? `${s.installDate}${s.dateSource ? `  (from ${s.dateSource.toLowerCase()})` : ""}` : null],
			["Installer type", s.type],
			["Architecture", s.arch],
			["Modify / repair", s.canModify ? "Allowed" : "Not allowed"],
			["Uninstall", s.canRemove ? "Allowed" : "Blocked by the installer"],
			["Hidden system component", s.systemComponent ? "Yes (not shown in Apps & Features)" : null],
			["Support link", s.helpLink],
			["Comments", s.comments],
		].filter(([, v]) => v !== null && v !== undefined && v !== "");
		return (
			<div className="sw-detail">
				<div className="sw-detail-grid">
					{fields.map(([label, value]) => (
						<div className="sw-detail-item" key={label}>
							<span className="sw-detail-label">{label}</span>
							<span className="sw-detail-value">{value}</span>
						</div>
					))}
				</div>
				{s.services.length > 0 && (
					<div className="sw-detail-section">
						<h4><i className="pi pi-cog" /> Windows services ({s.services.length})</h4>
						<table className="sw-mini-table">
							<thead><tr><th>Service</th><th>Runs as</th><th>State</th><th>Start mode</th></tr></thead>
							<tbody>
								{s.services.map((sv) => (
									<tr key={sv.name}>
										<td>{sv.displayName || sv.name}</td>
										<td><code>{sv.runAs || "—"}</code></td>
										<td><span className={`sw-pill ${sv.state === "Running" ? "sw-pill--ok" : "sw-pill--muted"}`}>{sv.state}</span></td>
										<td>{sv.startMode}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
				{s.autoruns.length > 0 && (
					<div className="sw-detail-section">
						<h4><i className="pi pi-play" /> Starts automatically at sign-in ({s.autoruns.length})</h4>
						<table className="sw-mini-table">
							<thead><tr><th>Entry</th><th>For</th><th>Command</th></tr></thead>
							<tbody>
								{s.autoruns.map((a) => (
									<tr key={`${a.account}|${a.name}`}>
										<td>{a.name}</td>
										<td>{a.account}</td>
										<td><code>{a.command}</code></td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</div>
		);
	};

	// ── Update History ──────────────────────────────────────────────────
	const openUpdateHistoryDialog = async (computer) => {
		setUpdateHistoryTarget(computer);
		setUpdateHistoryList([]);
		setUpdateHistoryError("");
		setUpdateHistoryLoading(true);
		setUpdateHistoryDialog(true);
		try {
			const res = await axios.get(`${API_BASE}/admin/computers/${computer.Emp_id}/update-history`, getHeaders());
			setUpdateHistoryList(Array.isArray(res.data) ? res.data : []);
		} catch (err) {
			const msg = err.response?.data?.error || err.message;
			setUpdateHistoryError(msg);
			toast("error", "History Failed", msg);
		} finally {
			setUpdateHistoryLoading(false);
		}
	};

	const SHUTDOWN_DELAY_OPTIONS = [
		{ label: "Immediate (0 s)",  value: 0 },
		{ label: "30 seconds",       value: 30 },
		{ label: "60 seconds",       value: 60 },
		{ label: "2 minutes (120s)", value: 120 },
	];

	const openShutdownDialog = (computer, type = "shutdown") => {
		setShutdownTarget(computer);
		setShutdownType(type);
		setShutdownDelay(30);
		setShutdownMessage("");
		setShutdownForce(true);
		setShutdownConfirmText("");
		setShutdownDialog(true);
	};

	const handleShutdownComputer = async () => {
		if (!shutdownTarget) return;
		const expectedName = shutdownTarget.Name?.replace(/\$$/, "");
		if (shutdownConfirmText.trim() !== expectedName) {
			toast("warn", "Confirmation Required", `Type "${expectedName}" exactly to confirm.`);
			return;
		}
		setSubmitting(true);
		try {
			const res = await axios.post(
				`${API_BASE}/admin/computers/${shutdownTarget.Emp_id}/shutdown`,
				{ type: shutdownType, delay: shutdownDelay, message: shutdownMessage, force: shutdownForce },
				getHeaders()
			);
			const actionLabel = shutdownType === "restart" ? "Restart" : "Shutdown";
			toast("warn", `${actionLabel} Queued`, res.data.message || `${expectedName} will ${shutdownType} shortly.`);
			hideAll();
		} catch (err) {
			toast("error", "Shutdown Failed", err.response?.data?.error || err.message);
		} finally {
			setSubmitting(false);
		}
	};

	const handleBulkShutdown = async (type) => {
		if (!selectedComputers.length) return;
		setSubmitting(true);
		try {
			const computer_ids = selectedComputers.map(c => c.Emp_id);
			const res = await axios.post(
				`${API_BASE}/admin/computers/bulk-shutdown`,
				{ computer_ids, type, delay: shutdownDelay, message: shutdownMessage, force: shutdownForce },
				getHeaders()
			);
			setShutdownResult({ type, ...res.data });
			setShutdownResultDialog(true);
			setSelectedComputers([]);
		} catch (err) {
			toast("error", "Bulk Shutdown Failed", err.response?.data?.error || err.message);
		} finally {
			setSubmitting(false);
		}
	};

	// Selected machines that bulk actions must not touch. The address is read
	// from the current list: the selection may predate the IP lookup.
	const blockedSelection = selectedComputers.filter(s => !isUserPcIp(computerIps[s.Emp_id]));

	// User account stats
	const totalUsers    = userAccounts.length;
	const activeUsers   = userAccounts.filter(u => u.Status === "Active").length;
	const disabledUsers = userAccounts.filter(u => u.Status === "Disabled").length;
	const lockedUsers   = userAccounts.filter(u => u.Locked).length;
	const expiringUsers = userAccounts.filter(u => u.PwdExpiry !== null && u.PwdExpiry !== undefined && u.PwdExpiry > 0 && u.PwdExpiry <= 7).length;
	const expiredUsers  = userAccounts.filter(u => u.PwdExpiry === 0).length;
	// Computer account stats
	const totalComputers    = computerAccounts.length;
	const activeComputers   = computerAccounts.filter(c => c.Status === "Active").length;
	const disabledComputers = computerAccounts.filter(c => c.Status === "Disabled").length;
	const userPcComputers   = computerAccounts.filter(c => isUserPcIp(c.IP)).length;
	const criticalComputers = computerAccounts.filter(c => c.IP && !isUserPcIp(c.IP)).length;
	const onlineComputers   = computerAccounts.filter(c => c.Online === true).length;
	const criticalOnline    = computerAccounts.filter(c => c.PingOnly && c.Online === true).length;
	const criticalNoReply   = computerAccounts.filter(c => c.PingOnly && c.Online === false).length;
	const offlineComputers  = computerAccounts.filter(c => c.Online === false).length;

	// ── Computer action handlers ─────────────────────────────────────────
	const handleDeleteComputer = async () => {
		setSubmitting(true);
		const name = selectedUser.Name;
		try {
			await axios.delete(`${API_BASE}/admin/users/${selectedUser.Emp_id}`, getHeaders());
			toast("warn", "Computer Deleted", `${name} has been permanently removed from Active Directory.`);
			hideAll(); fetchUsers();
		} catch (err) {
			toast("error", "Delete Failed", err.response?.data?.error || err.message);
			setSubmitting(false);
		}
	};

	const openComputerDetail = (computer) => {
		setSelectedUser(computer);
		setComputerDetailData(computer);
		setComputerDetailDialog(true);
	};

	// ── Cell templates ───────────────────────────────────────────────────
	const rowNumBody = (_, opts) => (
		<span className="admin-row-num">{opts.rowIndex + 1}</span>
	);

	const nameBody = (rowData) => (
		<span className="admin-name-cell admin-name-clickable" onClick={() => openDetailPanel(rowData)} title="Click to view full profile">
			<i className="pi pi-user" />
			{rowData.Name}
			<i className="pi pi-external-link" style={{ fontSize: "0.6rem", opacity: 0.5 }} />
		</span>
	);

	const computerNameBody = (rowData) => (
		<span className="admin-name-cell admin-name-clickable" onClick={() => openComputerDetail(rowData)} title="Click to view computer details">
			<i className={`pi ${rowData.Device.icon}`} style={{ color: "var(--sso-info)" }} />
			{rowData.Name.replace(/\$$/, "")}
			<i className="pi pi-external-link" style={{ fontSize: "0.6rem", opacity: 0.5 }} />
		</span>
	);

	const computerDeviceBody = ({ Device: d }) => (
		<span className="pc-device" title={`Identified from: ${d.source}`}>
			<span className={`pc-device__badge pc-device--${d.key}`}><i className={`pi ${d.icon}`} aria-hidden="true" />{d.label}</span>
			{d.detail && <span className="pc-device__detail">{d.detail}</span>}
		</span>
	);

	const computerOsBody = (rowData) => (
		<span style={{ fontSize: "0.78rem", color: "var(--sso-ink-2)" }}>
			{rowData.OS || <span style={{ opacity: 0.4 }}>—</span>}
			{rowData.OSVersion && <span style={{ display: "block", color: "var(--sso-ink-3)", fontSize: "0.72rem" }}>{rowData.OSVersion}</span>}
		</span>
	);

	const computerDnsBody = (rowData) => (
		<span style={{ fontSize: "0.78rem", color: "var(--sso-ink-2)", fontFamily: "monospace" }}>
			{rowData.DNSHostName || <span style={{ opacity: 0.4 }}>—</span>}
		</span>
	);

	const computerOnlineBody = (rowData) => {
		if (rowData.Online === undefined) {
			return <span className="pc-online pc-online--loading" title="Click Refresh Status to check">{statusLoading ? "Checking…" : "Not checked"}</span>;
		}
		if (rowData.Monitored === false) {
			return <span className="pc-online pc-online--na" title={rowData.StatusError || "Click Refresh Status to check"}>Not checked</span>;
		}
		if (rowData.Online === null) {
			return <span className="pc-online pc-online--unknown" title={rowData.StatusError || ""}>Unknown</span>;
		}
		if (rowData.PingOnly && !rowData.Online) {
			return <span className="pc-online pc-online--unknown" title="No answer to ping: it is switched off, unreachable, or its firewall blocks ping">No reply</span>;
		}
		return rowData.Online
			? <span className="pc-online pc-online--on" title={rowData.PingOnly ? "Answers ping" : undefined}><span className="pc-online__dot" />Online</span>
			: <span className="pc-online pc-online--off"><span className="pc-online__dot" />Offline</span>;
	};

	const loggedOnUserBody = (rowData) => {
		if (!rowData.Online || rowData.PingOnly) return <span style={{ color: "var(--sso-ink-3)" }} title={rowData.PingOnly ? "Not checked on servers and critical PCs" : undefined}>—</span>;
		if (!rowData.LoggedOnUser) {
			return rowData.StatusError
				? <span style={{ fontSize: "0.78rem", color: "var(--sso-warning)" }} title={rowData.StatusError}>{rowData.StatusError}</span>
				: <span style={{ fontSize: "0.8rem", color: "var(--sso-ink-3)", fontStyle: "italic" }}>No one signed in</span>;
		}
		return (
			<span className="pc-user-list">
				{rowData.LoggedOnUser.split(", ").map(id => {
					const u = userAccounts.find(x => (x.Emp_id || "").toLowerCase() === id.toLowerCase());
					return (
						<span key={id} className="pc-user" title={u ? `${u.Name} (${id})` : id}>
							<i className="pi pi-user" />
							<span className="pc-user__name">{u?.Name || id}</span>
							{u && <code className="pc-user__id">{id}</code>}
						</span>
					);
				})}
			</span>
		);
	};

	const computerIpBody = (rowData) => {
		const ip = rowData.IP;
		if (!ip) {
			return (
				<span style={{ fontSize: "0.78rem", color: ip === null ? "var(--sso-danger)" : "var(--sso-ink-3)" }}>
					{ip === null ? "Unresolved" : "—"}
				</span>
			);
		}
		const cellId = `ip-${rowData.Emp_id}`;
		const copied = copiedId === cellId;
		return (
			<span className="admin-copy-cell" onClick={() => copyToClipboard(ip, cellId)} title="Click to copy">
				<code className="admin-empid" style={{ color: "var(--sso-info)" }}>{ip}</code>
				<i className={`pi ${copied ? "pi-check" : "pi-copy"} admin-copy-icon${copied ? " admin-copy-icon--ok" : ""}`} />
			</span>
		);
	};

	const empidBody = (rowData) => {
		const id = rowData.Emp_id;
		const copied = copiedId === `id-${id}`;
		return (
			<span className="admin-copy-cell" onClick={() => copyToClipboard(id, `id-${id}`)} title="Click to copy">
				<code className="admin-empid">{id}</code>
				<i className={`pi ${copied ? "pi-check" : "pi-copy"} admin-copy-icon${copied ? " admin-copy-icon--ok" : ""}`} />
			</span>
		);
	};

	const deptBody = (rowData) => (
		<span className="admin-dept-badge">{rowData.Department}</span>
	);

	const mailBody = (rowData) => {
		const mail = rowData.Mail;
		const copied = copiedId === `mail-${mail}`;
		return (
			<span className="admin-copy-cell">
				<a href={`mailto:${mail}`} className="admin-mail-link" onClick={e => e.stopPropagation()}>
					<i className="pi pi-envelope" />
					{mail}
				</a>
				<i className={`pi ${copied ? "pi-check" : "pi-copy"} admin-copy-icon${copied ? " admin-copy-icon--ok" : ""}`}
					onClick={() => copyToClipboard(mail, `mail-${mail}`)}
					title="Copy email"
				/>
			</span>
		);
	};

	const statusBody = (rowData) => {
		const isActive = rowData.Status === "Active";
		return (
			<div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "4px" }}>
				<span className={`admin-status-badge ${isActive ? "status-active" : "status-disabled"}`}>
					{rowData.Status}
				</span>
				{rowData.Locked && (
					<span className="admin-status-badge status-locked">
						<i className="pi pi-lock" style={{ fontSize: "0.65rem" }} />
						&nbsp;Locked
					</span>
				)}
			</div>
		);
	};

	const pwdExpiryBody = (rowData) => {
		const days = rowData.PwdExpiry;

		// null means the password never expires (DONT_EXPIRE_PASSWORD flag or domain policy = never)
		if (days === null || days === undefined) {
			return (
				<span className="admin-expiry-badge admin-expiry-never">
					<i className="pi pi-verified" style={{ fontSize: "0.65rem" }} />
					&nbsp;Never
				</span>
			);
		}

		if (days === 0) {
			return (
				<span className="admin-expiry-badge admin-expiry-expired">
					<i className="pi pi-times-circle" style={{ fontSize: "0.65rem" }} />
					&nbsp;Expired
				</span>
			);
		}

		const cls =
			days <= 3  ? "admin-expiry-critical" :
			days <= 7  ? "admin-expiry-warning"  :
			days <= 30 ? "admin-expiry-soon"     :
			             "admin-expiry-ok";

		return (
			<span className={`admin-expiry-badge ${cls}`}>
				{days}d
			</span>
		);
	};

	// ── Per-row action menu ───────────────────────────────────────────────
	const actionMenuRef = useRef(null);

	// Opens a row's menu, marks its button as expanded, and keeps a tall menu
	// inside the window when it has to open upwards.
	const showActionMenu = (menu, e) => {
		if (!menu) return;
		const button = e.currentTarget;
		const openButton = document.querySelector(".admin-action-trigger[aria-expanded]");
		if (!openButton) openMenuAt(menu, button);
		else if (openButton === button) menu.hide(e);
		// A click on another row closes the open menu: open again after that
		else setTimeout(() => openMenuAt(menu, button), 130);
	};
	const openMenuAt = (menu, button) => {
		if (!button.isConnected) return;
		button.setAttribute("aria-expanded", "true");
		menu.show({ currentTarget: button });
		requestAnimationFrame(() => {
			const panel = menu.getElement();
			if (!panel) return;
			const highest = window.scrollY + 8;
			const lowest = Math.max(highest, window.scrollY + window.innerHeight - panel.offsetHeight - 8);
			panel.style.top = `${Math.min(Math.max(panel.offsetTop, highest), lowest)}px`;
		});
	};
	const closeActionMenu = () => document.querySelectorAll(".admin-action-trigger[aria-expanded]")
		.forEach(button => button.removeAttribute("aria-expanded"));
	const [menuItems,    setMenuItems]    = useState([]);

	const actionBody = (rowData) => {
		const handleActionsClick = (e) => {
			const isActive = rowData.Status === "Active";
			const items = [
				{ label: rowData.Name, className: "am-title", items: [
					{ label: "View Full Profile", icon: "pi pi-id-card",  className: "am-blue",   command: () => openDetailPanel(rowData) },
					{ label: "Edit User Details", icon: "pi pi-pencil",   className: "am-violet", command: () => openEditUser(rowData) },
					{ label: "Manage AD Groups",  icon: "pi pi-users",    className: "am-teal",   command: () => openGroupDialog(rowData) },
				] },
				{ label: "Password", items: [
					{ label: "Reset Password",    icon: "pi pi-key",      className: "am-amber",  command: () => openResetPwd(rowData) },
					{ label: "Force Pwd Change",  icon: "pi pi-refresh",  className: "am-orange", command: () => { setSelectedUser(rowData); setForceChangeDialog(true); } },
					{ label: "Pwd Never Expires", icon: "pi pi-verified", className: "am-indigo", command: () => { setPwdExpiryTarget(rowData); setPwdExpiryDialog(true); } },
					{ label: "Send Reset OTP",    icon: "pi pi-envelope", className: "am-sky",    command: () => { setSelectedUser(rowData); setOtpResult(null); setSendOtpDialog(true); } },
				] },
				{ label: "Account", items: [
					{ label: "Set Account Expiry", icon: "pi pi-calendar",  className: "am-pink", command: () => openAcctExpiryDialog(rowData) },
					{ label: "Unlock Account",     icon: "pi pi-lock-open", className: "am-teal", disabled: !rowData.Locked, command: () => openUnlockDialog(rowData) },
					{
						label:     isActive ? "Disable Account" : "Enable Account",
						icon:      isActive ? "pi pi-ban" : "pi pi-check-circle",
						className: isActive ? "am-orange" : "am-green",
						command:   () => toggleStatus(rowData),
					},
					{ label: "Delete User", icon: "pi pi-trash", className: "am-red am-danger", command: () => openDelDialog(rowData) },
				] },
			];

			// flushSync forces React to update the Menu model synchronously
			// before .show() reads it, guaranteeing the right items appear.
			flushSync(() => setMenuItems(items));
			showActionMenu(actionMenuRef.current, e);
		};
		return (
			<div className="action-cell">
				<Button
					label="Actions"
					icon="pi pi-chevron-down"
					iconPos="right"
					className="admin-action-trigger"
					onClick={handleActionsClick}
				/>
			</div>
		);
	};

	// ── Computer action menu ─────────────────────────────────────────────
	const computerActionMenuRef = useRef(null);
	const [computerMenuItems, setComputerMenuItems] = useState([]);

	const computerActionBody = (rowData) => {
		const handleClick = (e) => {
			const isActive = rowData.Status === "Active";
			// The backend refuses these too; here they are greyed out up front
			const blocked = !isUserPcIp(rowData.IP);
			const label = (text) => blocked ? `${text} (user PCs only)` : text;
			const items = [
				{ label: rowData.Name.replace(/\$$/, ""), className: "am-title", items: [
					{ label: "View Details",  icon: "pi pi-desktop", className: "am-blue",   command: () => openComputerDetail(rowData) },
					{ label: "Edit Computer", icon: "pi pi-pencil",  className: "am-violet", command: () => openEditComputer(rowData) },
				] },
				{ label: "Software", items: [
					{ label: label("Install Software"), icon: "pi pi-box",  className: "am-green", disabled: blocked, command: () => openInstallSoftwareDialog(rowData) },
					{ label: "View Installed Software", icon: "pi pi-list", className: "am-teal",  command: () => openInstalledSoftwareDialog(rowData) },
				] },
				{ label: "Windows Updates", items: [
					{ label: "Scan for Updates", icon: "pi pi-search",  className: "am-sky",    command: () => openScanUpdatesDialog(rowData) },
					{ label: "Update History",   icon: "pi pi-history", className: "am-indigo", command: () => openUpdateHistoryDialog(rowData) },
				] },
				{ label: "Power", items: [
					{ label: label("Restart Computer"),  icon: "pi pi-refresh",   className: "am-amber",         disabled: blocked, command: () => openShutdownDialog(rowData, "restart") },
					{ label: label("Shutdown Computer"), icon: "pi pi-power-off", className: "am-red am-danger", disabled: blocked, command: () => openShutdownDialog(rowData, "shutdown") },
				] },
				{ label: "Active Directory", items: [
					{
						label:     isActive ? "Disable Computer" : "Enable Computer",
						icon:      isActive ? "pi pi-ban" : "pi pi-check-circle",
						className: isActive ? "am-orange" : "am-green",
						command:   () => toggleStatus(rowData),
					},
					{ label: "Reset Machine Account", icon: "pi pi-sync",    className: "am-pink",          command: () => { setSelectedUser(rowData); setComputerResetDialog(true); } },
					{ label: "Move to OU",            icon: "pi pi-sitemap", className: "am-violet",        command: () => { setSelectedUser(rowData); setComputerMoveOu(""); setComputerMoveDialog(true); } },
					{ label: "Delete Computer",       icon: "pi pi-trash",   className: "am-red am-danger", command: () => { setSelectedUser(rowData); setComputerDelDialog(true); } },
				] },
			];
			flushSync(() => setComputerMenuItems(items));
			showActionMenu(computerActionMenuRef.current, e);
		};
		return (
			<div className="action-cell">
				<Button
					label="Actions"
					icon="pi pi-chevron-down"
					iconPos="right"
					className="admin-action-trigger admin-action-trigger--computer"
					onClick={handleClick}
				/>
			</div>
		);
	};

	// ── Table toolbar ─────────────────────────────────────────────────────
	const deptFilterOptions = [
		{ label: "All Departments", value: null },
		...DEPARTMENTS.map(d => ({ label: d.label, value: d.label })),
	];

	const refreshLabel = lastRefresh
		? `Updated ${lastRefresh.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`
		: "";

	const tableHeader = (
		<div className="admin-table-toolbar">
			<div className="admin-table-toolbar__row">
				<div className="admin-table-toolbar__group">
					{activeTab === "users" && (
						<Button label="Add New User" icon="pi pi-user-plus" className="admin-add-btn" onClick={openNewUser} />
					)}
					{activeTab === "users" && (
						<Button label="Export CSV" icon="pi pi-download" className="admin-export-btn" onClick={handleExportCsv} />
					)}
					<Button
						icon={loading ? "pi pi-spin pi-spinner" : "pi pi-refresh"}
						className="admin-refresh-btn"
						onClick={fetchUsers}
						disabled={loading}
						title={refreshLabel || "Refresh list"}
					/>
					{refreshLabel && <span className="admin-refresh-ts"><i className="pi pi-clock" />{refreshLabel}</span>}
				</div>
				<div className="admin-table-toolbar__group admin-table-toolbar__group--filters">
					<Dropdown value={deptFilter} options={deptFilterOptions} onChange={e => setDeptFilter(e.value)} placeholder="All Departments" className="admin-dept-filter" />
					{activeTab === "computers" && (
						<Dropdown value={deviceTypeFilter} options={deviceTypeOptions} onChange={e => setDeviceTypeFilter(e.value)} placeholder="All Device Types" className="admin-dept-filter" aria-label="Filter by device type" />
					)}
					<span className="admin-search">
						<i className="pi pi-search admin-search__icon" aria-hidden="true" />
						<InputText value={globalFilterValue} onChange={onGlobalFilterChange} placeholder={activeTab === "computers" ? "Search any column — text or regex…" : "Search name, ID, dept…"} className="admin-search-input" aria-label="Search accounts" />
						{globalFilterValue && (
							<button type="button" className="admin-search__clear"
								onClick={() => { setGlobalFilterValue(""); setFilters(f => ({ ...f, global: { value: null, matchMode: FilterMatchMode.CONTAINS } })); }}
								title="Clear search" aria-label="Clear search"
							>
								<i className="pi pi-times" />
							</button>
						)}
					</span>
				</div>
			</div>
			<div className="admin-quick-filters">
				{(activeTab === "users" ? [
					{ key: "all",      label: "All",          count: totalUsers },
					{ key: "active",   label: "Active",       count: activeUsers },
					{ key: "disabled", label: "Disabled",     count: disabledUsers },
					{ key: "locked",   label: "Locked Out",   count: lockedUsers },
					{ key: "expiring", label: "Expiring ≤7d", count: expiringUsers },
					{ key: "expired",  label: "Pwd Expired",  count: expiredUsers },
				] : [
					{ key: "all",      label: "All",      count: totalComputers },
					{ key: "active",   label: "Active",   count: activeComputers },
					{ key: "disabled", label: "Disabled", count: disabledComputers },
					{ key: "userpcs",  label: "User PCs", count: userPcComputers },
					{ key: "online",   label: "Online",   count: onlineComputers },
					{ key: "offline",  label: "Offline / No reply", count: offlineComputers },
					{ key: "critical", label: "Critical / Servers", count: criticalComputers },
					{ key: "criticalon",  label: "Servers Online",   count: criticalOnline },
					{ key: "criticaloff", label: "Servers No Reply", count: criticalNoReply },
				]).map(f => (
					<button key={f.key} type="button"
						className={`admin-qf-pill admin-qf--${f.key} ${quickFilter === f.key ? "admin-qf-pill--active" : ""}`}
						aria-pressed={quickFilter === f.key}
						onClick={() => setQuickFilter(f.key)}>
						<span className="admin-qf-dot" aria-hidden="true" />
						{f.label}
						<span className="admin-qf-count">{loading ? "—" : f.count}</span>
					</button>
				))}
			</div>
		</div>
	);

	// ── Row class for tinting ────────────────────────────────────────────
	const rowClassName = (rowData) => {
		if (rowData.Locked)                                                           return "admin-row--locked";
		if (rowData.Status === "Disabled")                                            return "admin-row--disabled";
		if (rowData.PwdExpiry === 0)                                                  return "admin-row--expired";
		if (rowData.PwdExpiry !== null && rowData.PwdExpiry !== undefined && rowData.PwdExpiry <= 3) return "admin-row--critical";
		if (rowData.PwdExpiry !== null && rowData.PwdExpiry !== undefined && rowData.PwdExpiry <= 7) return "admin-row--expiring";
		return "";
	};

	// ── Contextual empty state ───────────────────────────────────────────
	const emptyMessages = {
		all:      { icon: "pi-users",        text: "No users found in Active Directory." },
		active:   { icon: "pi-check-circle", text: "No active accounts found." },
		disabled: { icon: "pi-ban",          text: "No disabled accounts — all accounts are active.", good: true },
		locked:   { icon: "pi-lock",         text: "No locked accounts — all clear!",                 good: true },
		expiring: { icon: "pi-clock",        text: "No passwords expiring within 7 days — all clear!", good: true },
		expired:  { icon: "pi-times-circle", text: "No expired passwords — all clear!",               good: true },
		userpcs:  { icon: "pi-user",         text: ipsResolvedAt ? "No computers with an IP in 10.3.101.51 – 10.3.101.254." : "Resolving IP addresses…" },
		critical: { icon: "pi-server",       text: ipsResolvedAt ? "No critical PCs / servers found." : "Resolving IP addresses…" },
		online:   { icon: "pi-wifi",         text: statusCheckedAt ? "No computers are online right now." : "Checking which PCs are online…" },
		offline:  { icon: "pi-power-off",    text: statusCheckedAt ? "Every computer checked is online." : "Checking which PCs are online…", good: !!statusCheckedAt },
	};
	const em = emptyMessages[quickFilter] || emptyMessages.all;
	const emptyMessage = (
		<div className={`admin-empty${em.good ? " admin-empty--good" : ""}`}>
			<i className={`pi ${em.icon}`} />
			<p>{em.text}</p>
			{quickFilter !== "all" && (
				<button type="button" className="admin-empty-reset" onClick={() => setQuickFilter("all")}>
					<i className="pi pi-arrow-left" /> Show all accounts
				</button>
			)}
		</div>
	);


	return (
		<main className="admin-shell">
			<Toast ref={toastRef} position="top-right" />
			{/* ── Nav ─────────────────────────────────────────────────── */}
			<nav className="admin-nav" aria-label="Admin Console navigation">
				<div className="admin-nav__brand">
					<img src={GILogo} alt="Grid India" />
					<span className="admin-nav__brand-title">ERLDC SSO</span>
					<div className="admin-nav__brand-divider" />
					<span className="admin-badge">
						<i className="pi pi-shield" />
						Admin Console
					</span>
				</div>
				<div className="admin-nav__actions">
					<button type="button" className="admin-back-btn" onClick={() => navigate("/dashboard")}>
						<i className="pi pi-arrow-left" />
						Back to Dashboard
					</button>
					<Button
						className="dashboard-logout dashboard-logout--nav"
						icon="pi pi-sign-out"
						label="Logout"
						onClick={() => signOut().finally(() => navigate("/"))}
					/>
				</div>
			</nav>

			{/* ── Hero ─────────────────────────────────────────────────── */}
			<section className="admin-hero sso-banner">
				<div className="admin-hero__bg" aria-hidden="true">
					<NightSky stars={55} shooting={2} sparks={0} fireflies={10} />
				</div>
				<div className="admin-hero__content">
					<div className="admin-brand">
						<span className="admin-brand__mark">
							<img src={GILogo} alt="Grid India" className="admin-brand__logo" />
						</span>
						<div>
							<p className="admin-brand__eyebrow">
								<span className="admin-brand__eyebrow-dot" aria-hidden="true" />
								ERLDC, Grid India — Restricted Access
							</p>
							<h1>Active Directory Control</h1>
							<p className="admin-brand__copy">
								Manage user accounts, credentials, department assignments, and access privileges across the ERLDC network.
							</p>
						</div>
					</div>
					<div className="admin-hero__meta">
						<span className={`admin-hero__chip${loading ? " admin-hero__chip--busy" : ""}`}>
							<span className="admin-hero__pulse" aria-hidden="true" />
							{loading ? "Syncing with AD…" : "Directory online"}
						</span>
						{refreshLabel && (
							<span className="admin-hero__chip admin-hero__chip--muted">
								<i className="pi pi-clock" aria-hidden="true" />
								{refreshLabel}
							</span>
						)}
					</div>
				</div>
				<div className="admin-hero-stats">
					{(() => {
						const stats = activeTab === "users" ? [
							{ key: "all",      label: "Total Users",     count: totalUsers,    tone: "total",    icon: "pi-users" },
							{ key: "active",   label: "Active",          count: activeUsers,   tone: "active",   icon: "pi-check-circle" },
							{ key: "disabled", label: "Disabled",        count: disabledUsers, tone: "disabled", icon: "pi-ban" },
							{ key: "locked",   label: "Locked Out",      count: lockedUsers,   tone: "locked",   icon: "pi-lock" },
							{ key: "expiring", label: "Expiring ≤7d",    count: expiringUsers, tone: "expiring", icon: "pi-clock" },
							{ key: "expired",  label: "Pwd Expired",     count: expiredUsers,  tone: "expired",  icon: "pi-times-circle" },
						] : [
							{ key: "all",      label: "Total Computers", count: totalComputers,    tone: "total",    icon: "pi-desktop" },
							{ key: "active",   label: "Active",          count: activeComputers,   tone: "active",   icon: "pi-check-circle" },
							{ key: "disabled", label: "Disabled",        count: disabledComputers, tone: "disabled", icon: "pi-ban" },
							{ key: "userpcs",  label: "User PCs",        count: userPcComputers,   tone: "active",   icon: "pi-user" },
						];
						const base = stats[0].count || 0;
						return stats.map((stat, idx) => {
							const pct = base ? Math.round((stat.count / base) * 100) : 0;
							const isActive = quickFilter === stat.key;
							return (
								<button
									key={`${activeTab}-${stat.key}`}
									type="button"
									className={`admin-hero-stat admin-hero-stat--btn admin-stat--${stat.tone}${isActive ? " admin-hero-stat--active" : ""}`}
									style={{ "--i": idx, "--pct": `${loading ? 0 : pct}%` }}
									onClick={() => setQuickFilter(stat.key)}
									aria-pressed={isActive}
									title={`Filter table: ${stat.label}`}
								>
									<span className="admin-hero-stat__icon" aria-hidden="true"><i className={`pi ${stat.icon}`} /></span>
									<span className="admin-hero-stat__body">
										<span className="admin-hero-stat__value">{loading ? "—" : stat.count}</span>
										<span className="admin-hero-stat__label">{stat.label}</span>
									</span>
									<span className="admin-hero-stat__meter" aria-hidden="true"><span /></span>
									{isActive && <span className="admin-hero-stat__indicator"><i className="pi pi-filter-fill" /> Filtering</span>}
								</button>
							);
						});
					})()}
				</div>
			</section>

			{/* ── Workspace ────────────────────────────────────────────── */}
			<section className="admin-workspace">

				{/* ── Tab switcher ──────────────────────────────────────── */}
				<div className="admin-tab-bar">
					<button
						type="button"
						className={`admin-tab${activeTab === "users" ? " admin-tab--active" : ""}`}
						onClick={() => { setActiveTab("users"); setQuickFilter("all"); setDeptFilter(null); setDeviceTypeFilter(null); }}
					>
						<i className="pi pi-users" />
						User Accounts
						<span className="admin-tab__badge">{loading ? "—" : totalUsers}</span>
					</button>
					<button
						type="button"
						className={`admin-tab admin-tab--computer${activeTab === "computers" ? " admin-tab--active" : ""}`}
						onClick={() => { setActiveTab("computers"); setQuickFilter("all"); setDeptFilter(null); setDeviceTypeFilter(null); }}
					>
						<i className="pi pi-desktop" />
						Computer Accounts
						<span className="admin-tab__badge admin-tab__badge--computer">{loading ? "—" : totalComputers}</span>
					</button>
				</div>

				<div className="admin-section-heading">
					<div>
						<p><i className="pi pi-shield" aria-hidden="true" /> Restricted — IT Department Only</p>
						<h2>
							{activeTab === "users" ? "User Directory" : "Computer Directory"}
							{quickFilter !== "all" && (
								<span className="admin-filter-crumb">
									<i className="pi pi-filter-fill" />
									{{
										active:   "Active accounts",
										disabled: "Disabled accounts",
										locked:   "Locked-out accounts",
										expiring: "Expiring within 7 days",
										expired:  "Password expired",
										userpcs:  "User PCs (10.3.101.51 – .254)",
										critical: "Critical PCs / servers",
										criticalon:  "Servers / critical PCs online",
										criticaloff: "Servers / critical PCs not replying to ping",
										online:   "Online computers",
										offline:  "Offline or not replying",
									}[quickFilter]}
									<button type="button" className="admin-filter-crumb__clear" onClick={() => setQuickFilter("all")} title="Clear filter">
										<i className="pi pi-times" />
									</button>
								</span>
							)}
						</h2>
					</div>
					<span className="admin-section-heading__count">
						{loading ? "" : activeTab === "users"
							? `${filteredUsers.length} of ${totalUsers} users`
							: `${filteredComputers.length} of ${totalComputers} computers`
						}
					</span>
				</div>

				{/* ── IP refresh bar — Computers only ──────────────────── */}
				{activeTab === "computers" && (
					<div className="admin-ip-refresh-bar">
						<span className="admin-ip-refresh-bar__text">
							{ipsResolvedAt
								? `IP addresses last refreshed: ${ipsResolvedAt.toLocaleTimeString()}`
								: (ipsLoading ? "Resolving IP addresses…" : "IP addresses not yet resolved")}
						</span>
						<button className="software-refresh-btn" onClick={fetchComputerIps} disabled={ipsLoading} title="Re-resolve DNS for every computer account">
							<i className={`pi ${ipsLoading ? "pi-spin pi-spinner" : "pi-refresh"}`} /> {ipsLoading ? "Refreshing…" : "Refresh IPs"}
						</button>
						<span className="admin-ip-refresh-bar__text" style={{ marginLeft: 12 }}>
							{statusLoading
								? "Checking online status…"
								: statusCheckedAt
									? `Online status as of ${statusCheckedAt.toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}`
									: "Online status never checked — click Refresh Status"}
						</span>
						<button className="software-refresh-btn" onClick={() => fetchComputerStatus(true)} disabled={statusLoading} title="Re-check which computers are online, and who is signed in to user PCs. Servers and critical PCs are only pinged.">
							<i className={`pi ${statusLoading ? "pi-spin pi-spinner" : "pi-wifi"}`} /> {statusLoading ? "Checking…" : "Refresh Status"}
						</button>
					</div>
				)}

				{/* Single shared popup menu for all user action triggers */}
				<Menu
					model={menuItems}
					popup
					ref={actionMenuRef}
					onHide={closeActionMenu}
					appendTo={document.body}
					className="admin-action-menu"
				/>
				{/* Shared popup menu for computer actions */}
				<Menu
					model={computerMenuItems}
					popup
					ref={computerActionMenuRef}
					onHide={closeActionMenu}
					appendTo={document.body}
					className="admin-action-menu"
				/>

				{/* ── BULK TOOLBAR — Users ─────────────────────────────── */}
				{activeTab === "users" && selectedRows.length > 0 && (
					<div className="admin-bulk-bar">
						<span className="admin-bulk-bar__count">
							<i className="pi pi-check-square" />
							{selectedRows.length} user{selectedRows.length !== 1 ? "s" : ""} selected
						</span>
						<div className="admin-bulk-bar__actions">
							<button className="admin-bulk-btn admin-bulk-btn--enable"  onClick={() => handleBulkAction("enable")}         disabled={submitting}><i className="pi pi-check-circle" /> Enable All</button>
							<button className="admin-bulk-btn admin-bulk-btn--disable" onClick={() => handleBulkAction("disable")}        disabled={submitting}><i className="pi pi-ban" /> Disable All</button>
							<button className="admin-bulk-btn admin-bulk-btn--unlock"  onClick={() => handleBulkAction("unlock")}         disabled={submitting}><i className="pi pi-lock-open" /> Unlock All</button>
							<button className="admin-bulk-btn admin-bulk-btn--warning" onClick={() => handleBulkAction("force_pwd_change")} disabled={submitting}><i className="pi pi-refresh" /> Force Pwd Change</button>
						</div>
						<button className="admin-bulk-bar__clear" onClick={() => setSelectedRows([])} title="Clear selection"><i className="pi pi-times" /></button>
					</div>
				)}

				{/* ── BULK TOOLBAR — Computers (shutdown/restart) ────────── */}
				{activeTab === "computers" && selectedComputers.length > 0 && (
					<div className="admin-bulk-bar admin-bulk-bar--computers">
						<span className="admin-bulk-bar__count">
							<i className="pi pi-desktop" />
							{selectedComputers.length} computer{selectedComputers.length !== 1 ? "s" : ""} selected
						</span>
						{blockedSelection.length > 0 && (
							<span className="admin-bulk-bar__count" role="status" title={blockedSelection.map(c => c.Name?.replace(/\$$/, "")).join(", ")}>
								<i className="pi pi-lock" />
								{ipsLoading ? "Checking IP addresses…" : `${blockedSelection.length} not a user PC — actions blocked`}
								{!ipsLoading && (
									<button className="admin-bulk-btn" onClick={() => setSelectedComputers(selectedComputers.filter(c => !blockedSelection.includes(c)))}>
										Deselect {blockedSelection.length === 1 ? "it" : "them"}
									</button>
								)}
							</span>
						)}
						<div className="admin-bulk-bar__actions">
							<button className="admin-bulk-btn admin-bulk-btn--shutdown" onClick={() => handleBulkShutdown("shutdown")} disabled={submitting || blockedSelection.length > 0}>
								<i className="pi pi-power-off" /> Shutdown All
							</button>
							<button className="admin-bulk-btn admin-bulk-btn--restart" onClick={() => handleBulkShutdown("restart")} disabled={submitting || blockedSelection.length > 0}>
								<i className="pi pi-refresh" /> Restart All
							</button>
							<button className="admin-bulk-btn admin-bulk-btn--install" onClick={() => openInstallSoftwareDialog(null, true)} disabled={submitting || blockedSelection.length > 0}>
								<i className="pi pi-box" /> Install Software
							</button>
							<button className="admin-bulk-btn admin-bulk-btn--updates" onClick={handleBulkInstallUpdates} disabled={submitting || blockedSelection.length > 0}>
								<i className="pi pi-cloud-download" /> Install Updates
							</button>
						</div>
						<button className="admin-bulk-bar__clear" onClick={() => setSelectedComputers([])} title="Clear selection"><i className="pi pi-times" /></button>
					</div>
				)}

				{/* ── USER ACCOUNTS TABLE ─────────────────────────────── */}
				{activeTab === "users" && (
					<DataTable
						value={filteredUsers}
						loading={loading}
						filters={filters}
						globalFilterFields={["Name", "Emp_id", "Department", "Mail", "Mobile", "Status", "PwdExpiry"]}
						header={tableHeader}
						emptyMessage={emptyMessage}
						rowClassName={rowClassName}
						paginator
						rows={15}
						rowsPerPageOptions={[15, 30, 50]}
						stripedRows
						showGridlines
						sortMode="multiple"
						className="admin-table"
						selection={selectedRows}
						onSelectionChange={e => setSelectedRows(e.value)}
						dataKey="Emp_id"
					>
						<Column selectionMode="multiple" style={{ width: "3rem" }} />
						<Column header="#" body={rowNumBody} style={{ width: "3rem", textAlign: "center" }} />
						<Column field="Name"       header="Employee Name"  body={nameBody}   sortable style={{ width: "17%" }} />
						<Column field="Emp_id"     header="Username / ID"  body={empidBody}  sortable style={{ width: "10%" }} />
						<Column field="Department" header="Department"      body={deptBody}   sortable style={{ width: "18%" }} />
						<Column field="Mail"       header="E-Mail Address"  body={mailBody}   sortable style={{ width: "20%" }} />
						<Column field="Mobile"     header="Phone"           sortable          style={{ width: "10%" }} />
						<Column field="Status"     header="Status"          body={statusBody}    sortable align="center" style={{ width: "9%" }} />
						<Column field="PwdExpiry"  header="Pwd Expiry"       body={pwdExpiryBody} sortable align="center" style={{ width: "8%" }} />
						<Column header="Actions"   body={actionBody}         align="center"       style={{ width: "130px", minWidth: "130px" }} />
					</DataTable>
				)}

				{/* ── SOFTWARE REPOSITORY PANEL ────────────────────────── */}
				{activeTab === "computers" && (
					<div className="software-repo-panel">
						<div className="software-repo-header" onClick={() => { setSoftwareRepoOpen(!softwareRepoOpen); }}>
							<div style={{ display: "flex", alignItems: "center", gap: 10 }}>
								<i className="pi pi-server" style={{ fontSize: "1.1rem", color: "var(--sso-info)" }} />
								<span style={{ fontWeight: 800, fontSize: "0.92rem", color: "var(--sso-ink)" }}>Software Repository</span>
								<span className="software-repo-badge">{softwareRepoFiles.length} installer{softwareRepoFiles.length !== 1 ? "s" : ""}</span>
								{softwareRepoFiles.some(f => f.status === "pending") && <span className="sa-chip sa-chip--amber"><i className="pi pi-lock" /> {softwareRepoFiles.filter(f => f.status === "pending").length} locked</span>}
							</div>
							<i className={`pi ${softwareRepoOpen ? "pi-chevron-up" : "pi-chevron-down"}`} style={{ color: "var(--sso-ink-3)" }} />
						</div>
						{softwareRepoOpen && (
							<div className="software-repo-body">
								<div className="software-repo-toolbar">
									<label className="software-upload-btn">
										<i className={`pi ${uploadingFile ? "pi-spin pi-spinner" : "pi-upload"}`} />
										{uploadingFile ? "Uploading..." : "Upload Installer"}
										<input type="file" accept=".msi,.exe,.msp,.msu" onChange={handleUploadInstaller} disabled={uploadingFile} style={{ display: "none" }} />
									</label>
									<button className="software-refresh-btn" onClick={fetchSoftwareRepo} disabled={softwareRepoLoading}>
										<i className={`pi ${softwareRepoLoading ? "pi-spin pi-spinner" : "pi-refresh"}`} /> Refresh
									</button>
								</div>
								{softwareRepoFiles.length === 0 && !softwareRepoLoading && (
									<div className="software-repo-empty">
										<i className="pi pi-inbox" style={{ fontSize: "2rem", color: "var(--sso-ink-3)" }} />
										<p>No installers in repository yet. Upload .msi or .exe files to get started.</p>
									</div>
								)}
								{softwareRepoFiles.length > 0 && (
									<div className="software-repo-grid">
										{softwareRepoFiles.map(f => (
											<div key={f.name} className="software-repo-card">
												<div className="software-repo-card__icon">
													<i className={`pi ${f.extension === ".msi" ? "pi-box" : "pi-file"}`} />
												</div>
												<div className="software-repo-card__info">
													<strong title={f.name}>{f.name}</strong>
													<span>{f.sizeMB} MB · {f.extension.toUpperCase()}</span>
													<InstallerState file={f} me={installMe} onApprove={file => setStepUp(approveFileStep(file))} onReject={handleRejectInstaller} />
												</div>
												<button className="software-repo-card__delete" onClick={() => handleDeleteInstaller(f.name)} title="Delete">
													<i className="pi pi-trash" />
												</button>
											</div>
										))}
									</div>
								)}
							</div>
						)}
					</div>
				)}

				{activeTab === "computers" && (
					<InstallRequests requests={installRequests} files={softwareRepoFiles} me={installMe} loading={installReqLoading}
						error={installReqError} onRefresh={refreshInstalls} onApprove={setStepUp} onStop={handleStopRequest} />
				)}

				{/* ── PRINTERS PANEL ───────────────────────────────────── */}
				{activeTab === "computers" && (
					<div className="software-repo-panel">
						<div className="software-repo-header" onClick={() => setPrintersOpen(!printersOpen)}>
							<div style={{ display: "flex", alignItems: "center", gap: 10 }}>
								<i className="pi pi-print" style={{ fontSize: "1.1rem", color: "var(--sso-info)" }} />
								<span style={{ fontWeight: 800, fontSize: "0.92rem", color: "var(--sso-ink)" }}>Printers</span>
								<span className="software-repo-badge">{printersLoading ? "Loading…" : printersError ? "Unavailable" : `${printers.length} printer${printers.length !== 1 ? "s" : ""}`}</span>
							</div>
							<i className={`pi ${printersOpen ? "pi-chevron-up" : "pi-chevron-down"}`} style={{ color: "var(--sso-ink-3)" }} />
						</div>
						{printersOpen && (
							<div className="software-repo-body">
								<div className="software-repo-toolbar">
									<button className="software-refresh-btn" onClick={fetchPrinters} disabled={printersLoading}>
										<i className={`pi ${printersLoading ? "pi-spin pi-spinner" : "pi-refresh"}`} /> Refresh
									</button>
								</div>
								<DataTable value={printers} loading={printersLoading} dataKey="Share" stripedRows showGridlines className="admin-table"
									emptyMessage={printersError || "No printers are shared in Active Directory."}>
									<Column header="#"       body={rowNumBody} style={{ width: "3.5rem", textAlign: "center" }} />
									<Column field="Name"     header="Printer Name" sortable body={p => <span className="admin-name-cell"><i className="pi pi-print" style={{ color: "var(--sso-info)" }} />{p.Name}</span>} />
									<Column field="Port"     header="IP Address / Port" sortable body={p => computerIpBody({ IP: p.Port, Emp_id: p.Share })} />
									<Column field="Driver"   header="Driver" sortable />
									<Column field="Server"   header="Print Server" sortable />
									<Column field="Duplex"   header="Two-sided" sortable align="center" body={p => p.Duplex ? "Yes" : "No"} />
								</DataTable>
							</div>
						)}
					</div>
				)}

				{/* ── COMPUTER ACCOUNTS TABLE ─────────────────────────── */}
				{activeTab === "computers" && (
					<DataTable
						value={filteredComputers}
						loading={loading}
						header={tableHeader}
						emptyMessage={
							<div className="admin-empty admin-empty--good">
								<i className="pi pi-desktop" />
								<p>No computer accounts found.</p>
							</div>
						}
						rowClassName={(rowData) => rowData.Status === "Disabled" ? "admin-row--disabled" : ""}
						paginator
						rows={15}
						rowsPerPageOptions={[15, 30, 50]}
						stripedRows
						showGridlines
						sortMode="multiple"
						className="admin-table admin-table--computers"
						selection={selectedComputers}
						onSelectionChange={e => setSelectedComputers(e.value)}
						dataKey="Emp_id"
					>
						<Column selectionMode="multiple" style={{ width: "3rem" }} />
						<Column header="#"              body={rowNumBody}         style={{ width: "3.5rem", textAlign: "center" }} />
						<Column field="Name"            header="Computer Name"    body={computerNameBody} sortable style={{ width: "14%" }} />
						<Column field="DeviceType"      header="Device Type"      body={computerDeviceBody} sortable style={{ width: "13%" }} />
						<Column field="DNSHostName"      header="DNS Hostname"     body={computerDnsBody}  sortable style={{ width: "13%" }} />
						<Column field="IP"              header="IP Address"       body={computerIpBody}    sortable style={{ width: "10%" }} />
						<Column field="OS"              header="Operating System" body={computerOsBody}   sortable style={{ width: "12%" }} />
						<Column field="Online"          header="Online"           body={computerOnlineBody} sortable align="center" style={{ width: "8%" }} />
						<Column field="LoggedOnUser"    header="Signed-in User"   body={loggedOnUserBody} sortable style={{ width: "13%" }} />
						<Column field="Status"          header="Status"          body={statusBody}       sortable align="center" style={{ width: "8%" }} />
						<Column header="Actions"        body={computerActionBody} align="center"          style={{ width: "130px", minWidth: "130px" }} />
					</DataTable>
				)}
			</section>

			{/* ── Create / Edit Dialog ─────────────────────────────────── */}
			<Dialog
				visible={userDialog}
				style={{ width: "480px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(255,255,255,0.18)", backdropFilter: "blur(8px)", fontSize: "1.2rem" }}>
							<i className={isEdit ? "pi pi-pencil" : "pi pi-user-plus"} style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>{isEdit ? "Edit User Details" : "Create New AD User"}</span>
					</div>
				}
				modal
				className="admin-dialog"
				onHide={hideAll}
			>
				<div className="admin-field">
					<label>Full Name *</label>
					<InputText value={formData.name} onChange={e => setFormData({ ...formData, name: e.target.value })} autoFocus placeholder="e.g. Rajesh Kumar" />
				</div>
				<div className="admin-field">
					<label>Username / Employee ID *</label>
					<InputText value={formData.username} onChange={e => setFormData({ ...formData, username: e.target.value })} disabled={isEdit} placeholder="e.g. 10045" />
				</div>
				<div className="admin-field">
					<label>Department {isEdit && <span style={{ color: '#64748b', fontWeight: 400, textTransform: 'none', fontSize: '0.78rem' }}>(changing moves user to new OU)</span>}</label>
					<Dropdown value={formData.department} options={DEPARTMENTS} onChange={e => setFormData({ ...formData, department: e.value })} placeholder="Select a Department" />
				</div>
				<div className="admin-field">
					<label>Job Title</label>
					<InputText value={formData.title} onChange={e => setFormData({ ...formData, title: e.target.value })} placeholder="e.g. Senior Engineer (IT)" />
				</div>
				<div className="admin-field">
					<label>Description</label>
					<InputText value={formData.description} onChange={e => setFormData({ ...formData, description: e.target.value })} placeholder="e.g. System Administrator" />
				</div>
				<div className="admin-field">
					<label>Email Address</label>
					<InputText type="email" value={formData.email} onChange={e => setFormData({ ...formData, email: e.target.value })} placeholder="e.g. user@grid-india.in" />
				</div>
				<div className="admin-field">
					<label>Phone Number</label>
					<InputText value={formData.phone} onChange={e => setFormData({ ...formData, phone: e.target.value })} placeholder="e.g. +91-11-XXXXXXXX" />
				</div>
				{!isEdit && (
					<div className="admin-field">
						<label>Initial Password *</label>
						<InputText type="password" value={formData.password} onChange={e => setFormData({ ...formData, password: e.target.value })} placeholder="Min 8 chars, mixed case + digit + symbol" />
					</div>
				)}
				<div className="admin-dialog-footer">
					<Button label="Cancel" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={hideAll} disabled={submitting} />
					<Button label={isEdit ? "Save Changes" : "Create User"} icon="pi pi-check" className="admin-save-btn" onClick={handleSaveUser} loading={submitting} />
				</div>
			</Dialog>

			{/* ── Reset Password Dialog ────────────────────────────────── */}
			<Dialog
				visible={pwdDialog}
				style={{ width: "420px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(255,255,255,0.18)", fontSize: "1.2rem" }}>
							<i className="pi pi-key" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>Force Reset Password</span>
					</div>
				}
				modal
				className="admin-dialog"
				onHide={hideAll}
			>
				<div className="admin-confirm-box" style={{ background: "rgba(220,38,38,0.05)", borderColor: "rgba(220,38,38,0.15)", marginBottom: "1.25rem" }}>
					<i className="pi pi-user" style={{ fontSize: "1.4rem", color: "var(--sso-danger)" }} />
					<div>
						<strong>{selectedUser?.Name}</strong>
						<p>ID: <code>{selectedUser?.Emp_id}</code> &nbsp;·&nbsp; {selectedUser?.Department}</p>
					</div>
				</div>
				<div className="admin-field">
					<label>New Password *</label>
					<InputText type="password" value={formData.password} onChange={e => setFormData({ ...formData, password: e.target.value })} placeholder="Min 8 chars, mixed case + digit + symbol" autoFocus />
				</div>
				<div className="admin-dialog-footer">
					<Button label="Cancel" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={hideAll} disabled={submitting} />
					<Button label="Reset Password" icon="pi pi-check" className="admin-save-btn" onClick={handleResetPassword} loading={submitting} />
				</div>
			</Dialog>

			{/* ── Delete Confirm Dialog ────────────────────────────────── */}
			<Dialog
				visible={delDialog}
				style={{ width: "440px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(255,255,255,0.18)", fontSize: "1.2rem" }}>
							<i className="pi pi-trash" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>Confirm Permanent Delete</span>
					</div>
				}
				modal
				className="admin-dialog"
				onHide={hideAll}
			>
				<div className="admin-confirm-box">
					<i className="pi pi-exclamation-triangle" />
					<div>
						<strong>This action cannot be undone.</strong>
						<p>The user <b>{selectedUser?.Name}</b> ({selectedUser?.Emp_id}) will be permanently removed from Active Directory.</p>
					</div>
				</div>
				<div className="admin-dialog-footer">
					<Button label="Cancel — Keep User" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={hideAll} disabled={submitting} />
					<Button label="Delete Permanently" icon="pi pi-trash" className="admin-confirm-danger" onClick={handleDeleteUser} loading={submitting} />
				</div>
			</Dialog>

			{/* ── Unlock Account Dialog ─────────────────────────────────── */}
			<Dialog
				visible={unlockDialog}
				style={{ width: "440px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(255,255,255,0.18)", fontSize: "1.2rem" }}>
							<i className="pi pi-lock-open" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>Unlock Account</span>
					</div>
				}
				modal
				className="admin-dialog"
				onHide={hideAll}
			>
				<div className="admin-confirm-box" style={{ background: "rgba(251,191,36,0.07)", borderColor: "rgba(251,191,36,0.25)", marginBottom: "1.25rem" }}>
					<i className="pi pi-lock" style={{ fontSize: "1.4rem", color: "var(--sso-warning)" }} />
					<div>
						<strong>{selectedUser?.Name}</strong>
						<p>ID: <code>{selectedUser?.Emp_id}</code> &nbsp;·&nbsp; {selectedUser?.Department}</p>
						<p style={{ marginTop: "6px", fontSize: "0.82rem", color: "var(--sso-warning)" }}>
							This account is currently <b>locked out</b> due to repeated failed login attempts.
							Clicking <b>Unlock</b> will immediately clear the lockout and allow the user to log in again.
						</p>
					</div>
				</div>
				<div className="admin-dialog-footer">
					<Button label="Cancel" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={hideAll} disabled={submitting} />
					<Button
						label="Unlock Account"
						icon="pi pi-lock-open"
						className="admin-save-btn"
						style={{ background: "linear-gradient(135deg, #d97706, #f59e0b)", borderColor: "#d97706" }}
						onClick={handleUnlockUser}
						loading={submitting}
					/>
				</div>
			</Dialog>

			{/* ── User Detail Panel ──────────────────────────────────── */}
			<Dialog
				visible={detailDialog}
				style={{ width: "560px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(255,255,255,0.18)", fontSize: "1.2rem" }}>
							<i className="pi pi-id-card" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>Full Profile — {selectedUser?.Name}</span>
					</div>
				}
				modal
				className="admin-dialog"
				onHide={hideAll}
			>
				{detailLoading && <div style={{ padding: "40px", textAlign: "center", color: "var(--sso-ink-3)" }}><i className="pi pi-spin pi-spinner" style={{ fontSize: "2rem" }} /></div>}
				{detailData?.error && <div style={{ padding: "20px", color: "var(--sso-danger)" }}>Error: {detailData.error}</div>}
				{detailData && !detailData.error && (
					<div className="admin-detail-grid">
						{[
							["Employee ID", detailData.Emp_id, "pi-id-badge"],
							["Full Name", detailData.Name, "pi-user"],
							["Department", detailData.Department, "pi-building"],
							["Job Title", detailData.Title || "—", "pi-briefcase"],
							["Email", detailData.Mail || "—", "pi-envelope"],
							["Phone", detailData.Mobile || "—", "pi-phone"],
							["Account Status", detailData.Status + (detailData.Locked ? " (Locked)" : ""), "pi-shield"],
							["Pwd Expiry", detailData.PwdExpiry !== null && detailData.PwdExpiry !== undefined ? `${detailData.PwdExpiry} day(s)` : (detailData.NeverExpires ? "Never Expires" : "Unknown"), "pi-clock"],
							["Pwd Last Set", detailData.PwdLastSet || "—", "pi-key"],
							["Must Change Pwd", detailData.MustChangePwd ? "Yes — at next login" : "No", "pi-refresh"],
							["Failed Login Attempts", detailData.BadPwdCount || "0", "pi-times-circle"],
							["Last Bad Pwd Time", detailData.BadPwdTime || "—", "pi-calendar-times"],
							["Last Logon", detailData.LastLogon || "Never recorded", "pi-sign-in"],
							["Account Created", detailData.WhenCreated || "—", "pi-plus-circle"],
							["Description", detailData.Description || "—", "pi-info-circle"],
						].map(([label, val, icon]) => (
							<div key={label} className="admin-detail-row">
								<span className="admin-detail-label"><i className={`pi ${icon}`} />&nbsp;{label}</span>
								<span className="admin-detail-val">{val}</span>
							</div>
						))}
						{detailData.Groups?.length > 0 && (
							<div className="admin-detail-row admin-detail-row--full">
								<span className="admin-detail-label"><i className="pi pi-users" />&nbsp;AD Groups</span>
								<div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
									{detailData.Groups.map(g => <span key={g} className="admin-dept-badge">{g}</span>)}
								</div>
							</div>
						)}
					</div>
				)}
				<div className="admin-dialog-footer">
					<Button label="Edit User" icon="pi pi-pencil" className="admin-save-btn" onClick={() => { hideAll(); openEditUser(selectedUser); }} />
					<Button label="Close" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={hideAll} />
				</div>
			</Dialog>

			{/* ── Force Password Change Dialog ───────────────────────── */}
			<Dialog
				visible={forceChangeDialog}
				style={{ width: "420px" }}
				header={<div style={{ display: "flex", alignItems: "center", gap: 12 }}><span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(255,255,255,0.18)", fontSize: "1.2rem" }}><i className="pi pi-refresh" style={{ color: "#fff" }} /></span><span style={{ color: "#fff", fontWeight: 900 }}>Force Password Change</span></div>}
				modal className="admin-dialog" onHide={hideAll}
			>
				<div className="admin-confirm-box" style={{ background: "rgba(234,88,12,0.07)", borderColor: "rgba(234,88,12,0.25)" }}>
					<i className="pi pi-exclamation-triangle" style={{ color: "var(--sso-warning)" }} />
					<div>
						<strong>{selectedUser?.Name}</strong>
						<p>The user will be required to change their password the next time they log in. Their current session will not be interrupted.</p>
					</div>
				</div>
				<div className="admin-dialog-footer">
					<Button label="Cancel" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={hideAll} disabled={submitting} />
					<Button label="Force Change" icon="pi pi-refresh" className="admin-save-btn" style={{ background: "linear-gradient(135deg,#ea580c,#c2410c)" }} onClick={handleForcePasswordChange} loading={submitting} />
				</div>
			</Dialog>

			{/* ── Send Reset OTP Dialog ──────────────────────────────── */}
			<Dialog
				visible={sendOtpDialog}
				style={{ width: "420px" }}
				header={<div style={{ display: "flex", alignItems: "center", gap: 12 }}><span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(255,255,255,0.18)", fontSize: "1.2rem" }}><i className="pi pi-envelope" style={{ color: "#fff" }} /></span><span style={{ color: "#fff", fontWeight: 900 }}>Send Password Reset OTP</span></div>}
				modal className="admin-dialog" onHide={hideAll}
			>
				{!otpResult ? (
					<>
						<div className="admin-confirm-box" style={{ background: "rgba(16,185,129,0.07)", borderColor: "rgba(16,185,129,0.25)" }}>
							<i className="pi pi-send" style={{ color: "var(--sso-success)" }} />
							<div>
								<strong>{selectedUser?.Name} ({selectedUser?.Emp_id})</strong>
								<p>An OTP email will be sent to the user's registered address so they can reset their own password.</p>
							</div>
						</div>
						<div className="admin-dialog-footer">
							<Button label="Cancel" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={hideAll} disabled={submitting} />
							<Button label="Send OTP Email" icon="pi pi-send" className="admin-save-btn" style={{ background: "linear-gradient(135deg,#059669,#047857)" }} onClick={handleSendResetOtp} loading={submitting} />
						</div>
					</>
				) : (
					<>
						<div className="admin-confirm-box" style={{ background: "rgba(16,185,129,0.09)", borderColor: "rgba(16,185,129,0.28)" }}>
							<i className="pi pi-check-circle" style={{ color: "var(--sso-success)", fontSize: "1.8rem" }} />
							<div>
								<strong>OTP Sent Successfully</strong>
								<p>Email sent to: <b>{otpResult.masked_email}</b></p>
								{otpResult.is_fallback && <p style={{ color: "var(--sso-warning)", marginTop: 4 }}>⚠ No email on file — sent to IT helpdesk instead.</p>}
								<p style={{ marginTop: 4 }}>Expires in: {Math.floor(otpResult.expires_in / 60)} minutes</p>
							</div>
						</div>
						<div className="admin-dialog-footer">
							<Button label="Done" icon="pi pi-check" className="admin-save-btn" onClick={hideAll} />
						</div>
					</>
				)}
			</Dialog>

			{/* ── Computer Delete Confirm Dialog ───────────────────── */}
			<Dialog
				visible={computerDelDialog}
				style={{ width: "440px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(255,255,255,0.18)", fontSize: "1.2rem" }}>
							<i className="pi pi-trash" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>Delete Computer Account</span>
					</div>
				}
				modal
				className="admin-dialog"
				onHide={hideAll}
			>
				<div className="admin-confirm-box">
					<i className="pi pi-exclamation-triangle" />
					<div>
						<strong>This action cannot be undone.</strong>
						<p>The computer account <b>{selectedUser?.Name}</b> ({selectedUser?.Emp_id}) will be permanently removed from Active Directory.</p>
						<p style={{ marginTop: 6, fontSize: "0.82rem", color: "var(--sso-ink-3)" }}>
							<i className="pi pi-desktop" style={{ marginRight: 4, color: "var(--sso-info)" }} />
							{selectedUser?.DNSHostName || "No DNS hostname recorded"}
						</p>
					</div>
				</div>
				<div className="admin-dialog-footer">
					<Button label="Cancel — Keep Account" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={hideAll} disabled={submitting} />
					<Button label="Delete Permanently" icon="pi pi-trash" className="admin-confirm-danger" onClick={handleDeleteComputer} loading={submitting} />
				</div>
			</Dialog>

			{/* ── Computer Detail Dialog ───────────────────────────── */}
			<Dialog
				visible={computerDetailDialog}
				style={{ width: "520px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(255,255,255,0.18)", fontSize: "1.2rem" }}>
							<i className="pi pi-desktop" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>Computer Details — {computerDetailData?.Name?.replace(/\$$/, "")}</span>
					</div>
				}
				modal
				className="admin-dialog admin-dialog--computer"
				onHide={hideAll}
			>
				{computerDetailData && (
					<div className="admin-detail-grid">
						{[
							["Account Name",     computerDetailData.Emp_id,                             "pi-id-badge"],
							["Computer Name",    computerDetailData.Name?.replace(/\$$/, "") || "—",    "pi-desktop"],
							["Device Type",      [computerDetailData.DeviceType, computerDetailData.Device?.detail].filter(Boolean).join(" — "), computerDetailData.Device?.icon || "pi-desktop"],
							["OU / Department",  computerDetailData.Department,                         "pi-building"],
							["DNS Hostname",     computerDetailData.DNSHostName || "—",                 "pi-globe"],
							["Operating System", computerDetailData.OS || "—",                          "pi-microsoft"],
							["OS Version",       computerDetailData.OSVersion || "—",                   "pi-info-circle"],
							["Description",      computerDetailData.Description || "—",                 "pi-align-left"],
							["Location",         computerDetailData.Location || "—",                    "pi-map-marker"],
							["Account Status",   computerDetailData.Status + (computerDetailData.Locked ? " (Locked)" : ""), "pi-shield"],
						].map(([label, val, icon]) => (
							<div key={label} className="admin-detail-row">
								<span className="admin-detail-label"><i className={`pi ${icon}`} />&nbsp;{label}</span>
								<span className="admin-detail-val">{val}</span>
							</div>
						))}
					</div>
				)}
				<div className="admin-dialog-footer">
					<Button label="Close" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={hideAll} />
					<Button label="Edit Computer" icon="pi pi-pencil" className="admin-save-btn" onClick={() => { hideAll(); openEditComputer(computerDetailData); }} />
				</div>
			</Dialog>

			{/* ── Manage AD Groups Dialog ────────────────────────────── */}
			<Dialog
				visible={groupDialog}
				style={{ width: "560px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(255,255,255,0.18)", fontSize: "1.2rem" }}>
							<i className="pi pi-users" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>AD Group Membership — {selectedUser?.Name}</span>
					</div>
				}
				modal
				className="admin-dialog"
				onHide={hideAll}
			>
				<div style={{ marginBottom: 14 }}>
					<span className="admin-search" style={{ width: "100%" }}>
						<i className="pi pi-search" style={{ color: "var(--sso-ink-3)" }} />
						<InputText
							value={groupSearchVal}
							onChange={e => setGroupSearchVal(e.target.value)}
							placeholder="Search AD groups…"
							style={{ width: "100%" }}
						/>
					</span>
				</div>

				<div style={{ maxHeight: "320px", overflowY: "auto", border: "1px solid #e2e8f0", borderRadius: 8 }}>
					{groupsLoading ? (
						<div style={{ padding: 30, textAlign: "center", color: "var(--sso-ink-3)" }}><i className="pi pi-spin pi-spinner" style={{ fontSize: "1.4rem" }} /></div>
					) : (
						allGroups
							.filter(g => !groupSearchVal || g.CN.toLowerCase().includes(groupSearchVal.toLowerCase()))
							.map(g => {
								const isMember = (selectedUser?._groups || []).includes(g.CN);
								return (
									<div key={g.CN} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", borderBottom: "1px solid #f1f5f9" }}>
										<div>
											<strong style={{ fontSize: "0.88rem", color: "var(--sso-ink)" }}>{g.CN}</strong>
											{g.Description && <span style={{ display: "block", fontSize: "0.76rem", color: "var(--sso-ink-3)" }}>{g.Description}</span>}
										</div>
										{isMember ? (
											<Button
												label="Remove"
												icon="pi pi-minus-circle"
												className="p-button-outlined p-button-danger p-button-sm"
												onClick={() => handleRemoveFromGroup(g.CN)}
												loading={groupActionLoading}
											/>
										) : (
											<Button
												label="Add"
												icon="pi pi-plus-circle"
												className="p-button-outlined p-button-success p-button-sm"
												onClick={() => handleAddToGroup(g.CN)}
												loading={groupActionLoading}
											/>
										)}
									</div>
								);
							})
					)}
				</div>

				<div className="admin-dialog-footer">
					<Button label="Done" icon="pi pi-check" className="admin-save-btn" onClick={hideAll} />
				</div>
			</Dialog>

			{/* ── Password Never Expires Dialog ───────────────────────── */}
			<Dialog
				visible={pwdExpiryDialog}
				style={{ width: "440px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(255,255,255,0.18)", fontSize: "1.2rem" }}>
							<i className="pi pi-verified" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>Password Expiry Policy</span>
					</div>
				}
				modal
				className="admin-dialog"
				onHide={hideAll}
			>
				<div className="admin-confirm-box" style={{ background: "rgba(14,165,233,0.07)", borderColor: "rgba(14,165,233,0.25)" }}>
					<i className="pi pi-user" style={{ fontSize: "1.4rem", color: "var(--sso-info)" }} />
					<div>
						<strong>{pwdExpiryTarget?.Name}</strong>
						<p>Current setting: <b>{pwdExpiryTarget?.PwdExpiry === null ? "Never Expires" : "Normal Domain Policy"}</b></p>
					</div>
				</div>

				<p style={{ fontSize: "0.88rem", color: "var(--sso-ink-2)", margin: "14px 0" }}>Choose password expiry rule for this user:</p>

				<div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
					<Button
						label="Set Password to Never Expire"
						icon="pi pi-verified"
						className="admin-save-btn"
						style={{ background: "linear-gradient(135deg, #0284c7, #0369a1)" }}
						onClick={() => handleTogglePwdExpiry(true)}
						loading={submitting}
					/>
					<Button
						label="Follow Normal Domain Expiry Policy"
						icon="pi pi-clock"
						className="p-button-outlined p-button-secondary"
						onClick={() => handleTogglePwdExpiry(false)}
						loading={submitting}
					/>
				</div>

				<div className="admin-dialog-footer">
					<Button label="Cancel" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={hideAll} disabled={submitting} />
				</div>
			</Dialog>

			{/* ── Set Account Expiry Date Dialog ──────────────────────── */}
			<Dialog
				visible={acctExpiryDialog}
				style={{ width: "420px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(255,255,255,0.18)", fontSize: "1.2rem" }}>
							<i className="pi pi-calendar" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>Set Account Expiry Date</span>
					</div>
				}
				modal
				className="admin-dialog"
				onHide={hideAll}
			>
				<div className="admin-field">
					<label>Expiry Date (YYYY-MM-DD)</label>
					<InputText
						type="date"
						value={acctExpiryDate}
						onChange={e => setAcctExpiryDate(e.target.value)}
						disabled={acctExpiryLoading}
					/>
					<small style={{ color: "var(--sso-ink-3)", marginTop: 4, display: "block" }}>Leave blank to remove expiry (account never expires).</small>
				</div>

				<div className="admin-dialog-footer">
					<Button label="Cancel" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={hideAll} disabled={submitting} />
					<Button label="Save Expiry Date" icon="pi pi-check" className="admin-save-btn" onClick={handleSetAcctExpiry} loading={submitting} />
				</div>
			</Dialog>

			{/* ── Bulk Operations Result Dialog ──────────────────────── */}
			<Dialog
				visible={bulkResultDialog}
				style={{ width: "480px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(255,255,255,0.18)", fontSize: "1.2rem" }}>
							<i className="pi pi-check-square" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>Bulk Action Completed</span>
					</div>
				}
				modal
				className="admin-dialog"
				onHide={hideAll}
			>
				{bulkResult && (
					<div>
						<div className="admin-confirm-box" style={{ background: "rgba(16,185,129,0.08)", borderColor: "rgba(16,185,129,0.25)" }}>
							<i className="pi pi-check-circle" style={{ color: "var(--sso-success)", fontSize: "1.6rem" }} />
							<div>
								<strong>{bulkResult.success?.length || 0} accounts updated successfully</strong>
								{bulkResult.failed?.length > 0 && (
									<p style={{ color: "var(--sso-danger)", marginTop: 4 }}>⚠ {bulkResult.failed.length} failed.</p>
								)}
							</div>
						</div>

						{bulkResult.failed?.length > 0 && (
							<div style={{ marginTop: 12, maxHeight: 150, overflowY: "auto" }}>
								<strong style={{ fontSize: "0.8rem", color: "var(--sso-danger)" }}>Failed Users:</strong>
								{bulkResult.failed.map(f => (
									<div key={f.username} style={{ fontSize: "0.78rem", color: "var(--sso-ink-3)" }}>
										• {f.username}: {f.error}
									</div>
								))}
							</div>
						)}
					</div>
				)}

				<div className="admin-dialog-footer">
					<Button label="Done" icon="pi pi-check" className="admin-save-btn" onClick={hideAll} />
				</div>
			</Dialog>

			{/* ── Computer Machine Account Reset Dialog ──────────────── */}
			<Dialog
				visible={computerResetDialog}
				style={{ width: "440px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(255,255,255,0.18)", fontSize: "1.2rem" }}>
							<i className="pi pi-sync" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>Reset Machine Account</span>
					</div>
				}
				modal
				className="admin-dialog admin-dialog--computer"
				onHide={hideAll}
			>
				<div className="admin-confirm-box" style={{ background: "rgba(14,165,233,0.07)", borderColor: "rgba(14,165,233,0.25)" }}>
					<i className="pi pi-desktop" style={{ color: "var(--sso-info)" }} />
					<div>
						<strong>{selectedUser?.Name}</strong>
						<p style={{ marginTop: 4, fontSize: "0.82rem", color: "var(--sso-ink-2)" }}>
							This will generate a new machine trust password for the computer account in AD.
							The computer will be forced to re-negotiate domain trust on next startup.
						</p>
					</div>
				</div>

				<div className="admin-dialog-footer">
					<Button label="Cancel" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={hideAll} disabled={submitting} />
					<Button label="Reset Machine Account" icon="pi pi-sync" className="admin-save-btn" style={{ background: "linear-gradient(135deg, #0284c7, #0369a1)" }} onClick={handleComputerReset} loading={submitting} />
				</div>
			</Dialog>

			{/* ── Move Computer OU Dialog ───────────────────────────── */}
			<Dialog
				visible={computerMoveDialog}
				style={{ width: "440px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(255,255,255,0.18)", fontSize: "1.2rem" }}>
							<i className="pi pi-sitemap" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>Move Computer to OU</span>
					</div>
				}
				modal
				className="admin-dialog admin-dialog--computer"
				onHide={hideAll}
			>
				<div className="admin-field">
					<label>Target Department / OU *</label>
					<Dropdown
						value={computerMoveOu}
						options={DEPARTMENTS}
						onChange={e => setComputerMoveOu(e.value)}
						placeholder="Select target OU"
					/>
				</div>

				<div className="admin-dialog-footer">
					<Button label="Cancel" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={hideAll} disabled={submitting} />
					<Button label="Move Computer" icon="pi pi-sitemap" className="admin-save-btn" style={{ background: "linear-gradient(135deg, #0284c7, #0369a1)" }} onClick={handleMoveComputer} loading={submitting} />
				</div>
			</Dialog>

			{/* ── Edit Computer Dialog ──────────────────────────────── */}
			<Dialog
				visible={computerEditDialog}
				style={{ width: "460px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(255,255,255,0.18)", fontSize: "1.2rem" }}>
							<i className="pi pi-pencil" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>Edit Computer — {selectedUser?.Name?.replace(/\$$/, "")}</span>
					</div>
				}
				modal
				className="admin-dialog admin-dialog--computer"
				onHide={hideAll}
			>
				<div className="admin-field">
					<label>Description</label>
					<InputText
						value={computerEditDesc}
						onChange={e => setComputerEditDesc(e.target.value)}
						placeholder="e.g. Reception desk PC, Dell OptiPlex 7080"
					/>
				</div>
				<div className="admin-field">
					<label>Location</label>
					<InputText
						value={computerEditLocation}
						onChange={e => setComputerEditLocation(e.target.value)}
						placeholder="e.g. 2nd Floor, Control Room"
					/>
				</div>

				<div className="admin-dialog-footer">
					<Button label="Cancel" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={hideAll} disabled={submitting} />
					<Button label="Save Changes" icon="pi pi-check" className="admin-save-btn" onClick={handleEditComputer} loading={submitting} />
				</div>
			</Dialog>

			{/* ── Kick Session Confirm Dialog ───────────────────────── */}
			<Dialog
				visible={kickDialog}
				style={{ width: "420px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(255,255,255,0.18)", fontSize: "1.2rem" }}>
							<i className="pi pi-sign-out" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>Terminate SSO Session</span>
					</div>
				}
				modal
				className="admin-dialog"
				onHide={hideAll}
			>
				<div className="admin-confirm-box">
					<i className="pi pi-exclamation-triangle" />
					<div>
						<strong>Force Logout {kickTarget?.username}?</strong>
						<p>This will invalidate their active session. The user will be required to log in again on their next request.</p>
					</div>
				</div>

				<div className="admin-dialog-footer">
					<Button label="Cancel" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={hideAll} disabled={submitting} />
					<Button label="Force Logout" icon="pi pi-sign-out" className="admin-confirm-danger" onClick={handleKickSession} loading={submitting} />
				</div>
			</Dialog>

			{/* ── Remote Shutdown / Restart Dialog ──────────────────── */}
			<Dialog
				visible={shutdownDialog}
				style={{ width: "520px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{
							display: "inline-flex", alignItems: "center", justifyContent: "center",
							width: 40, height: 40, borderRadius: 10,
							background: shutdownType === "restart" ? "rgba(251,146,60,0.28)" : "rgba(220,38,38,0.28)",
							fontSize: "1.2rem"
						}}>
							<i className={shutdownType === "restart" ? "pi pi-refresh" : "pi pi-power-off"} style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>
							{shutdownType === "restart" ? "Remote Restart" : "Remote Shutdown"} — {shutdownTarget?.Name?.replace(/\$$/, "")}
						</span>
					</div>
				}
				modal
				className="admin-dialog admin-dialog--computer"
				onHide={hideAll}
			>
				{/* Target info */}
				<div className="admin-confirm-box shutdown-warning-box">
					<i className="pi pi-desktop" style={{ fontSize: "1.6rem", color: "var(--sso-warning)" }} />
					<div>
						<strong style={{ color: "var(--sso-warning)" }}>{shutdownTarget?.Name?.replace(/\$$/, "")}</strong>
						<p style={{ marginTop: 3, fontSize: "0.82rem", color: "var(--sso-warning)" }}>
							<i className="pi pi-globe" style={{ marginRight: 4 }} />
							{shutdownTarget?.DNSHostName || "No DNS hostname recorded"}
						</p>
						<p style={{ marginTop: 2, fontSize: "0.80rem", color: "var(--sso-warning)" }}>
							<i className="pi pi-microsoft" style={{ marginRight: 4 }} />
							{shutdownTarget?.OS || "Unknown OS"}
						</p>
					</div>
				</div>

				{/* Type toggle */}
				<div style={{ display: "flex", gap: 10, marginBottom: 16 }}>
					<button
						type="button"
						className={`shutdown-type-btn${shutdownType === "shutdown" ? " shutdown-type-btn--active shutdown-type-btn--active-shutdown" : ""}`}
						onClick={() => setShutdownType("shutdown")}
					>
						<i className="pi pi-power-off" />
						Shutdown
					</button>
					<button
						type="button"
						className={`shutdown-type-btn${shutdownType === "restart" ? " shutdown-type-btn--active shutdown-type-btn--active-restart" : ""}`}
						onClick={() => setShutdownType("restart")}
					>
						<i className="pi pi-refresh" />
						Restart
					</button>
				</div>

				{/* Delay */}
				<div className="admin-field">
					<label>Grace Period (delay before {shutdownType})</label>
					<Dropdown
						value={shutdownDelay}
						options={SHUTDOWN_DELAY_OPTIONS}
						onChange={e => setShutdownDelay(e.value)}
						style={{ width: "100%" }}
					/>
				</div>

				{/* Broadcast message */}
				<div className="admin-field">
					<label>Broadcast Message to User <span style={{ color: "var(--sso-ink-3)", fontWeight: 400, textTransform: "none", fontSize: "0.78rem" }}>(optional — displayed on target PC before {shutdownType})</span></label>
					<InputText
						value={shutdownMessage}
						onChange={e => setShutdownMessage(e.target.value)}
						placeholder={`e.g. System will ${shutdownType} in ${shutdownDelay}s — save your work.`}
					/>
				</div>

				{/* Force flag */}
				<div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 18, padding: "10px 14px", borderRadius: 8, background: shutdownForce ? "rgba(220,38,38,0.07)" : "rgba(100,116,139,0.06)", border: "1px solid", borderColor: shutdownForce ? "rgba(220,38,38,0.22)" : "rgba(100,116,139,0.18)" }}>
					<input
						id="shutdown-force-toggle"
						type="checkbox"
						checked={shutdownForce}
						onChange={e => setShutdownForce(e.target.checked)}
						style={{ width: 16, height: 16, cursor: "pointer", accentColor: "#dc2626" }}
					/>
					<label htmlFor="shutdown-force-toggle" style={{ cursor: "pointer", fontSize: "0.88rem", fontWeight: 700, color: shutdownForce ? "var(--sso-danger)" : "var(--sso-ink-2)", margin: 0 }}>
						Force close all running applications <span style={{ fontWeight: 400, color: "var(--sso-ink-3)" }}>(/f flag — apps won't get a chance to save)</span>
					</label>
				</div>

				{/* Double-confirm guard */}
				<div className="admin-field" style={{ borderTop: "1px solid rgba(220,38,38,0.14)", paddingTop: 16, marginTop: 4 }}>
					<label style={{ color: "var(--sso-danger)" }}>
						<i className="pi pi-exclamation-triangle" style={{ marginRight: 6 }} />
						Type <strong style={{ fontFamily: "monospace" }}>{shutdownTarget?.Name?.replace(/\$$/, "")}</strong> to confirm
					</label>
					<InputText
						value={shutdownConfirmText}
						onChange={e => setShutdownConfirmText(e.target.value)}
						placeholder="Type the computer name exactly…"
						style={{ borderColor: shutdownConfirmText === shutdownTarget?.Name?.replace(/\$$/, "") ? "#16a34a" : undefined }}
					/>
				</div>

				<div className="admin-dialog-footer">
					<Button label="Cancel" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={hideAll} disabled={submitting} />
					<Button
						label={shutdownType === "restart" ? "Restart Now" : "Shutdown Now"}
						icon={shutdownType === "restart" ? "pi pi-refresh" : "pi pi-power-off"}
						className={shutdownType === "restart" ? "admin-save-btn" : "admin-confirm-danger"}
						style={shutdownType === "restart" ? { background: "linear-gradient(135deg, #ea580c, #c2410c)", borderColor: "#ea580c" } : {}}
						onClick={handleShutdownComputer}
						loading={submitting}
						disabled={shutdownConfirmText.trim() !== shutdownTarget?.Name?.replace(/\$$/, "")}
					/>
				</div>
			</Dialog>

			{/* ── Shutdown Bulk-Result Dialog ─────────────────────────── */}
			<Dialog
				visible={shutdownResultDialog}
				style={{ width: "500px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(255,255,255,0.18)", fontSize: "1.2rem" }}>
							<i className="pi pi-power-off" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>Bulk {shutdownResult?.type === "restart" ? "Restart" : "Shutdown"} — Results</span>
					</div>
				}
				modal
				className="admin-dialog admin-dialog--computer"
				onHide={hideAll}
			>
				{shutdownResult && (
					<div>
						<div className="admin-confirm-box" style={{ background: "rgba(234,88,12,0.07)", borderColor: "rgba(234,88,12,0.28)", marginBottom: 16 }}>
							<i className="pi pi-power-off" style={{ color: "var(--sso-warning)", fontSize: "1.6rem" }} />
							<div>
								<strong style={{ color: "var(--sso-warning)" }}>{shutdownResult.success?.length || 0} machine{shutdownResult.success?.length !== 1 ? "s" : ""} queued for {shutdownResult.type === "restart" ? "restart" : "shutdown"}</strong>
								{shutdownResult.failed?.length > 0 && (
									<p style={{ color: "var(--sso-danger)", marginTop: 4, fontSize: "0.85rem" }}>⚠ {shutdownResult.failed.length} machine{shutdownResult.failed.length !== 1 ? "s" : ""} failed.</p>
								)}
							</div>
						</div>

						{shutdownResult.success?.length > 0 && (
							<div style={{ marginBottom: 12 }}>
								<strong style={{ fontSize: "0.8rem", color: "var(--sso-success)" }}>✓ Queued Successfully:</strong>
								<div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
									{shutdownResult.success.map(id => (
										<span key={id} className="admin-dept-badge" style={{ borderColor: "rgba(21,128,61,0.26)", background: "rgba(21,128,61,0.08)", color: "var(--sso-success)" }}>{id}</span>
									))}
								</div>
							</div>
						)}

						{shutdownResult.failed?.length > 0 && (
							<div style={{ maxHeight: 160, overflowY: "auto", border: "1px solid rgba(220,38,38,0.18)", borderRadius: 8, padding: "10px 12px" }}>
								<strong style={{ fontSize: "0.8rem", color: "var(--sso-danger)" }}>Failed Machines:</strong>
								{shutdownResult.failed.map(f => (
									<div key={f.id} style={{ fontSize: "0.78rem", color: "var(--sso-ink-3)", marginTop: 4 }}>
										• <strong>{f.id}</strong>: {f.error}
									</div>
								))}
							</div>
						)}
					</div>
				)}
				<div className="admin-dialog-footer">
					<Button label="Done" icon="pi pi-check" className="admin-save-btn" onClick={hideAll} />
				</div>
			</Dialog>

			{/* ── Install Software Dialog ─────────────────────────── */}
			<Dialog
				visible={installSoftwareDialog}
				style={{ width: "520px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(2,132,199,0.22)", fontSize: "1.2rem" }}>
							<i className="pi pi-box" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>
							{installBulkMode ? `Install Software on ${selectedComputers.length} PCs` : `Install Software — ${installTarget?.Name?.replace(/\$$/, "")}`}
						</span>
					</div>
				}
				modal className="admin-dialog" onHide={() => setInstallSoftwareDialog(false)}
			>
				<div className="admin-field">
					<label>Select Installer from Repository *</label>
					<Dropdown
						value={installFilename}
						options={softwareRepoFiles.filter(f => f.status === "approved").map(f => ({ label: `${f.name} (${f.sizeMB} MB)`, value: f.name }))}
						onChange={e => setInstallFilename(e.value)}
						placeholder="Choose an approved installer..."
						emptyMessage="No approved installer yet. Upload one, then an approver has to approve it."
						style={{ width: "100%" }}
						filter filterPlaceholder="Search installers..."
					/>
				</div>
				<div className="admin-field">
					<label>Silent Install Arguments <span style={{ color: "var(--sso-ink-3)", fontWeight: 400, fontSize: "0.78rem" }}>(optional — e.g. /qn /norestart)</span></label>
					<InputText value={installSilentArgs} onChange={e => setInstallSilentArgs(e.target.value)} placeholder="Leave empty for defaults" />
				</div>
				<div className="admin-field">
					<label htmlFor="install-reason">Reason *</label>
					<InputText id="install-reason" value={installReason} onChange={e => setInstallReason(e.target.value)} maxLength={300} placeholder="Who needs it and what for" />
				</div>
				<div className="admin-confirm-box" style={{ background: "rgba(2,132,199,0.06)", borderColor: "rgba(2,132,199,0.18)" }}>
					<i className="pi pi-info-circle" style={{ fontSize: "1.2rem", color: "var(--sso-info)" }} />
					<div style={{ fontSize: "0.84rem", color: "var(--sso-ink-2)" }}>
						You confirm this with your password and an emailed code. Then Tapobrata Paul or A. B. Sengupta has to approve it; the installation starts right after that and runs silently. If you leave the arguments empty, the right silent switches are chosen from the installer type. A per-user setup (such as VSCodeUserSetup) is installed only for the person signed in on that PC; use the all-users (system) setup to install for everyone. An installer still running after 20 minutes is stopped.
					</div>
				</div>
				<div className="admin-dialog-footer">
					<Button label="Cancel" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={() => setInstallSoftwareDialog(false)} disabled={submitting} />
					<Button label="Continue" icon="pi pi-arrow-right" className="admin-save-btn" onClick={handleInstallSoftware} disabled={!installFilename || !installReason.trim()} />
				</div>
			</Dialog>

			<StepUpDialog step={stepUp} apiBase={API_BASE} getHeaders={getHeaders} onClose={() => setStepUp(null)} onDone={handleStepUpDone} />

			{/* ── Scan Updates Dialog ──────────────────────────────── */}
			<Dialog
				visible={scanUpdatesDialog}
				style={{ width: "680px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(16,185,129,0.22)", fontSize: "1.2rem" }}>
							<i className="pi pi-cloud-download" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>Windows Updates — {scanTarget?.Name?.replace(/\$$/, "")}</span>
					</div>
				}
				modal className="admin-dialog" onHide={() => setScanUpdatesDialog(false)}
			>
				{scanLoading && (
					<div style={{ textAlign: "center", padding: "40px 0" }}>
						<i className="pi pi-spin pi-spinner" style={{ fontSize: "2.5rem", color: "var(--sso-info)" }} />
						<p style={{ color: "var(--sso-ink-3)", marginTop: 16, fontWeight: 600 }}>Scanning for available updates...</p>
						<p style={{ color: "var(--sso-ink-3)", fontSize: "0.82rem" }}>This may take a few minutes depending on the PC</p>
					</div>
				)}
				{!scanLoading && scanError && (
					<div className="admin-confirm-box" style={{ background: "rgba(220,38,38,0.06)", borderColor: "rgba(220,38,38,0.22)", margin: "8px 0 14px" }}>
						<i className="pi pi-exclamation-triangle" style={{ fontSize: "1.3rem", color: "var(--sso-danger)" }} />
						<div style={{ fontSize: "0.85rem", color: "var(--sso-danger)", wordBreak: "break-word" }}>{scanError}</div>
					</div>
				)}
				{!scanLoading && !scanError && scanResults.length === 0 && (
					<div style={{ textAlign: "center", padding: "40px 0" }}>
						<i className="pi pi-check-circle" style={{ fontSize: "2.5rem", color: "var(--sso-success)" }} />
						<p style={{ color: "var(--sso-ink)", marginTop: 16, fontWeight: 700 }}>System is up to date!</p>
						<p style={{ color: "var(--sso-ink-3)", fontSize: "0.85rem" }}>No pending Windows Updates found on this machine.</p>
					</div>
				)}
				{!scanLoading && scanResults.length > 0 && (
					<>
						<div style={{ marginBottom: 12, fontSize: "0.85rem", color: "var(--sso-ink-2)" }}>
							<strong>{scanResults.length}</strong> update{scanResults.length !== 1 ? "s" : ""} available. Select which to install or install all.
						</div>
						<DataTable
							value={scanResults}
							selection={selectedKBs}
							onSelectionChange={e => setSelectedKBs(e.value)}
							dataKey="KB"
							paginator rows={10}
							stripedRows
							className="admin-table"
							style={{ fontSize: "0.82rem" }}
							scrollable scrollHeight="320px"
						>
							<Column selectionMode="multiple" style={{ width: "3rem" }} />
							<Column field="KB" header="KB" style={{ width: "12%" }} />
							<Column field="Title" header="Update Title" style={{ width: "50%" }} />
							<Column field="Severity" header="Severity" style={{ width: "14%" }}
								body={row => (
									<span className={`update-severity update-severity--${(row.Severity || "unspecified").toLowerCase()}`}>{row.Severity || "—"}</span>
								)}
							/>
							<Column field="SizeMB" header="Size" style={{ width: "10%" }} body={row => `${row.SizeMB || 0} MB`} />
						</DataTable>
						<div className="admin-dialog-footer" style={{ marginTop: 12 }}>
							<Button label="Cancel" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={() => setScanUpdatesDialog(false)} />
							<Button
								label={installUpdatesLoading ? "Installing..." : (selectedKBs.length > 0 ? `Install ${selectedKBs.length} Selected` : "Install All Updates")}
								icon="pi pi-download"
								className="admin-save-btn"
								onClick={() => handleInstallUpdates(false)}
								disabled={!isUserPcIp(scanTarget?.IP)}
								title={isUserPcIp(scanTarget?.IP) ? undefined : "Updates can be installed only on user PCs"}
								loading={installUpdatesLoading}
							/>
						</div>
					</>
				)}
			</Dialog>

			{/* ── Installed Software Dialog ────────────────────────── */}
			<Dialog
				visible={installedSwDialog}
				style={{ width: "min(1500px, 96vw)" }}
				maximizable
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(99,102,241,0.22)", fontSize: "1.2rem" }}>
							<i className="pi pi-list" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>
							Installed Software — {installedSwTarget?.Name?.replace(/\$$/, "")}
							{installedSwTarget?.IP && <span style={{ fontWeight: 600, opacity: 0.75, marginLeft: 10, fontSize: "0.85em" }}>{installedSwTarget.IP}</span>}
						</span>
					</div>
				}
				modal className="admin-dialog sw-dialog" onHide={() => { installedSwPcRef.current = null; setInstalledSwDialog(false); }}
			>
				{installedSwLoading && (
					<div style={{ textAlign: "center", padding: "60px 0" }}>
						<i className="pi pi-spin pi-spinner" style={{ fontSize: "2.5rem", color: "var(--sso-info)" }} />
						<p style={{ color: "var(--sso-ink-3)", marginTop: 16, fontWeight: 600 }}>Collecting programs, store apps, services and installer history…</p>
					</div>
				)}
				{!installedSwLoading && installedSwError && (
					<div className="admin-confirm-box" style={{ background: "rgba(220,38,38,0.06)", borderColor: "rgba(220,38,38,0.22)", margin: "8px 0 14px" }}>
						<i className="pi pi-exclamation-triangle" style={{ fontSize: "1.3rem", color: "var(--sso-danger)" }} />
						<div style={{ fontSize: "0.85rem", color: "var(--sso-danger)", wordBreak: "break-word" }}>{installedSwError}</div>
					</div>
				)}
				{!installedSwLoading && !installedSwError && (() => {
					const { visibleBase, rows } = getInstalledSwView();
					const counts = {
						All: visibleBase.length,
						Machine: visibleBase.filter((s) => s.scope === "Machine").length,
						User: visibleBase.filter((s) => s.scope === "User").length,
						Store: visibleBase.filter((s) => s.scope === "Store").length,
					};
					const hiddenCount = installedSwList.filter((s) => s.systemComponent).length;
					const withServices = visibleBase.filter((s) => s.services.length > 0).length;
					return (
						<>
							<div className="sw-toolbar">
								<div className="sw-scope-tabs" role="tablist">
									{[["All", "All"], ["Machine", "Machine-wide"], ["User", "Per-user"], ["Store", "Store apps"]].map(([key, label]) => (
										<button
											key={key} type="button" role="tab"
											aria-selected={installedSwScope === key}
											className={`sw-scope-tab${installedSwScope === key ? " is-active" : ""}`}
											onClick={() => setInstalledSwScope(key)}
										>
											{label}<span className="sw-count">{counts[key]}</span>
										</button>
									))}
								</div>
								<InputText
									className="sw-search"
									value={installedSwSearch}
									onChange={(e) => setInstalledSwSearch(e.target.value)}
									placeholder="Search name, publisher, account, path, product code…"
								/>
								<label className="sw-check">
									<input type="checkbox" checked={installedSwShowSystem} onChange={(e) => setInstalledSwShowSystem(e.target.checked)} />
									Show hidden system components ({hiddenCount})
								</label>
<div className="sw-export">
									<span className="sw-export-label">Export</span>
									{[["excel", "Excel", "pi-file-excel"], ["pdf", "PDF", "pi-file-pdf"], ["word", "Word", "pi-file-word"]].map(([fmt, label, icon]) => (
										<Button
											key={fmt}
											label={label}
											icon={`pi ${installedSwExporting === fmt ? "pi-spin pi-spinner" : icon}`}
											className={`p-button-outlined p-button-sm sw-export-btn sw-export-btn--${fmt}`}
											disabled={!rows.length || !!installedSwExporting}
											onClick={() => exportInstalledSoftware(fmt)}
											tooltip={`Download the ${rows.length} rows shown as ${label}`}
											tooltipOptions={{ position: "top" }}
										/>
									))}
								</div>
							</div>
							<div className="sw-summary">
								<span><strong>{rows.length}</strong> shown</span>
								<span><strong>{withServices}</strong> with Windows services</span>
								<span><strong>{visibleBase.filter((s) => s.privilege === "Administrator").length}</strong> needed admin rights</span>
								<span className="sw-summary-hint"><i className="pi pi-info-circle" /> Click a row's arrow for paths, uninstall command, services and autostart entries</span>
							</div>
							<DataTable
								value={rows}
								dataKey="_key"
								expandedRows={installedSwExpanded}
								onRowToggle={(e) => setInstalledSwExpanded(e.data)}
								rowExpansionTemplate={renderInstalledSwDetail}
								paginator rows={25} rowsPerPageOptions={[25, 50, 100, 250]}
								stripedRows
								className="admin-table sw-table"
								scrollable scrollHeight="58vh"
								emptyMessage="No software matches these filters."
								sortMode="multiple" removableSort
							>
								<Column expander style={{ width: "3rem" }} exportable={false} />
								<Column field="name" header="Program" sortable style={{ minWidth: "18rem" }}
									body={(s) => (
										<div>
											<div className="sw-name">{s.name}</div>
											<div className="sw-tags">
												<span className="sw-pill sw-pill--muted">{s.type}</span>
												{s.systemComponent && <span className="sw-pill sw-pill--muted">System component</span>}
												{!s.canRemove && <span className="sw-pill sw-pill--warn">Not removable</span>}
											</div>
										</div>
									)}
								/>
								<Column field="version" header="Version" sortable style={{ minWidth: "8rem" }} />
								<Column field="publisher" header="Publisher" sortable style={{ minWidth: "12rem" }} />
								<Column field="installDate" header="Installed on" sortable style={{ minWidth: "9rem" }}
									body={(s) => s.installDate ? (
										<div>
											<div>{s.installDate}</div>
											{s.dateSource && <div className="sw-sub">{s.dateSource}</div>}
										</div>
									) : <span className="sw-sub">Unknown</span>}
								/>
								<Column field="privilege" header="Privileges" sortable style={{ minWidth: "9rem" }}
									body={(s) => (
										<span className={`sw-pill ${s.privilege === "Administrator" ? "sw-pill--admin" : "sw-pill--ok"}`}
											title={s.privilege === "Administrator" ? "Installed machine-wide: needed administrator rights" : "Installed for one user: no administrator rights needed"}>
											<i className={`pi ${s.privilege === "Administrator" ? "pi-shield" : "pi-user"}`} /> {s.privilege}
										</span>
									)}
								/>
								<Column field="account" header="Account" sortable style={{ minWidth: "12rem" }}
									body={(s) => (
										<div>
											<div>{s.account || "—"}</div>
											{s.installedBy && s.installedBy !== s.account && <div className="sw-sub">Installed by {s.installedBy}</div>}
										</div>
									)}
								/>
								<Column field="arch" header="Arch" sortable style={{ minWidth: "6rem" }} />
								<Column field="sizeMB" header="Size" sortable style={{ minWidth: "6rem", textAlign: "right" }}
									body={(s) => s.sizeMB ? (s.sizeMB >= 1024 ? `${(s.sizeMB / 1024).toFixed(1)} GB` : `${s.sizeMB} MB`) : "—"}
								/>
								{isUserPcIp(installedSwTarget?.IP) && (
									<Column header="Actions" align="center" frozen alignFrozen="right" style={{ minWidth: "8.5rem" }}
										body={(s) => (
											<Button label="Uninstall" icon="pi pi-trash" className="p-button-outlined p-button-danger p-button-sm"
												disabled={!s.canRemove || uninstalling}
												aria-label={`Uninstall ${s.name}`}
												title={s.canRemove ? `Uninstall ${s.name}` : "The vendor has marked this program as not removable"}
												onClick={() => openUninstallDialog(s)} />
										)}
									/>
								)}
							</DataTable>
							<p className="sw-footnote">
								Per-user programs are listed only for users signed in to the PC when it was queried. “Installed by” comes from the Windows Installer log, so it is known only for MSI installs still in that log.
							</p>
						</>
					);
				})()}
				<div className="admin-dialog-footer">
					<Button label="Close" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={() => { installedSwPcRef.current = null; setInstalledSwDialog(false); }} />
				</div>
			</Dialog>

			{/* ── Uninstall Software Dialog ────────────────────────── */}
			<Dialog
				visible={!!uninstallItem}
				style={{ width: "560px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(220,38,38,0.3)", fontSize: "1.2rem" }}>
							<i className="pi pi-trash" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>Uninstall Software</span>
					</div>
				}
				modal className="admin-dialog" closable={!uninstalling} closeOnEscape={!uninstalling}
				onHide={() => setUninstallItem(null)}
			>
				{uninstallItem && (
					<>
						<div className="admin-confirm-box" style={{ background: "rgba(220,38,38,0.05)", borderColor: "rgba(220,38,38,0.18)", marginBottom: "1.25rem" }}>
							<i className="pi pi-exclamation-triangle" style={{ fontSize: "1.3rem", color: "var(--sso-danger)" }} />
							<div className="uninstall-question" style={{ fontSize: "0.88rem", wordBreak: "break-word" }}>
								Uninstall <strong>{uninstallItem.program.name}</strong>
								{uninstallItem.program.version && ` (version ${uninstallItem.program.version})`} from <strong>{uninstallItem.computer.Name?.replace(/\$$/, "")}</strong>?
								<div style={{ marginTop: 6, color: "var(--sso-ink-3)", fontSize: "0.82rem" }}>
									{uninstallItem.program.scope === "User"
										? `It is removed for ${uninstallItem.program.account} only, who must stay signed in.`
										: "It is removed for everyone who uses this PC."}
									{" "}The user is not asked first and may lose unsaved work if the program is open.
								</div>
								{uninstallItem.program.systemComponent && (
									<div style={{ marginTop: 6, color: "var(--sso-warning)", fontSize: "0.82rem", fontWeight: 700 }}>
										This is a hidden component. Other programs may stop working without it.
									</div>
								)}
							</div>
						</div>
						{uninstallError && (
							<div role="alert" style={{ color: "var(--sso-danger)", fontSize: "0.84rem", marginBottom: "1rem", wordBreak: "break-word" }}>{uninstallError}</div>
						)}
						{uninstallNeedsArgs && uninstallItem.program.scope !== "Store" && (
							<div className="admin-field">
								<label htmlFor="uninstall-args">Silent Uninstall Switches <span style={{ color: "var(--sso-ink-3)", fontWeight: 400, fontSize: "0.78rem" }}>(from the vendor — added to the uninstall command)</span></label>
								<InputText id="uninstall-args" value={uninstallArgs} onChange={e => setUninstallArgs(e.target.value)} placeholder="e.g. /S or /quiet /norestart" disabled={uninstalling} />
							</div>
						)}
						{uninstalling && (
							<p style={{ color: "var(--sso-ink-3)", fontSize: "0.84rem" }}>Uninstalling. This can take several minutes; keep this page open to see the result.</p>
						)}
						<div className="admin-dialog-footer">
							<Button label="Cancel" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={() => setUninstallItem(null)} disabled={uninstalling} />
							<Button label={uninstalling ? "Uninstalling..." : uninstallError ? "Try Again" : "Uninstall"} icon="pi pi-trash" className="p-button-danger" onClick={handleUninstallSoftware} loading={uninstalling} />
						</div>
					</>
				)}
			</Dialog>

			{/* ── Update History Dialog ────────────────────────────── */}
			<Dialog
				visible={updateHistoryDialog}
				style={{ width: "680px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(251,146,60,0.22)", fontSize: "1.2rem" }}>
							<i className="pi pi-history" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>Update History — {updateHistoryTarget?.Name?.replace(/\$$/, "")}</span>
					</div>
				}
				modal className="admin-dialog" onHide={() => setUpdateHistoryDialog(false)}
			>
				{updateHistoryLoading && (
					<div style={{ textAlign: "center", padding: "40px 0" }}>
						<i className="pi pi-spin pi-spinner" style={{ fontSize: "2.5rem", color: "var(--sso-info)" }} />
						<p style={{ color: "var(--sso-ink-3)", marginTop: 16, fontWeight: 600 }}>Loading update history...</p>
					</div>
				)}
				{!updateHistoryLoading && updateHistoryError && (
					<div className="admin-confirm-box" style={{ background: "rgba(220,38,38,0.06)", borderColor: "rgba(220,38,38,0.22)", margin: "8px 0 14px" }}>
						<i className="pi pi-exclamation-triangle" style={{ fontSize: "1.3rem", color: "var(--sso-danger)" }} />
						<div style={{ fontSize: "0.85rem", color: "var(--sso-danger)", wordBreak: "break-word" }}>{updateHistoryError}</div>
					</div>
				)}
				{!updateHistoryLoading && !updateHistoryError && (
					<DataTable
						value={updateHistoryList}
						paginator rows={12}
						stripedRows
						className="admin-table"
						style={{ fontSize: "0.82rem" }}
						scrollable scrollHeight="400px"
						emptyMessage="No update history found."
						sortMode="multiple"
					>
						<Column field="KB" header="KB" style={{ width: "12%" }} />
						<Column field="Title" header="Update Title" sortable style={{ width: "48%" }} />
						<Column field="Date" header="Date" sortable style={{ width: "18%" }} />
						<Column field="Result" header="Result" style={{ width: "14%" }}
							body={row => (
								<span className={`update-result update-result--${(row.Result || "unknown").toLowerCase()}`}>{row.Result || "—"}</span>
							)}
						/>
					</DataTable>
				)}
				<div className="admin-dialog-footer">
					<Button label="Close" icon="pi pi-times" className="p-button-text p-button-secondary" onClick={() => setUpdateHistoryDialog(false)} />
				</div>
			</Dialog>

			{/* ── Install / Update Bulk Result Dialog ──────────────── */}
			<Dialog
				visible={installResultDialog}
				style={{ width: "520px" }}
				header={
					<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
						<span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 10, background: "rgba(2,132,199,0.22)", fontSize: "1.2rem" }}>
							<i className="pi pi-check-circle" style={{ color: "#fff" }} />
						</span>
						<span style={{ color: "#fff", fontWeight: 900 }}>
							{installResult?.type === "bulk-updates" ? "Bulk Update Results" : "Bulk Install Results"}
						</span>
					</div>
				}
				modal className="admin-dialog" onHide={() => setInstallResultDialog(false)}
			>
				{installResult && (
					<div>
						<div className="admin-confirm-box" style={{ background: "rgba(22,163,74,0.06)", borderColor: "rgba(22,163,74,0.18)", marginBottom: 16 }}>
							<i className="pi pi-check-circle" style={{ fontSize: "1.4rem", color: "var(--sso-success)" }} />
							<div>
								<strong style={{ color: "var(--sso-success)" }}>{installResult.success?.length || 0} machine{installResult.success?.length !== 1 ? "s" : ""} succeeded</strong>
								{installResult.failed?.length > 0 && (
									<p style={{ color: "var(--sso-danger)", marginTop: 4, fontSize: "0.85rem" }}>✗ {installResult.failed.length} machine{installResult.failed.length !== 1 ? "s" : ""} failed</p>
								)}
							</div>
						</div>
						{installResult.success?.length > 0 && (
							<div style={{ maxHeight: 140, overflowY: "auto", border: "1px solid rgba(22,163,74,0.18)", borderRadius: 8, padding: "10px 12px", marginBottom: 10 }}>
								<strong style={{ fontSize: "0.8rem", color: "var(--sso-success)" }}>Succeeded:</strong>
								{installResult.success.map(id => (
									<div key={id} style={{ fontSize: "0.78rem", color: "var(--sso-ink-2)", marginTop: 3 }}>✓ {id}</div>
								))}
							</div>
						)}
						{installResult.failed?.length > 0 && (
							<div style={{ maxHeight: 160, overflowY: "auto", border: "1px solid rgba(220,38,38,0.18)", borderRadius: 8, padding: "10px 12px" }}>
								<strong style={{ fontSize: "0.8rem", color: "var(--sso-danger)" }}>Failed:</strong>
								{installResult.failed.map(f => (
									<div key={f.id} style={{ fontSize: "0.78rem", color: "var(--sso-ink-3)", marginTop: 4 }}>
										• <strong>{f.id}</strong>: {f.error}
									</div>
								))}
							</div>
						)}
					</div>
				)}
				<div className="admin-dialog-footer">
					<Button label="Done" icon="pi pi-check" className="admin-save-btn" onClick={() => setInstallResultDialog(false)} />
				</div>
			</Dialog>

		</main>
	);
}

