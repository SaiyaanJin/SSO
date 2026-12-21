import React, { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import AppCard from "./AppCard.js";
import MenuButton from "./components/MenuButton.js";
import { ThemeToggle } from "./components/ThemeContext.js";
import { FilterMatchMode } from "primereact/api";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { MultiSelect } from "primereact/multiselect";
import { jwtDecode as jwt_decode } from "jwt-decode";
import GILogo from "./staticFiles/GILogo.png";
import "./cssFiles/ButtonDemo.css";
import "./Dashboard.css";
import NightSky from "./components/NightSky.js";
import { onTokenChange, renewSession, sessionTimeLeft, signOut } from "./session.js";
import * as XLSX from "xlsx";
import { saveAs } from "file-saver";
import hrdEmployeeData from "./hrdEmployeeData.json";
const { Document, Packer, Paragraph, Table, TableRow, TableCell, TextRun, WidthType, AlignmentType, HeadingLevel, BorderStyle } = require("docx");

const SESSION_DURATION_MS = 60 * 60 * 1000;
const HRD_REGION_ORDER = ["NLDC", "NRLDC", "WRLDC", "SRLDC", "ERLDC", "NERLDC", "CC"];

const formatCountdown = (totalSeconds) => {
	const hours = Math.floor(totalSeconds / 3600);
	const minutes = Math.floor((totalSeconds % 3600) / 60);
	const seconds = totalSeconds % 60;

	return [hours, minutes, seconds]
		.map((value) => String(value).padStart(2, "0"))
		.join(":");
};

const quickLinks = [
	{
		label: "HR Circulars & Provisions",
		icon: "pi pi-file-pdf",
		url: "/circulars",
		tone: "indigo",
	},
	{
		label: "Finance Website",
		icon: "pi pi-wallet",
		url: "https://fin.posoco.in/posoco",
		tone: "amber",
	},
	{
		label: "Attendance Website",
		icon: "pi pi-clock",
		url: "https://ams.posoco.in/ams/loginn.aspx",
		tone: "teal",
	},
	{
		label: "HR Website",
		icon: "pi pi-users",
		url: "https://hr.posoco.in/login.aspx?ReturnUrl=%2f",
		tone: "violet",
	},
	{
		label: "E-Office Website",
		icon: "pi pi-file-edit",
		url: "https://eoffice.grid-india.in/",
		tone: "blue",
	},
	{
		label: "Grid India Website",
		icon: "pi pi-globe",
		url: "https://grid-india.in/en/",
		tone: "indigo",
	},
	{
		label: "ERLDC Website",
		icon: "pi pi-bolt",
		url: "https://erldc.in/",
		tone: "red",
	},
];

const floatingQuickLinks = [
	{
		label: "ERLDC Discussions",
		icon: "pi pi-users",
		url: "https://engage.cloud.microsoft/main/groups/eyJfdHlwZSI6Ikdyb3VwIiwiaWQiOiIxOTY5ODAzNDI3ODQifQ",
		tone: "violet",
		shortDesc: "Microsoft Engage Group",
	},
	{
		label: "New WBES",
		icon: "pi pi-globe",
		url: "https://newwbes.grid-india.in/",
		tone: "teal",
		shortDesc: "Web-Based Energy Scheduling",
	},
	{
		label: "Grid-India Reporting",
		icon: "pi pi-file-pdf",
		url: "https://report.erldc.in/POSOCO/Account/Login?ReturnUrl=%2fPOSOCO%2f",
		tone: "red",
		shortDesc: "Reporting Portal",
	},
	{
		label: "ERLDC Flasher",
		icon: "pi pi-desktop",
		url: "https://erldc.in/wp-login",
		tone: "green",
		shortDesc: "ERLDC Flasher Login",
	},
	{
		label: "NOAR",
		icon: "pi pi-lock-open",
		url: "https://noar.in/landing",
		tone: "blue",
		shortDesc: "National Open Access Registry",
	},
	{
		label: "ERLDC LC Module",
		icon: "pi pi-ban",
		url: "https://mdp.erldc.in/outage/Account/Login?ReturnUrl=%2foutage",
		tone: "amber",
		shortDesc: "Outage Management Module",
	},
	{
		label: "RTG Portal",
		icon: "pi pi-eye",
		url: "https://rtg.grid-india.in/",
		tone: "indigo",
		shortDesc: "Real-Time Grid Portal",
	},
	{
		label: "ERPC PDMS",
		icon: "pi pi-database",
		url: "https://www.erpc-protectiondb.in/",
		tone: "red",
		shortDesc: "Protection DB Management",
	},
	{
		label: "Logbook",
		icon: "pi pi-file-edit",
		url: "https://logbook.erldc.in/login",
		tone: "teal",
		shortDesc: "Control Room Logbook",
	},
	{
		label: "Technical Paper Guideline",
		icon: "pi pi-file-excel",
		url: "https://docs.google.com/spreadsheets/d/1MQX-RcXbJRK024lQySHTws9UmyhC5LsIMWigqubtxYg/edit?usp=sharing",
		tone: "green",
		shortDesc: "Guidelines & Spreadsheet",
	},
];


const applications = [
	{
		imageName: "HRD.jpeg",
		linkTo: "/circulars",
		title: "HR Circulars & Provisions",
		desc: "GRID-INDIA Official Circulars Repository & Executive Level Provisions (E1-E9)",
		category: "People",
		accent: "indigo",
		icon: "pi pi-file-pdf",
	},
	{
		imageName: "MorningPresntn.png",
		linkTo: "https://mp.erldc.in",
		title: "Morning Presentation",
		desc: "Daily Morning Presentation Link",
		category: "Operations",
		accent: "amber",
		icon: "pi pi-chart-bar",
	},
	{
		imageName: "MDP.png",
		linkTo: "http://10.3.230.96:3000",
		title: "MDP Software",
		desc: "15 Minute Meter Data Processing Software",
		category: "Metering",
		accent: "blue",
		icon: "pi pi-clock",
	},
	{
		imageName: "MDA.jpg",
		linkTo: "http://10.3.230.94:3000",
		title: "MDA Software",
		desc: "Meter Data Archival Software",
		category: "Metering",
		accent: "indigo",
		icon: "pi pi-database",
	},
	{
		imageName: "CRMS.jpg",
		linkTo: "https://crms.erldc.in/",
		title: "CRMS-ERLDC",
		desc: "Control Room Management System",
		category: "Operations",
		accent: "teal",
		icon: "pi pi-desktop",
	},
	{
		imageName: "MIS.png",
		linkTo: "http://10.3.230.62:3002",
		title: "MIS ERLDC",
		desc: "Management Information System",
		category: "Analytics",
		accent: "violet",
		icon: "pi pi-chart-line",
	},
	{
		imageName: "Despatch.png",
		linkTo: "https://dispatch.erldc.in:8001",
		title: "Dispatch Register",
		desc: "To track all the dispatch information.",
		category: "Operations",
		accent: "red",
		icon: "pi pi-send",
	},
	{
		imageName: "Phonebook.png",
		linkTo: "https://ephonebook.erldc.in:8888",
		title: "E-Phonebook ERLDC",
		desc: "Phonebook of all Constituents of ERLDC",
		category: "People",
		accent: "green",
		icon: "pi pi-address-book",
	},
	{
		imageName: "SVS.png",
		linkTo: "http://10.3.230.62:3003/",
		title: "SEM vs SCADA",
		desc: "SEM vs SCADA Portal of ERLDC",
		category: "Metering",
		accent: "teal",
		icon: "pi pi-wave-pulse",
	},
	{
		imageName: "Energy_Map.jpeg",
		linkTo: "http://10.3.230.65:3000/",
		title: "Map-Visualizer",
		desc: "India & Eastern Map-Visualizer",
		category: "Analytics",
		accent: "green",
		icon: "pi pi-map",
	},
	{
		imageName: "HRD.jpeg",
		linkTo: "http://10.3.230.67:3100/",
		title: "HRD Portal",
		desc: "HRD Trainings of ERLDC",
		category: "People",
		accent: "amber",
		icon: "pi pi-users",
	},
	{
		imageName: "Digital_Dairy.jpeg",
		linkTo: "http://10.3.230.67:3101/",
		title: "Digital Diary Portal",
		desc: "Achievements Register of ERLDC",
		category: "People",
		accent: "indigo",
		icon: "pi pi-book",
	},
	{
		imageName: "dr.jpeg",
		linkTo: "http://10.3.101.180:8181/",
		title: "D.R Assessment",
		desc: "Dynamic Reactive Assessment",
		category: "Analytics",
		accent: "red",
		icon: "pi pi-bolt",
	},
	{
		imageName: "grafana.jpg",
		linkTo: "http://10.3.200.95:3333/",
		title: "Intraday Forecast",
		desc: "Intraday Forecast portal of ERLDC",
		category: "Analytics",
		accent: "blue",
		icon: "pi pi-chart-scatter",
	},
	{
		imageName: "Resource.jpeg",
		linkTo: "http://10.3.200.153:4200/",
		title: "Resource Adequacy Portal",
		desc: "Forecast data from constituents",
		category: "Analytics",
		accent: "violet",
		icon: "pi pi-sitemap",
	},
	{
		imageName: "Services.png",
		linkTo: "http://10.3.230.62:3001/",
		title: "Services",
		desc: "Service Request Portal of ERLDC",
		category: "Services",
		accent: "teal",
		icon: "pi pi-wrench",
	},
	{
		imageName: "Feedback.jpg",
		linkTo: "https://feedback.erldc.in",
		title: "Feedback Portal",
		desc: "IMS feedback from stakeholders of ERLDC",
		category: "Services",
		accent: "amber",
		icon: "pi pi-comments",
	},
];

const SSO_API = "https://sso.erldc.in:5000";
// AMS attendance page opened from the punch tile (user 00162)
const AMS_ATTENDANCE_URL =
	"https://ams.posoco.in/ams/emptype.ashx?EN=icnzlQz0esVTB97tFfbyhSPJMNaUwGgIS69ss3aQAT3LqixsF+5xLioJNYfPhCrQO4eg6SSCOCsg3qmDzseo/6uEtE1HNHLFvG1sdhaOy0BF71fzSoGCBd7QpHyOIPoFNaOVryF0lxHQPnvSu5funlVq1z9C7j7QNbh/H+W6Dlk=";
const EXPECTED_SHIFT_SECONDS = 8 * 3600 + 30 * 60; // expected out = in + 8h 30m

// Date → "05:45:07 PM"
const formatClock = (date) => {
	const h24 = date.getHours();
	const h12 = h24 % 12 || 12;
	const pad = (n) => String(n).padStart(2, "0");
	return `${pad(h12)}:${pad(date.getMinutes())}:${pad(date.getSeconds())} ${h24 < 12 ? "AM" : "PM"}`;
};

// Round up to the next whole minute (09:18:07 → 09:19:00; 09:18:00 stays)
const ceilToMinute = (date) => {
	const rounded = new Date(date);
	if (rounded.getSeconds() > 0 || rounded.getMilliseconds() > 0) {
		rounded.setSeconds(0, 0);
		rounded.setMinutes(rounded.getMinutes() + 1);
	}
	return rounded;
};
const SESSION_WARNING_THRESHOLD = 5 * 60; // show warning when <5 min remain

export default function Dashboard() {
	const navigate = useNavigate();
	const [query, setQuery] = useState("");
		const [activeCategory, setActiveCategory] = useState("All");
	const [isCheckingSession, setIsCheckingSession] = useState(true);
	const [sessionExpiresAt, setSessionExpiresAt] = useState(null);
	const [userDepartment, setUserDepartment] = useState(null);
	const [userName, setUserName] = useState("");
	const [now, setNow] = useState(() => new Date());
	const [currentUserId, setCurrentUserId] = useState("");
	const [activeUsers, setActiveUsers] = useState([]);
	const [siteVisits, setSiteVisits] = useState(null);
	const [displayedVisits, setDisplayedVisits] = useState(null);
	const [punchInTime, setPunchInTime] = useState(null); // "09:15:40 AM" or "NP" for user 00162
	const [lcUtilized, setLcUtilized] = useState(0);
	const [customApps, setCustomApps] = useState(() => {
		const saved = localStorage.getItem("sso_custom_apps");
		return saved ? JSON.parse(saved) : [];
	});
	const [showAddAppDialog, setShowAddAppDialog] = useState(false);
	const [newAppTitle, setNewAppTitle] = useState("");
	const [newAppDesc, setNewAppDesc] = useState("");
	const [newAppUrl, setNewAppUrl] = useState("");
	const [newAppAccent, setNewAppAccent] = useState("blue");
	const [newAppIcon, setNewAppIcon] = useState("pi pi-box");
	const [newAppImage, setNewAppImage] = useState("");

	// Admin Deletion & Editing States
	const [deletedStaticTitles, setDeletedStaticTitles] = useState(() => {
		const saved = localStorage.getItem("sso_deleted_static_apps");
		return saved ? JSON.parse(saved) : [];
	});
	const [modifiedStaticApps, setModifiedStaticApps] = useState(() => {
		const saved = localStorage.getItem("sso_modified_static_apps");
		return saved ? JSON.parse(saved) : [];
	});

	const [editingApp, setEditingApp] = useState(null);
	const [showEditAppDialog, setShowEditAppDialog] = useState(false);
	const [editAppTitle, setEditAppTitle] = useState("");
	const [editAppDesc, setEditAppDesc] = useState("");
	const [editAppUrl, setEditAppUrl] = useState("");
	const [editAppAccent, setEditAppAccent] = useState("blue");
	const [editAppIcon, setEditAppIcon] = useState("pi pi-box");
	const [editAppImage, setEditAppImage] = useState("");
	const [editAppOriginalTitle, setEditAppOriginalTitle] = useState("");

	// Custom Quick Links States
	const [customQuickLinks, setCustomQuickLinks] = useState(() => {
		const saved = localStorage.getItem("sso_custom_quick_links");
		return saved ? JSON.parse(saved) : [];
	});
	const [showAddQuickLinkDialog, setShowAddQuickLinkDialog] = useState(false);
	const [newQuickLinkLabel, setNewQuickLinkLabel] = useState("");
	const [newQuickLinkUrl, setNewQuickLinkUrl] = useState("");
	const [newQuickLinkTone, setNewQuickLinkTone] = useState("teal");
	const [newQuickLinkIcon, setNewQuickLinkIcon] = useState("pi pi-link");

	// Static Quick Links Mod/Delete States
	const [deletedStaticQuickLinks, setDeletedStaticQuickLinks] = useState(() => {
		const saved = localStorage.getItem("sso_deleted_static_quick_links");
		return saved ? JSON.parse(saved) : [];
	});
	const [modifiedStaticQuickLinks, setModifiedStaticQuickLinks] = useState(() => {
		const saved = localStorage.getItem("sso_modified_static_quick_links");
		return saved ? JSON.parse(saved) : [];
	});

	// Editing Quick Link States
	const [editingQuickLink, setEditingQuickLink] = useState(null);
	const [showEditQuickLinkDialog, setShowEditQuickLinkDialog] = useState(false);
	const [editQuickLinkLabel, setEditQuickLinkLabel] = useState("");
	const [editQuickLinkUrl, setEditQuickLinkUrl] = useState("");
	const [editQuickLinkTone, setEditQuickLinkTone] = useState("teal");
	const [editQuickLinkIcon, setEditQuickLinkIcon] = useState("pi pi-link");
	const [editQuickLinkOriginalLabel, setEditQuickLinkOriginalLabel] = useState("");

	const handleImageChange = (e) => {
		const file = e.target.files && e.target.files[0];
		if (!file) return;

		const reader = new FileReader();
		reader.onloadend = () => {
			setNewAppImage(reader.result);
		};
		reader.readAsDataURL(file);
	};

	const handleAddApp = (e) => {
		if (e) e.preventDefault();
		if (!newAppTitle || !newAppUrl) {
			return;
		}

		const newApp = {
			imageName: newAppImage || "GILogo.png",
			linkTo: newAppUrl,
			title: newAppTitle,
			desc: newAppDesc,
			category: "Custom",
			accent: newAppAccent,
			icon: newAppIcon,
		};

		const updatedApps = [...customApps, newApp];
		setCustomApps(updatedApps);
		localStorage.setItem("sso_custom_apps", JSON.stringify(updatedApps));
		saveWorkspaceData({ custom_apps: updatedApps });

		// Reset form state
		setNewAppTitle("");
		setNewAppDesc("");
		setNewAppUrl("");
		setNewAppAccent("blue");
		setNewAppIcon("pi pi-box");
		setNewAppImage("");
		setShowAddAppDialog(false);
	};

	const handleDeleteApp = (app) => {
		const isConfirmed = window.confirm(`Are you sure you want to delete the application "${app.title}"?`);
		if (!isConfirmed) return;

		const isStatic = applications.some((staticApp) => staticApp.title === app.title || (app.originalTitle && staticApp.title === app.originalTitle));

		if (isStatic) {
			const originalTitle = app.originalTitle || app.title;
			const newDeleted = [...deletedStaticTitles, originalTitle];
			setDeletedStaticTitles(newDeleted);
			localStorage.setItem("sso_deleted_static_apps", JSON.stringify(newDeleted));
			saveWorkspaceData({ deleted_static_apps: newDeleted });
		} else {
			const newCustom = customApps.filter((customApp) => customApp.title !== app.title);
			setCustomApps(newCustom);
			localStorage.setItem("sso_custom_apps", JSON.stringify(newCustom));
			saveWorkspaceData({ custom_apps: newCustom });
		}
	};

	const handleStartEdit = (app) => {
		const isStatic = applications.some((staticApp) => staticApp.title === app.title || (app.originalTitle && staticApp.title === app.originalTitle));

		setEditingApp(app);
		setEditAppTitle(app.title);
		setEditAppDesc(app.desc);
		setEditAppUrl(app.linkTo);
		setEditAppAccent(app.accent || "blue");
		setEditAppIcon(app.icon || "pi pi-box");
		setEditAppImage(app.imageName || "");
		setEditAppOriginalTitle(isStatic ? (app.originalTitle || app.title) : "");
		setShowEditAppDialog(true);
	};

	const handleEditImageChange = (e) => {
		const file = e.target.files && e.target.files[0];
		if (!file) return;

		const reader = new FileReader();
		reader.onloadend = () => {
			setEditAppImage(reader.result);
		};
		reader.readAsDataURL(file);
	};

	const handleSaveEdit = (e) => {
		if (e) e.preventDefault();
		if (!editAppTitle || !editAppUrl) return;

		const isStatic = !!editAppOriginalTitle;

		if (isStatic) {
			const updatedApp = {
				originalTitle: editAppOriginalTitle,
				title: editAppTitle,
				desc: editAppDesc,
				linkTo: editAppUrl,
				accent: editAppAccent,
				icon: editAppIcon,
				imageName: editAppImage || "GILogo.png",
				category: editingApp.category
			};

			const otherModified = modifiedStaticApps.filter(
				(mod) => mod.originalTitle !== editAppOriginalTitle
			);
			const newModified = [...otherModified, updatedApp];
			setModifiedStaticApps(newModified);
			localStorage.setItem("sso_modified_static_apps", JSON.stringify(newModified));
			saveWorkspaceData({ modified_static_apps: newModified });
		} else {
			const updatedApp = {
				title: editAppTitle,
				desc: editAppDesc,
				linkTo: editAppUrl,
				accent: editAppAccent,
				icon: editAppIcon,
				imageName: editAppImage || "GILogo.png",
				category: "Custom"
			};

			const newCustom = customApps.map((customApp) =>
				customApp.title === editingApp.title ? updatedApp : customApp
			);
			setCustomApps(newCustom);
			localStorage.setItem("sso_custom_apps", JSON.stringify(newCustom));
			saveWorkspaceData({ custom_apps: newCustom });
		}

		// Reset form and close dialog
		setEditingApp(null);
		setEditAppTitle("");
		setEditAppDesc("");
		setEditAppUrl("");
		setEditAppAccent("blue");
		setEditAppIcon("pi pi-box");
		setEditAppImage("");
		setEditAppOriginalTitle("");
		setShowEditAppDialog(false);
	};

	// Dynamic mapping of applications to inject the actual token for CRMS-ERLDC
	const token = localStorage.getItem("token");
	const mappedApplications = useMemo(() => {
		const activeStaticApps = applications.filter(
			(app) => !deletedStaticTitles.includes(app.title)
		);

		return activeStaticApps.map((app) => {
			const modification = modifiedStaticApps.find(
				(mod) => mod.originalTitle === app.title
			);

			let resolvedApp = modification ? { ...app, ...modification } : app;

			// CRMS-ERLDC: links are kept with raw URLs; AppCard injects the token at click time

			return resolvedApp;
		});
	}, [token, deletedStaticTitles, modifiedStaticApps]);

	const allApplications = useMemo(() => {
		return [...mappedApplications, ...customApps];
	}, [mappedApplications, customApps]);

	const handleAddQuickLink = (e) => {
		if (e) e.preventDefault();
		if (!newQuickLinkLabel || !newQuickLinkUrl) return;

		const newLink = {
			label: newQuickLinkLabel,
			url: newQuickLinkUrl,
			tone: newQuickLinkTone,
			icon: newQuickLinkIcon,
		};

		const updatedLinks = [...customQuickLinks, newLink];
		setCustomQuickLinks(updatedLinks);
		localStorage.setItem("sso_custom_quick_links", JSON.stringify(updatedLinks));
		saveWorkspaceData({
			custom_quick_links: updatedLinks,
			deleted_static_quick_links: deletedStaticQuickLinks,
			modified_static_quick_links: modifiedStaticQuickLinks
		});

		// Reset form and close dialog
		setNewQuickLinkLabel("");
		setNewQuickLinkUrl("");
		setNewQuickLinkTone("teal");
		setNewQuickLinkIcon("pi pi-link");
		setShowAddQuickLinkDialog(false);
	};

	const handleStartEditQuickLink = (link) => {
		const isStatic = quickLinks.some((staticLink) => staticLink.label === link.label || (link.originalLabel && staticLink.label === link.originalLabel));

		setEditingQuickLink(link);
		setEditQuickLinkLabel(link.label);
		setEditQuickLinkUrl(link.url);
		setEditQuickLinkTone(link.tone || "teal");
		setEditQuickLinkIcon(link.icon || "pi pi-link");
		setEditQuickLinkOriginalLabel(isStatic ? (link.originalLabel || link.label) : "");
		setShowEditQuickLinkDialog(true);
	};

	const handleDeleteQuickLink = (link) => {
		const isConfirmed = window.confirm(`Are you sure you want to delete the quick link "${link.label}"?`);
		if (!isConfirmed) return;

		const isStatic = quickLinks.some((staticLink) => staticLink.label === link.label || (link.originalLabel && staticLink.label === link.originalLabel));

		if (isStatic) {
			const originalLabel = link.originalLabel || link.label;
			const newDeleted = [...deletedStaticQuickLinks, originalLabel];
			setDeletedStaticQuickLinks(newDeleted);
			localStorage.setItem("sso_deleted_static_quick_links", JSON.stringify(newDeleted));
			saveWorkspaceData({
				deleted_static_quick_links: newDeleted,
				modified_static_quick_links: modifiedStaticQuickLinks,
				custom_quick_links: customQuickLinks
			});
		} else {
			const newCustom = customQuickLinks.filter((customLink) => customLink.label !== link.label);
			setCustomQuickLinks(newCustom);
			localStorage.setItem("sso_custom_quick_links", JSON.stringify(newCustom));
			saveWorkspaceData({
				custom_quick_links: newCustom,
				deleted_static_quick_links: deletedStaticQuickLinks,
				modified_static_quick_links: modifiedStaticQuickLinks
			});
		}
	};

	const handleSaveEditQuickLink = (e) => {
		if (e) e.preventDefault();
		if (!editQuickLinkLabel || !editQuickLinkUrl) return;

		const isStatic = !!editQuickLinkOriginalLabel;

		if (isStatic) {
			const updatedLink = {
				originalLabel: editQuickLinkOriginalLabel,
				label: editQuickLinkLabel,
				url: editQuickLinkUrl,
				tone: editQuickLinkTone,
				icon: editQuickLinkIcon,
			};

			const otherModified = modifiedStaticQuickLinks.filter(
				(mod) => mod.originalLabel !== editQuickLinkOriginalLabel
			);
			const newModified = [...otherModified, updatedLink];
			setModifiedStaticQuickLinks(newModified);
			localStorage.setItem("sso_modified_static_quick_links", JSON.stringify(newModified));
			saveWorkspaceData({
				modified_static_quick_links: newModified,
				deleted_static_quick_links: deletedStaticQuickLinks,
				custom_quick_links: customQuickLinks
			});
		} else {
			const updatedLink = {
				label: editQuickLinkLabel,
				url: editQuickLinkUrl,
				tone: editQuickLinkTone,
				icon: editQuickLinkIcon,
			};

			const newCustom = customQuickLinks.map((customLink) =>
				customLink.label === editingQuickLink.label ? updatedLink : customLink
			);
			setCustomQuickLinks(newCustom);
			localStorage.setItem("sso_custom_quick_links", JSON.stringify(newCustom));
			saveWorkspaceData({
				custom_quick_links: newCustom,
				deleted_static_quick_links: deletedStaticQuickLinks,
				modified_static_quick_links: modifiedStaticQuickLinks
			});
		}

		// Reset form and close dialog
		setEditingQuickLink(null);
		setEditQuickLinkLabel("");
		setEditQuickLinkUrl("");
		setEditQuickLinkTone("teal");
		setEditQuickLinkIcon("pi pi-link");
		setEditQuickLinkOriginalLabel("");
		setShowEditQuickLinkDialog(false);
	};

	const allQuickLinks = useMemo(() => {
		const activeStaticQuickLinks = quickLinks.filter(
			(link) => !deletedStaticQuickLinks.includes(link.label)
		);

		const mappedStaticQuickLinks = activeStaticQuickLinks.map((link) => {
			const modification = modifiedStaticQuickLinks.find(
				(mod) => mod.originalLabel === link.label
			);
			return modification ? { ...link, ...modification } : link;
		});

		return [...mappedStaticQuickLinks, ...customQuickLinks];
	}, [customQuickLinks, deletedStaticQuickLinks, modifiedStaticQuickLinks]);

	// Password expiry for the logged-in user
	const [pwdExpiry, setPwdExpiry] = useState(null); // { daysRemaining, neverExpires }
	const [pwdBannerDismissed, setPwdBannerDismissed] = useState(false);

	// Session expiry warning modal
	const [showSessionWarning, setShowSessionWarning] = useState(false);
	const sessionWarnedRef = useRef(false);

	// Employee Directory States
	const [showEmpDirectory, setShowEmpDirectory] = useState(false);
	const [empDirView, setEmpDirView] = useState("ad"); // "ad" | "hrd"
	const [empDirDisplayMode, setEmpDirDisplayMode] = useState("table"); // "table" | "cards"
	const [empDeptFilter, setEmpDeptFilter] = useState([]); // array of selected department names; empty = all
	const [copyToast, setCopyToast] = useState(null); // toast message or null
	const [tabIndicatorStyle, setTabIndicatorStyle] = useState(null);
	const adTabRef = useRef(null);
	const hrdTabRef = useRef(null);
	const [empData, setEmpData] = useState([]);
	const [filters, setFilters] = useState({
		global: { value: null, matchMode: FilterMatchMode.CONTAINS },
	});
	const [globalFilterValue, setGlobalFilterValue] = useState("");

	// HRD Directory States (offline HR master data, all GRID-INDIA regions/offices)
	const [hrdFilters, setHrdFilters] = useState({
		global: { value: null, matchMode: FilterMatchMode.CONTAINS },
	});
	const [hrdGlobalFilterValue, setHrdGlobalFilterValue] = useState("");
	const [hrdRegionFilter, setHrdRegionFilter] = useState("All");

	// Avatar initials & theme colors helper
	const getInitials = useCallback((name) => {
		if (!name || typeof name !== "string") return "?";
		const parts = name.trim().split(/\s+/);
		if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
		return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
	}, []);

	// A single cohesive, muted tonal family (no rainbow) — flat colors, not gradients, for a calmer, more professional directory.
	const getAvatarStyle = useCallback((name) => {
		const tones = ["#1f4fd1", "#1a41ae", "#2b5fd9", "#12318a", "#334a7d", "#475569"];
		if (!name) return { background: tones[0] };
		let hash = 0;
		for (let i = 0; i < name.length; i++) {
			hash = name.charCodeAt(i) + ((hash << 5) - hash);
		}
		const index = Math.abs(hash) % tones.length;
		return { background: tones[index] };
	}, []);

	const handleCopyText = useCallback((text, label) => {
		if (!text) return;
		navigator.clipboard.writeText(text).then(() => {
			setCopyToast(`${label} copied to clipboard!`);
			setTimeout(() => {
				setCopyToast(null);
			}, 2500);
		}).catch(() => {
			// Fallback copy
			const el = document.createElement("textarea");
			el.value = text;
			document.body.appendChild(el);
			el.select();
			document.execCommand("copy");
			document.body.removeChild(el);
			setCopyToast(`${label} copied to clipboard!`);
			setTimeout(() => {
				setCopyToast(null);
			}, 2500);
		});
	}, []);

	const adDeptOptions = useMemo(() => {
		const set = new Set();
		empData.forEach((e) => {
			if (e.Department) set.add(e.Department);
		});
		return Array.from(set).sort().map((d) => ({ label: d, value: d }));
	}, [empData]);

	const hrdDeptOptions = useMemo(() => {
		const set = new Set();
		hrdEmployeeData.forEach((e) => {
			if (e.Department) set.add(e.Department);
		});
		return Array.from(set).sort().map((d) => ({ label: d, value: d }));
	}, []);

	const empTableData = useMemo(() => {
		let data = empData.map((emp) => ({
			...emp,
			ssoStatus: activeUsers.includes(emp.Emp_id) ? "Logged In" : "Offline",
		}));
		if (empDeptFilter.length > 0) {
			data = data.filter((emp) => empDeptFilter.includes(emp.Department));
		}
		return data;
	}, [empData, activeUsers, empDeptFilter]);

	const hrdRegionOptions = useMemo(() => {
		const counts = {};
		hrdEmployeeData.forEach((r) => {
			counts[r.Region] = (counts[r.Region] || 0) + 1;
		});
		const ordered = HRD_REGION_ORDER.filter((r) => counts[r]);
		return [
			{ key: "All", label: "All Regions", count: hrdEmployeeData.length },
			...ordered.map((r) => ({ key: r, label: r, count: counts[r] })),
		];
	}, []);

	const hrdFilteredData = useMemo(() => {
		let data = hrdEmployeeData;
		if (hrdRegionFilter !== "All") {
			data = data.filter((r) => r.Region === hrdRegionFilter);
		}
		if (empDeptFilter.length > 0) {
			data = data.filter((r) => empDeptFilter.includes(r.Department));
		}
		return data;
	}, [hrdRegionFilter, empDeptFilter]);

	// AD tab is restricted to the IT department; every other user only ever sees the HRD directory.
	const isViewingAd = empDirView === "ad" && userDepartment === "Information Technology (IT)";

	// Cards view isn't a DataTable, so it applies the search box itself (same fields as the table's globalFilterFields).
	const empDirQuery = (isViewingAd ? globalFilterValue : hrdGlobalFilterValue).trim();
	const empDirCardData = useMemo(() => {
		const rows = isViewingAd ? empTableData : hrdFilteredData;
		const q = empDirQuery.toLowerCase();
		if (!q) return rows;
		const fields = isViewingAd
			? ["Name", "Emp_id", "Department", "Mail", "Mobile", "ssoStatus"]
			: ["EmpNo", "Name", "Level", "Designation", "Department", "Region", "Location", "Mobile", "Email"];
		return rows.filter((r) => fields.some((f) => r[f] != null && String(r[f]).toLowerCase().includes(q)));
	}, [isViewingAd, empTableData, hrdFilteredData, empDirQuery]);

	const empDirStats = useMemo(() => {
		const rows = isViewingAd ? empTableData : hrdFilteredData;
		const depts = new Set(rows.map((r) => r.Department).filter(Boolean)).size;
		if (isViewingAd) {
			const online = rows.filter((r) => r.ssoStatus === "Logged In").length;
			return { total: rows.length, depts, second: currentUserId === "00162" ? { label: "Online now", value: online, icon: "pi pi-bolt", live: true } : null };
		}
		const locations = new Set(rows.map((r) => r.Location).filter(Boolean)).size;
		return { total: rows.length, depts, second: { label: "Locations", value: locations, icon: "pi pi-map-marker" } };
	}, [isViewingAd, empTableData, hrdFilteredData, currentUserId]);

	const highlightMatch = useCallback((text) => {
		if (text == null) return text;
		const str = String(text);
		if (!empDirQuery) return str;
		const i = str.toLowerCase().indexOf(empDirQuery.toLowerCase());
		if (i < 0) return str;
		return (
			<>
				{str.slice(0, i)}
				<mark className="emp-dir-hl">{str.slice(i, i + empDirQuery.length)}</mark>
				{str.slice(i + empDirQuery.length)}
			</>
		);
	}, [empDirQuery]);

	// Position the sliding tab indicator under whichever tab is active.
	useEffect(() => {
		if (!showEmpDirectory) return;
		const activeEl = isViewingAd ? adTabRef.current : hrdTabRef.current;
		if (activeEl) {
			setTabIndicatorStyle({ left: activeEl.offsetLeft, width: activeEl.offsetWidth });
		}
	}, [showEmpDirectory, isViewingAd]);

	const onHrdGlobalFilterChange = (e) => {
		const value = e.target.value;
		let _filters = { ...hrdFilters };
		_filters["global"].value = value;
		setHrdFilters(_filters);
		setHrdGlobalFilterValue(value);
	};

	const fetchEmpData = () => {
		setShowEmpDirectory(true);

		// Active Directory data is restricted to the IT department; everyone else only gets the HRD directory.
		const isItUser = userDepartment === "Information Technology (IT)";
		setEmpDirView(isItUser ? "ad" : "hrd");

		if (isItUser) {
			axios
				.get("https://sso.erldc.in:5000/emp_data", {
					headers: { Data: "Sanju8@92" },
				})
				.then((res) => {
					setEmpData(res.data);
				})
				.catch((err) => {
					console.error("Failed to fetch emp_data", err);
				});
		}

		// Fetch currently logged-in SSO users if currentUserId is 00162
		const token = localStorage.getItem("token");
		try {
			const decoded = token ? jwt_decode(token) : {};
			if (decoded.User === "00162") {
				axios
					.get(`${SSO_API}/active-users`, {
						headers: { Token: token },
					})
					.then((res) => {
						setActiveUsers(res.data || []);
					})
					.catch((err) => {
						console.error("Failed to fetch active users", err);
					});
			}
		} catch (e) {
			console.error("Error checking user ID or fetching active users", e);
		}
	};

	const onGlobalFilterChange = (e) => {
		const value = e.target.value;
		let _filters = { ...filters };
		_filters["global"].value = value;
		setFilters(_filters);
		setGlobalFilterValue(value);
	};

	// ── Export helpers ────────────────────────────────────────────────────────
	const getExportRows = () =>
		empTableData.map((emp, idx) => ({
			"S.No.": idx + 1,
			"Name": emp.Name || "",
			"Department": emp.Department || "",
			"Employee ID": emp.Emp_id || "",
			"Email ID": emp.Mail || "",
			"Contact Number": emp.Mobile || "",
		}));

	const getHrdExportRows = () =>
		hrdFilteredData.map((emp, idx) => ({
			"S.No.": idx + 1,
			"Emp No": emp.EmpNo || "",
			"Name": emp.Name || "",
			"Level": emp.Level || "",
			"Designation": emp.Designation || "",
			"Department": emp.Department || "",
			"Region": emp.Region || "",
			"Location": emp.Location || "",
			"Mobile": emp.Mobile || "",
			"Email": emp.Email || "",
		}));

	const downloadAsExcel = () => {
		const rows = getExportRows();
		const ws = XLSX.utils.json_to_sheet(rows);
		// Set column widths
		ws["!cols"] = [
			{ wch: 7 }, // S.No.
			{ wch: 32 }, // Name
			{ wch: 36 }, // Department
			{ wch: 14 }, // Employee ID
			{ wch: 38 }, // Email ID
			{ wch: 18 }, // Contact Number
		];
		const wb = XLSX.utils.book_new();
		XLSX.utils.book_append_sheet(wb, ws, "Employee Directory");
		XLSX.writeFile(wb, "ERLDC_Employee_Directory.xlsx");
	};

	const downloadHrdAsExcel = () => {
		const rows = getHrdExportRows();
		const ws = XLSX.utils.json_to_sheet(rows);
		ws["!cols"] = [
			{ wch: 7 }, // S.No.
			{ wch: 10 }, // Emp No
			{ wch: 30 }, // Name
			{ wch: 7 }, // Level
			{ wch: 18 }, // Designation
			{ wch: 18 }, // Department
			{ wch: 9 }, // Region
			{ wch: 14 }, // Location
			{ wch: 14 }, // Mobile
			{ wch: 32 }, // Email
		];
		const wb = XLSX.utils.book_new();
		XLSX.utils.book_append_sheet(wb, ws, "HRD Directory");
		XLSX.writeFile(wb, `GridIndia_HRD_Directory${hrdRegionFilter !== "All" ? `_${hrdRegionFilter}` : ""}.xlsx`);
	};

	// Generic docx table builder shared by both the AD and HRD directory exports
	const buildAndDownloadWordDoc = async ({ heading, rows, headers, colWidths, filename }) => {
		const cellBorder = {
			top: { style: BorderStyle.SINGLE, size: 6, color: "CBD5E1" },
			bottom: { style: BorderStyle.SINGLE, size: 6, color: "CBD5E1" },
			left: { style: BorderStyle.SINGLE, size: 6, color: "CBD5E1" },
			right: { style: BorderStyle.SINGLE, size: 6, color: "CBD5E1" },
		};

		const makeCell = (text, colIdx, isHeader = false) =>
			new TableCell({
				borders: cellBorder,
				shading: isHeader ? { fill: "1E3A5F" } : undefined,
				children: [
					new Paragraph({
						children: [
							new TextRun({
								text: String(text ?? ""),
								bold: isHeader,
								color: isHeader ? "FFFFFF" : "1E293B",
								size: isHeader ? 22 : 20,
								font: "Calibri",
							}),
						],
						alignment: AlignmentType.LEFT,
					}),
				],
				width: { size: colWidths[colIdx], type: WidthType.DXA },
			});

		const headerRow = new TableRow({
			tableHeader: true,
			children: headers.map((h, idx) => makeCell(h, idx, true)),
		});

		const dataRows = rows.map(
			(row) =>
				new TableRow({
					children: Object.values(row).map((val, idx) => makeCell(val, idx, false)),
				})
		);

		const table = new Table({
			width: { size: colWidths.reduce((a, b) => a + b, 0), type: WidthType.DXA },
			rows: [headerRow, ...dataRows],
		});

		const doc = new Document({
			sections: [
				{
					properties: {},
					children: [
						new Paragraph({
							heading: HeadingLevel.HEADING_1,
							children: [
								new TextRun({
									text: heading,
									bold: true,
									color: "1E3A5F",
									size: 32,
									font: "Calibri",
								}),
							],
						}),
						new Paragraph({
							children: [
								new TextRun({
									text: `Total Personnel: ${rows.length}  |  Generated: ${new Date().toLocaleString("en-IN")}`,
									color: "64748B",
									size: 18,
									italics: true,
									font: "Calibri",
								}),
							],
							spacing: { after: 240 },
						}),
						table,
					],
				},
			],
		});

		const blob = await Packer.toBlob(doc);
		saveAs(blob, filename);
	};

	const downloadAsWord = () =>
		buildAndDownloadWordDoc({
			heading: "ERLDC – Employee Directory",
			rows: getExportRows(),
			headers: ["S.No.", "Name", "Department", "Employee ID", "Email ID", "Contact Number"],
			colWidths: [600, 2000, 2800, 1400, 3000, 1800], // twips (1/20 pt)
			filename: "ERLDC_Employee_Directory.docx",
		});

	const downloadHrdAsWord = () =>
		buildAndDownloadWordDoc({
			heading: "GRID-INDIA – HRD Employee Directory",
			rows: getHrdExportRows(),
			headers: ["S.No.", "Emp No", "Name", "Level", "Designation", "Department", "Region", "Location", "Mobile", "Email"],
			colWidths: [500, 700, 2200, 500, 1300, 1400, 800, 1200, 1200, 2600], // twips (1/20 pt)
			filename: `GridIndia_HRD_Directory${hrdRegionFilter !== "All" ? `_${hrdRegionFilter}` : ""}.docx`,
		});


	const saveWorkspaceData = (payload) => {
		const token = localStorage.getItem("token");
		axios.post(`${SSO_API}/workspace-data`, payload, {
			headers: { Token: token }
		}).catch((err) => {
			console.error("Failed to save workspace data", err);
		});
	};

	const onClickLogout = useCallback(() => {
		signOut().finally(() => navigate("/"));
	}, [navigate]);

	useEffect(() => {
		const token = localStorage.getItem("token");

		if (!token) {
			navigate("/");
			return;
		}

		try {
			const decoded = jwt_decode(token);

			if (!decoded.Login) {
				localStorage.removeItem("token");
				navigate("/");
				return;
			}

			setUserDepartment(decoded.Department);
			setUserName(typeof decoded.Person_Name === "string" ? decoded.Person_Name : typeof decoded.Name === "string" ? decoded.Name : "");
			setCurrentUserId(decoded.User || "");
			setSessionExpiresAt(new Date(Date.now() + sessionTimeLeft()));
			setIsCheckingSession(false);

			// Fetch workspace data from backend
			axios
				.get(`${SSO_API}/workspace-data`, {
					headers: { Token: token },
				})
				.then((res) => {
					const data = res.data;
					if (data) {
						if (data.custom_apps) setCustomApps(data.custom_apps);
						if (data.deleted_static_apps) setDeletedStaticTitles(data.deleted_static_apps);
						if (data.modified_static_apps) setModifiedStaticApps(data.modified_static_apps);
						if (data.custom_quick_links) setCustomQuickLinks(data.custom_quick_links);
						if (data.deleted_static_quick_links) setDeletedStaticQuickLinks(data.deleted_static_quick_links);
						if (data.modified_static_quick_links) setModifiedStaticQuickLinks(data.modified_static_quick_links);
					}
				})
				.catch((err) => {
					console.error("Failed to fetch workspace data", err);
				});

			// Fetch password expiry for this user (non-blocking)
			axios.post(`${SSO_API}/password-expiry`, {}, { headers: { Token: token } })
				.then(res => setPwdExpiry(res.data))
				.catch(() => { }); // silently ignore
		} catch (error) {
			localStorage.removeItem("token");
			navigate("/");
		}
	}, [navigate]);

	// The session was renewed: start the countdown again and drop the warning
	useEffect(() => onTokenChange(() => {
		const left = sessionTimeLeft();
		if (!left) return;
		setSessionExpiresAt(new Date(Date.now() + left));
		if (left > SESSION_WARNING_THRESHOLD * 1000) {
			sessionWarnedRef.current = false;
			setShowSessionWarning(false);
		}
	}), []);

	useEffect(() => {
		const timerId = window.setInterval(() => {
			setNow(new Date());
		}, 1000);

		return () => window.clearInterval(timerId);
	}, []);

	// Fetch and increment site visit counter
	useEffect(() => {
		axios.get("https://sso.erldc.in:5000/site-visits")
			.then((res) => {
				const total = res.data.count;
				setSiteVisits(total);
				// Animate count-up from (total - up to 60) to total
				const start = Math.max(0, total - 60);
				let current = start;
				const step = Math.ceil((total - start) / 40);
				const interval = setInterval(() => {
					current = Math.min(current + step, total);
					setDisplayedVisits(current);
					if (current >= total) clearInterval(interval);
				}, 28);
			})
			.catch(() => { }); // silently ignore if backend unreachable
	}, []);

	// Fetch today's first punch-in time for user 00162 (once per calendar day)
	useEffect(() => {
		if (currentUserId !== "00162") return;
		const today = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD
		try {
			const cached = localStorage.getItem("sso_punch_00162");
			if (cached) {
				const data = JSON.parse(cached);
				if (data.date === today && data.punch_time && data.punch_time !== "NP" && data.punch_time !== "ERROR") {
					setPunchInTime(data.punch_time);
					if (data.lc_utilized !== undefined && Number(data.punch_time.split(':')[0]) > 8 && Number(data.punch_time.split(':')[1]) > 29) {
						setLcUtilized(Number(data.lc_utilized) + 1);
					}
					else if (data.lc_utilized !== undefined) {
						setLcUtilized(Number(data.lc_utilized));
					}
					return;
				}
			}
		} catch { /* ignore parse errors */ }
		const AMS_URL = `${SSO_API}/attendance-punch`;

		const token = localStorage.getItem("token");
		axios.get(AMS_URL, {
			responseType: 'text',
			headers: { Token: token }
		})
			.then((res) => {
				const html = res.data;
				const todayDay = new Date().getDate().toString();
				const parser = new DOMParser();
				const doc = parser.parseFromString(html, "text/html");
				const cells = doc.querySelectorAll("td");

				let foundTime = "NP"; // Default to No Punch
				let maxLc = 0;

				for (const td of cells) {
					// Convert HTML tags (like <br>) to spaces before replacing whitespace, so "17<br>09:43" becomes "17 09:43" instead of "1709:43"
					const text = td.innerHTML.replace(/<[^>]+>/g, " ").trim().replace(/\s+/g, " ");

					// Scan for LC: X
					const lcMatch = text.match(/LC:\s*(\d+)/i);
					if (lcMatch) {
						const val = parseInt(lcMatch[1], 10);
						if (val > maxLc) maxLc = val;
					}

					const tokens = text.split(" ");
					if (tokens[0] === todayDay) {
						const match = text.match(/\d{1,2}:\d{2}:\d{2}\s*(AM|PM)/i);
						if (match) {
							foundTime = match[0];
						}
					}
				}
				setPunchInTime(foundTime);
				// If in-time is after 09:30, today counts as an LC (not yet reflected in AMS until logout)
				let displayLc = maxLc;
				if (foundTime !== "NP" && foundTime !== "ERROR") {
					const timeMatch = foundTime.match(/(\d{1,2}):(\d{2}):\d{2}\s*(AM|PM)/i);
					if (timeMatch) {
						let fh = parseInt(timeMatch[1], 10);
						const fm = parseInt(timeMatch[2], 10);
						const fmer = timeMatch[3].toUpperCase();
						if (fmer === "PM" && fh !== 12) fh += 12;
						if (fmer === "AM" && fh === 12) fh = 0;
						// After 09:30 → pending LC for today
						if (fh > 9 || (fh === 9 && fm >= 30)) {
							displayLc = maxLc + 1;
						}
					}
					// Persist raw maxLc so the cached-path +1 logic stays consistent on reload
					localStorage.setItem("sso_punch_00162", JSON.stringify({ date: today, punch_time: foundTime, lc_utilized: maxLc }));
				}
				setLcUtilized(displayLc);
			})
			.catch((err) => {
				console.error("AMS fetch failed:", err);
				setPunchInTime("ERROR");
			});
	}, [currentUserId]);

	useEffect(() => {
		if (!sessionExpiresAt || isCheckingSession) {
			return;
		}

		// Compute inline to avoid TDZ — remainingSessionSeconds useMemo is declared later
		const secsLeft = Math.max(0, Math.floor((sessionExpiresAt.getTime() - now.getTime()) / 1000));

		// Show warning modal when < SESSION_WARNING_THRESHOLD seconds remain
		if (secsLeft <= SESSION_WARNING_THRESHOLD && !sessionWarnedRef.current) {
			sessionWarnedRef.current = true;
			setShowSessionWarning(true);
		}
	}, [isCheckingSession, now, sessionExpiresAt]);

	const categories = useMemo(
		() => ["All", ...Array.from(new Set(allApplications.map((app) => app.category)))],
		[allApplications]
	);

	// Live 8h34m countdown derived from punch-in time + existing `now` ticker
	const workCountdown = useMemo(() => {
		if (!punchInTime || punchInTime === "NP" || punchInTime === "ERROR") return null;
		// Parse "09:15:40 AM" → total seconds since midnight
		const match = punchInTime.match(/(\d{1,2}):(\d{2}):(\d{2})\s*(AM|PM)/i);
		if (!match) return null;
		let [, h, m, s, mer] = match;
		h = parseInt(h, 10); m = parseInt(m, 10); s = parseInt(s, 10);
		if (mer.toUpperCase() === "PM" && h !== 12) h += 12;
		if (mer.toUpperCase() === "AM" && h === 12) h = 0;
		// Build punch-in Date using today's date
		const punchDate = new Date(now);
		punchDate.setHours(h, m, s, 0);
		const TARGET = 8 * 3600 + 34 * 60; // 30840 seconds = 8h34m
		const inText = formatClock(punchDate);
		const expectedOutText = formatClock(ceilToMinute(new Date(punchDate.getTime() + EXPECTED_SHIFT_SECONDS * 1000)));
		const elapsed = Math.floor((now.getTime() - punchDate.getTime()) / 1000);
		const remaining = TARGET - elapsed;
		if (remaining <= 0) return { done: true, text: "Completed ✓", remaining: 0, inText, expectedOutText };
		const rh = Math.floor(remaining / 3600);
		const rm = Math.floor((remaining % 3600) / 60);
		const rs = remaining % 60;
		return {
			done: false,
			remaining,
			inText,
			expectedOutText,
			text: `${String(rh).padStart(2, "0")}:${String(rm).padStart(2, "0")}:${String(rs).padStart(2, "0")}`,
		};
	}, [punchInTime, now]);


	const filteredApps = useMemo(() => {
		const normalizedQuery = query.trim().toLowerCase();

		return allApplications.filter((app) => {
			const categoryMatch =
				activeCategory === "All" || app.category === activeCategory;
			const queryMatch =
				!normalizedQuery ||
				[app.title, app.desc, app.category]
					.join(" ")
					.toLowerCase()
					.includes(normalizedQuery);

			return categoryMatch && queryMatch;
		});
	}, [activeCategory, query, allApplications]);

	const todayDate = useMemo(
		() =>
			new Intl.DateTimeFormat("en-IN", {
				weekday: "short",
				day: "2-digit",
				month: "short",
				year: "numeric",
			}).format(now),
		[now]
	);

	const currentTime = useMemo(
		() =>
			new Intl.DateTimeFormat("en-IN", {
				hour: "2-digit",
				minute: "2-digit",
				second: "2-digit",
				hour12: true,
			}).format(now),
		[now]
	);

	const remainingSessionSeconds = useMemo(() => {
		if (!sessionExpiresAt) {
			return 0;
		}

		return Math.max(
			0,
			Math.floor((sessionExpiresAt.getTime() - now.getTime()) / 1000)
		);
	}, [now, sessionExpiresAt]);

	const sessionCountdown = useMemo(
		() => formatCountdown(remainingSessionSeconds),
		[remainingSessionSeconds]
	);

	const sessionProgressPercent = useMemo(
		() => (remainingSessionSeconds / (SESSION_DURATION_MS / 1000)) * 100,
		[remainingSessionSeconds]
	);

	// Recomputed only when the hour changes; the clock ticks every second.
	const currentHour = now.getHours();
	const greeting = useMemo(() => {
		if (currentHour >= 5 && currentHour < 12) return { text: "Good Morning", icon: "pi-sun", tone: "morning" };
		if (currentHour >= 12 && currentHour < 17) return { text: "Good Afternoon", icon: "pi-sun", tone: "afternoon" };
		if (currentHour >= 17 && currentHour < 21) return { text: "Good Evening", icon: "pi-cloud", tone: "evening" };
		return { text: "Good Night", icon: "pi-moon", tone: "night" };
	}, [currentHour]);

	const searchRef = useRef(null);

	// Ctrl/Cmd + K focuses the application search from anywhere on the page
	useEffect(() => {
		const onKey = (event) => {
			if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
				event.preventDefault();
				searchRef.current?.focus();
				searchRef.current?.select();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	if (isCheckingSession) {
		return (
			<main className="dashboard-shell dashboard-shell--loading">
				<div className="portal-loader" role="status" aria-live="polite">
					<img src={GILogo} alt="Grid India" />
					<span />
					<p>Securing your ERLDC workspace</p>
				</div>
			</main>
		);
	}

	const isIT = userDepartment === "Information Technology (IT)";
	const displayName = typeof userName === "string" && userName ? userName : "";
	const pwdExpiringSoon = Boolean(
		pwdExpiry && !pwdExpiry.never_expires && pwdExpiry.days_remaining !== null && pwdExpiry.days_remaining <= 7
	);
	const openQuickLink = (url) => window.open(url, "_blank", "noopener,noreferrer");

	const workspaceTools = [
		{ key: "directory", title: "Employee Directory", sub: "Find colleagues & contacts", icon: "pi pi-address-book", tone: "blue", onClick: fetchEmpData },
		{ key: "rooms", title: "Conference Rooms", sub: "Check & reserve rooms", icon: "pi pi-calendar", tone: "violet", onClick: () => navigate("/conference-rooms") },
		// The leave pages are for the IT department only; the server enforces it
		...(isIT ? [{ key: "leave", title: "Leave Management", sub: "Apply, track & approve", icon: "pi pi-calendar-plus", tone: "green", onClick: () => navigate("/leave") }] : []),
		{ key: "circulars", title: "Circulars & HR", sub: "Policies and documents", icon: "pi pi-file-pdf", tone: "amber", onClick: () => navigate("/circulars") },
	];

	return (
		<main className="dashboard-shell">
			<a href="#applications" className="sso-skip-link">Skip to applications</a>

			{/* ── Hero ─────────────────────────────────────────────────── */}
			<header className="dx-hero">
				<div className="dx-hero__bg" aria-hidden="true">
					<div className="dx-hero__art" />
					<div className="dx-hero__veil" />
					<NightSky stars={60} shooting={2} sparks={0} fireflies={14} />
				</div>

				<nav className="dx-topbar" aria-label="Portal navigation">
					<div className="dx-brand">
						<span className="dx-brand__logo">
							<img src={GILogo} alt="Grid India" />
						</span>
						<span className="dx-brand__divider" aria-hidden="true" />
						<span className="dx-brand__text">
							<strong>ERLDC</strong>
							<span>Eastern Regional Load Dispatch Centre</span>
						</span>
					</div>

					<div className="dx-topbar__actions">
						<MenuButton
							buttonClassName="dx-glass-btn"
							ariaLabel="Quick links"
							panelClassName="dx-panel dx-panel--links"
							label={(
								<>
									<i className="pi pi-th-large" aria-hidden="true" />
									<span className="dx-glass-btn__label">Quick Links</span>
									<i className="pi pi-chevron-down dx-chev" aria-hidden="true" />
								</>
							)}
						>
							{(close) => (
								<>
									<div className="dx-panel__head">
										<strong>Quick Links</strong>
										<span>{allQuickLinks.length + floatingQuickLinks.length} portals</span>
									</div>
									<div className="dx-panel__scroll">
										<p className="dx-panel__group">Grid-India</p>
										<ul className="dx-link-list">
											{allQuickLinks.map((link) => (
												<li key={link.label} className={`dx-link dx-tone--${link.tone}`}>
													<button
														type="button"
														className="dx-link__main"
														onClick={() => { close(); openQuickLink(link.url); }}
													>
														<span className="dx-link__icon"><i className={link.icon} aria-hidden="true" /></span>
														<span className="dx-link__label">{link.label}</span>
														<i className="pi pi-arrow-up-right dx-link__arrow" aria-hidden="true" />
													</button>
													{isIT && (
														<span className="dx-link__admin">
															<button
																type="button"
																className="dx-link__admin-btn"
																title="Edit quick link"
																aria-label={`Edit ${link.label}`}
																onClick={() => { close(); handleStartEditQuickLink(link); }}
															>
																<i className="pi pi-pencil" aria-hidden="true" />
															</button>
															<button
																type="button"
																className="dx-link__admin-btn dx-link__admin-btn--danger"
																title="Delete quick link"
																aria-label={`Delete ${link.label}`}
																onClick={() => { close(); handleDeleteQuickLink(link); }}
															>
																<i className="pi pi-trash" aria-hidden="true" />
															</button>
														</span>
													)}
												</li>
											))}
										</ul>
										{isIT && (
											<button
												type="button"
												className="dx-link-add"
												onClick={() => { close(); setShowAddQuickLinkDialog(true); }}
											>
												<i className="pi pi-plus" aria-hidden="true" /> Add quick link
											</button>
										)}

										<p className="dx-panel__group">External portals</p>
										<ul className="dx-link-list">
											{floatingQuickLinks.map((portal) => (
												<li key={portal.label} className={`dx-link dx-tone--${portal.tone}`}>
													<a
														href={portal.url}
														target="_blank"
														rel="noopener noreferrer"
														className="dx-link__main"
														onClick={close}
													>
														<span className="dx-link__icon"><i className={portal.icon} aria-hidden="true" /></span>
														<span className="dx-link__label">
															{portal.label}
															{portal.shortDesc && <small>{portal.shortDesc}</small>}
														</span>
														<i className="pi pi-arrow-up-right dx-link__arrow" aria-hidden="true" />
													</a>
												</li>
											))}
										</ul>
									</div>
								</>
							)}
						</MenuButton>

						<button type="button" className="dx-glass-btn" aria-label="ERLDC Holidays" title="ERLDC Holidays"
							onClick={() => navigate("/holidays")}>
							<i className="pi pi-calendar" aria-hidden="true" />
							<span className="dx-glass-btn__label">ERLDC Holidays</span>
						</button>

						<MenuButton
							buttonClassName="dx-glass-btn dx-user-btn"
							ariaLabel="Account menu"
							panelClassName="dx-panel dx-panel--user"
							label={(
								<>
									<span className="dx-avatar">{getInitials(displayName || currentUserId)}</span>
									<span className="dx-glass-btn__label">{displayName || currentUserId}</span>
									{pwdExpiringSoon && <span className="dx-alert-dot" aria-hidden="true" />}
									<i className="pi pi-chevron-down dx-chev" aria-hidden="true" />
								</>
							)}
						>
							{(close) => (
								<>
									<div className="dx-user-card">
										<span className="dx-avatar dx-avatar--lg">{getInitials(displayName || currentUserId)}</span>
										<div>
											<strong>{displayName || "ERLDC user"}</strong>
											<span>ID {currentUserId}{userDepartment ? ` · ${userDepartment}` : ""}</span>
										</div>
									</div>
									<div className="dx-session-meter" style={{ "--p": `${sessionProgressPercent}%` }}>
										<div>
											<span>Session remaining</span>
											<strong>{sessionCountdown}</strong>
										</div>
										<span className="dx-session-meter__bar" aria-hidden="true" />
									</div>
									<div className="dx-menu-list">
										<button type="button" className="dx-menu-item" onClick={() => { close(); navigate("/reset-password"); }}>
											<i className="pi pi-key" aria-hidden="true" />
											<span>Change password</span>
											{pwdExpiringSoon && <span className="dx-badge dx-badge--warn">{pwdExpiry.days_remaining}d left</span>}
										</button>
										{isIT && (
											<button type="button" className="dx-menu-item" onClick={() => { close(); navigate("/admin"); }}>
												<i className="pi pi-shield" aria-hidden="true" />
												<span>Admin console</span>
											</button>
										)}
										<span className="dx-menu-sep" aria-hidden="true" />
										<button type="button" className="dx-menu-item dx-menu-item--danger" onClick={onClickLogout}>
											<i className="pi pi-sign-out" aria-hidden="true" />
											<span>Log out</span>
										</button>
									</div>
								</>
							)}
						</MenuButton>

						<ThemeToggle className="dx-glass-btn dx-glass-btn--icon" />
					</div>
				</nav>

				<div className="dx-hero__body">
					<div className="dx-hero__intro">
						<p className={`dx-hero__greeting dx-hero__greeting--${greeting.tone} dx-rise`} style={{ "--d": 1 }}>
							<span className="dx-hero__greeting-icon" key={greeting.tone} aria-hidden="true">
								<i className={`pi ${greeting.icon}`} />
							</span>
							{greeting.text},
						</p>
						<h1 className="dx-hero__name dx-rise" style={{ "--d": 2 }}>
							{displayName || "Welcome back"}
							<span className="dx-wave" aria-hidden="true">👋</span>
						</h1>
						<p className="dx-hero__lede dx-rise" style={{ "--d": 3 }}>Welcome to the ERLDC Grid-India Portal</p>

						<div className="dx-search dx-rise" style={{ "--d": 4 }} role="search">
							<i className="pi pi-search" aria-hidden="true" />
							<input
								ref={searchRef}
								type="search"
								value={query}
								onChange={(event) => setQuery(event.target.value)}
								onKeyDown={(event) => { if (event.key === "Escape") setQuery(""); }}
								placeholder="Search applications, tools or categories…"
								aria-label="Search applications"
							/>
							{query ? (
								<button type="button" className="dx-search__clear" aria-label="Clear search" onClick={() => { setQuery(""); searchRef.current?.focus(); }}>
									<i className="pi pi-times" aria-hidden="true" />
								</button>
							) : (
								<kbd className="dx-search__kbd">Ctrl K</kbd>
							)}
						</div>
					</div>

					<div className="dx-hero__status dx-rise" style={{ "--d": 5 }}>
						<span className="dx-pill">
							<i className="pi pi-verified" aria-hidden="true" />
							Secure · Simple · Efficient
						</span>
						<span className="dx-pill dx-pill--clock">
							<i className="pi pi-calendar" aria-hidden="true" />
							{todayDate}
							<strong>{currentTime}</strong>
						</span>
					</div>
				</div>

				<svg className="dx-hero__curve" viewBox="0 0 1440 120" preserveAspectRatio="none" aria-hidden="true">
					<path d="M0 120 L0 64 C 260 8 620 -6 980 34 C 1180 56 1320 84 1440 92 L1440 120 Z" />
				</svg>
			</header>

			{/* ── Session Expiry Warning Modal ─────────────────────────── */}
			<Dialog
				visible={showSessionWarning}
				onHide={() => setShowSessionWarning(false)}
				className="session-warn-dialog"
				modal
				closable={false}
				header={(
					<div className="session-warn-header">
						<i className="pi pi-clock" />
						Session Expiring Soon
					</div>
				)}
				style={{ width: "min(440px, 92vw)" }}
			>
				<div className="session-warn-body">
					<div className="session-warn-countdown">{sessionCountdown}</div>
					<p>You have been inactive for a while and will be signed out soon. Any unsaved work may be lost.</p>
					<div className="session-warn-actions">
						<button type="button" className="session-warn-btn session-warn-btn--stay"
							onClick={() => { setShowSessionWarning(false); renewSession(true); }}>
							<i className="pi pi-check" /> Stay Logged In
						</button>
						<button type="button" className="session-warn-btn session-warn-btn--logout"
							onClick={onClickLogout}>
							<i className="pi pi-sign-out" /> Logout Now
						</button>
					</div>
				</div>
			</Dialog>

			<section className="dashboard-workspace dx-workspace">
				{/* ── Workspace tools ─────────────────────────────────── */}
				<div className="dx-tools" aria-label="Workspace tools">
					{workspaceTools.map((tool, i) => (
						<button
							key={tool.key}
							type="button"
							className={`dx-tool dx-tone--${tool.tone}`}
							style={{ "--i": i }}
							onClick={tool.onClick}
						>
							<span className="dx-tool__icon"><i className={tool.icon} aria-hidden="true" /></span>
							<span className="dx-tool__text">
								<strong>{tool.title}</strong>
								<span>{tool.sub}</span>
							</span>
							<i className="pi pi-chevron-right dx-tool__arrow" aria-hidden="true" />
						</button>
					))}

					{/* Attendance punch widget — only for user 00162; opens the AMS attendance page */}
					{currentUserId === "00162" && (
						<a
							href={AMS_ATTENDANCE_URL}
							target="_blank"
							rel="noopener noreferrer"
							className={`dx-tool dx-tool--punch dx-tone--${workCountdown?.done ? "green" : workCountdown?.remaining < 1800 ? "amber" : "indigo"}`}
							style={{ "--i": workspaceTools.length, "--p": `${workCountdown && !workCountdown.done ? Math.max(0, Math.min(100, (workCountdown.remaining / 30840) * 100)) : 0}%` }}
							aria-label="Open AMS attendance in a new tab"
							title="Open AMS attendance"
						>
							<span className="dx-tool__icon">
								<i className={!punchInTime ? "pi pi-spin pi-spinner" : punchInTime === "ERROR" ? "pi pi-exclamation-triangle" : punchInTime === "NP" ? "pi pi-calendar-times" : workCountdown?.done ? "pi pi-check-circle" : "pi pi-stopwatch"} aria-hidden="true" />
							</span>
							<span className="dx-tool__text">
								<strong className="dx-mono">
									{!punchInTime ? "Loading…" : punchInTime === "ERROR" ? "Fetch failed" : punchInTime === "NP" ? "No punch" : workCountdown?.text ?? "--:--:--"}
								</strong>
								{workCountdown ? (
									<>
										<span className="dx-punch__times">
											<span>In <b>{workCountdown.inText}</b></span>
											<span>
												<i className="pi pi-arrow-right" aria-hidden="true" /> Out <b>{workCountdown.expectedOutText}</b>
											</span>
										</span>
										<span>
											{workCountdown.done ? "8h 34m completed" : "Time left"}
											{` · LC ${lcUtilized}/8`}
										</span>
									</>
								) : (
									<span>
										{!punchInTime ? "Fetching punch in" : punchInTime === "ERROR" ? "CORS / network error" : "Attendance"}
										{punchInTime && punchInTime !== "ERROR" && ` · LC ${lcUtilized}/8`}
									</span>
								)}
							</span>
							<i className="pi pi-external-link dx-tool__arrow" aria-hidden="true" />
							<span className="dx-tool__progress" aria-hidden="true" />
						</a>
					)}
				</div>

				{/* ── Password Expiry Banner ──────────────────────────────── */}
				{pwdExpiringSoon && !pwdBannerDismissed && (
					<div className={`dashboard-pwd-banner ${pwdExpiry.days_remaining <= 3 ? "dashboard-pwd-banner--critical" : ""}`} role="alert">
						<div className="dashboard-pwd-banner__icon">
							<i className={`pi ${pwdExpiry.days_remaining === 0 ? "pi-times-circle" : "pi-exclamation-triangle"}`} />
						</div>
						<div className="dashboard-pwd-banner__body">
							<strong>
								{pwdExpiry.days_remaining === 0
									? "Your password has expired!"
									: `Your password expires in ${pwdExpiry.days_remaining} day${pwdExpiry.days_remaining === 1 ? "" : "s"}.`}
							</strong>
							{" "}Reset it now to avoid being locked out of all ERLDC systems.
						</div>
						<button
							type="button"
							className="dashboard-pwd-banner__btn"
							onClick={() => navigate("/reset-password")}
						>
							<i className="pi pi-key" /> Reset Password
						</button>
						<button
							type="button"
							className="dashboard-pwd-banner__dismiss"
							aria-label="Dismiss"
							onClick={() => setPwdBannerDismissed(true)}
						>
							<i className="pi pi-times" />
						</button>
					</div>
				)}

				{/* ── Applications ─────────────────────────────────────── */}
				<div className="dx-section-head" id="applications">
					<h2>
						<span className="dx-section-head__icon"><i className="pi pi-th-large" aria-hidden="true" /></span>
						Your Applications
						<span className="dx-count" aria-label={`${filteredApps.length} visible`}>{filteredApps.length}</span>
					</h2>
					<span className="dx-section-head__rule" aria-hidden="true" />
					<div className="dx-tabs" role="toolbar" aria-label="Application categories">
						{categories.map((category) => (
							<button
								type="button"
								key={category}
								className={activeCategory === category ? "dx-tab dx-tab--active" : "dx-tab"}
								aria-pressed={activeCategory === category}
								onClick={() => setActiveCategory(category)}
							>
								{category}
							</button>
						))}
					</div>
				</div>

				<div className="app-grid" aria-live="polite">
					{filteredApps.map((app, index) => (
						<AppCard
							key={app.title}
							{...app}
							index={index}
							showEditOption={currentUserId === "00162" || isIT}
							showDeleteOption={currentUserId === "00162"}
							onEdit={() => handleStartEdit(app)}
							onDelete={() => handleDeleteApp(app)}
						/>
					))}
					{isIT && (
						<button
							type="button"
							className="app-card app-card--add-placeholder"
							style={{ "--i": Math.min(filteredApps.length, 12) }}
							onClick={() => setShowAddAppDialog(true)}
						>
							<span className="app-card--add-placeholder__icon">
								<i className="pi pi-plus" aria-hidden="true" />
							</span>
							<h3>Add Application</h3>
							<p>Register a new internal workspace link</p>
						</button>
					)}
				</div>

				{filteredApps.length === 0 && (
					<div className="dashboard-empty">
						<span className="dashboard-empty__icon"><i className="pi pi-search" aria-hidden="true" /></span>
						<p>No applications match “{query || activeCategory}”</p>
						<button type="button" className="sso-btn sso-btn--ghost" onClick={() => { setQuery(""); setActiveCategory("All"); }}>
							Clear filters
						</button>
					</div>
				)}

				<Dialog
					header={
						<div className="emp-dir-dialog-header">
							<div className="emp-dir-dialog-header__bg" aria-hidden="true">
								<NightSky stars={40} shooting={1} sparks={0} fireflies={6} />
							</div>
							<span className="emp-dir-dialog-header__icon">
								<i className="pi pi-address-book" />
							</span>
							<div className="emp-dir-dialog-header__text">
								<p className="emp-dir-dialog-header__eyebrow">
									<span className="emp-dir-dialog-header__dot" aria-hidden="true" />
									{isViewingAd ? "ERLDC · Active Directory" : "Grid-India · HRD Master"}
								</p>
								<h2 className="emp-dir-dialog-header__title">Employee Directory</h2>
							</div>
							<div className="emp-dir-header-stats" aria-live="polite">
								<span className="emp-dir-header-stat" key={`t-${empDirStats.total}`}>
									<i className="pi pi-users" aria-hidden="true" />
									<strong>{empDirStats.total}</strong>
									<span>Personnel</span>
								</span>
								<span className="emp-dir-header-stat">
									<i className="pi pi-sitemap" aria-hidden="true" />
									<strong>{empDirStats.depts}</strong>
									<span>Departments</span>
								</span>
								{empDirStats.second && (
									<span className={`emp-dir-header-stat${empDirStats.second.live ? " emp-dir-header-stat--live" : ""}`}>
										{empDirStats.second.live ? <span className="emp-dir-header-stat__pulse" aria-hidden="true" /> : <i className={empDirStats.second.icon} aria-hidden="true" />}
										<strong>{empDirStats.second.value}</strong>
										<span>{empDirStats.second.label}</span>
									</span>
								)}
							</div>
						</div>
					}
					visible={showEmpDirectory}
					modal
					className="emp-dir-dialog"
					onHide={() => setShowEmpDirectory(false)}
				>
					{copyToast && (
						<div className="emp-dir-toast" role="status" aria-live="polite">
							<i className="pi pi-check-circle" />
							<span>{copyToast}</span>
						</div>
					)}

					{userDepartment === "Information Technology (IT)" && (
						<div className="emp-dir-view-tabs" role="tablist" aria-label="Directory source">
							<button
								type="button"
								role="tab"
								ref={adTabRef}
								aria-selected={empDirView === "ad"}
								className={`emp-dir-view-tab${empDirView === "ad" ? " emp-dir-view-tab--active" : ""}`}
								onClick={() => {
									setEmpDirView("ad");
									setEmpDeptFilter([]);
								}}
							>
								<i className="pi pi-verified" aria-hidden="true" />
								Active Directory
								<span className="emp-dir-view-tab__count">{empData.length}</span>
							</button>
							<button
								type="button"
								role="tab"
								ref={hrdTabRef}
								aria-selected={empDirView === "hrd"}
								className={`emp-dir-view-tab${empDirView === "hrd" ? " emp-dir-view-tab--active" : ""}`}
								onClick={() => {
									setEmpDirView("hrd");
									setEmpDeptFilter([]);
								}}
							>
								<i className="pi pi-sitemap" aria-hidden="true" />
								HRD Directory
								<span className="emp-dir-view-tab__count">{hrdEmployeeData.length}</span>
							</button>
							{tabIndicatorStyle && (
								<span className="emp-dir-view-tabs__indicator" style={tabIndicatorStyle} />
							)}
						</div>
					)}

					{/* ── Toolbar: Search, Dept Filter, View Switcher & Exports ── */}
					<div className="emp-dir-table-toolbar">
						<span className="emp-dir-search-wrap">
							<i className="pi pi-search" />
							<InputText
								value={isViewingAd ? globalFilterValue : hrdGlobalFilterValue}
								onChange={isViewingAd ? onGlobalFilterChange : onHrdGlobalFilterChange}
								placeholder={isViewingAd ? "Search AD directory…" : "Search by name, designation, region, location…"}
								className="emp-dir-search-input"
							/>
							{(isViewingAd ? globalFilterValue : hrdGlobalFilterValue) && (
								<button
									type="button"
									className="emp-dir-search-clear"
									onClick={() => {
										if (isViewingAd) {
											setGlobalFilterValue("");
											setFilters({ global: { value: null, matchMode: FilterMatchMode.CONTAINS } });
										} else {
											setHrdGlobalFilterValue("");
											setHrdFilters({ global: { value: null, matchMode: FilterMatchMode.CONTAINS } });
										}
									}}
									title="Clear Search"
								>
									<i className="pi pi-times" />
								</button>
							)}
						</span>

						{/* Department Filter (multi-select) */}
						<div className="emp-dir-dept-filter-wrap">
							<i className="pi pi-filter" aria-hidden="true" />
							<MultiSelect
								value={empDeptFilter}
								onChange={(e) => setEmpDeptFilter(e.value)}
								options={isViewingAd ? adDeptOptions : hrdDeptOptions}
								optionLabel="label"
								optionValue="value"
								placeholder="All Departments"
								display="chip"
								filter
								showClear
								maxSelectedLabels={2}
								selectedItemsLabel="{0} departments"
								className="emp-dir-dept-multiselect"
								panelClassName="emp-dir-dept-multiselect-panel"
								aria-label="Filter by department"
							/>
						</div>

						{/* Layout View Mode Switcher */}
						<div className="emp-dir-view-mode-toggle" data-active={empDirDisplayMode}>
							<span className="emp-dir-mode-toggle__indicator" aria-hidden="true" />
							<button
								type="button"
								className={`emp-dir-mode-btn ${empDirDisplayMode === "table" ? "emp-dir-mode-btn--active" : ""}`}
								onClick={() => setEmpDirDisplayMode("table")}
								title="Table View"
							>
								<i className="pi pi-table" />
							</button>
							<button
								type="button"
								className={`emp-dir-mode-btn ${empDirDisplayMode === "cards" ? "emp-dir-mode-btn--active" : ""}`}
								onClick={() => setEmpDirDisplayMode("cards")}
								title="Cards Grid View"
							>
								<i className="pi pi-th-large" />
							</button>
						</div>

						{/* Export Actions */}
						<div className="emp-dir-export-btns">
							<button
								type="button"
								className="emp-dir-export-btn emp-dir-export-btn--excel"
								onClick={isViewingAd ? downloadAsExcel : downloadHrdAsExcel}
								title="Download as Excel (.xlsx)"
								disabled={(isViewingAd ? empTableData.length : hrdFilteredData.length) === 0}
							>
								<i className="pi pi-file-excel" />
								<span>Excel</span>
							</button>
							<button
								type="button"
								className="emp-dir-export-btn emp-dir-export-btn--word"
								onClick={isViewingAd ? downloadAsWord : downloadHrdAsWord}
								title="Download as Word (.docx)"
								disabled={(isViewingAd ? empTableData.length : hrdFilteredData.length) === 0}
							>
								<i className="pi pi-file-word" />
								<span>Word</span>
							</button>
						</div>
					</div>

					{!isViewingAd && (
						<div className="emp-dir-region-pills" aria-label="Filter HRD directory by region">
							{hrdRegionOptions.map((opt) => (
								<button
									key={opt.key}
									type="button"
									className={`emp-dir-region-pill emp-dir-region-pill--${opt.key.toLowerCase()}${hrdRegionFilter === opt.key ? " emp-dir-region-pill--active" : ""}`}
									onClick={() => setHrdRegionFilter(opt.key)}
								>
									{opt.label}
									<span className="emp-dir-region-pill__count">{opt.count}</span>
								</button>
							))}
						</div>
					)}

					{/* ── Cards View Mode Layout ── */}
					{empDirDisplayMode === "cards" ? (
						<div className="emp-dir-cards-container">
							{empDirCardData.length === 0 ? (
								<div className="emp-dir-empty">
									<span className="emp-dir-empty__orb"><i className="pi pi-search" /></span>
									<p>No personnel match your filter criteria.</p>
									{(empDirQuery || empDeptFilter.length > 0 || (!isViewingAd && hrdRegionFilter !== "All")) && (
										<button
											type="button"
											className="emp-dir-empty__reset"
											onClick={() => {
												setEmpDeptFilter([]);
												if (isViewingAd) {
													setGlobalFilterValue("");
													setFilters({ global: { value: null, matchMode: FilterMatchMode.CONTAINS } });
												} else {
													setHrdGlobalFilterValue("");
													setHrdFilters({ global: { value: null, matchMode: FilterMatchMode.CONTAINS } });
													setHrdRegionFilter("All");
												}
											}}
										>
											<i className="pi pi-filter-slash" aria-hidden="true" />
											Clear filters
										</button>
									)}
								</div>
							) : (
								<div className="emp-dir-cards-grid">
									{empDirCardData.map((emp, idx) => {
										const id = emp.Emp_id || emp.EmpNo;
										const mail = emp.Mail || emp.Email;
										const online = emp.ssoStatus === "Logged In";
										return (
											<article
												key={id || idx}
												className={`emp-dir-card${online ? " emp-dir-card--online" : ""}`}
												style={{ "--i": Math.min(idx, 14), "--tone": getAvatarStyle(emp.Name).background }}
											>
												<span className="emp-dir-card__glow" aria-hidden="true" />
												<div className="emp-dir-card__header">
													<span className="emp-dir-card__avatar" style={getAvatarStyle(emp.Name)}>
														{getInitials(emp.Name)}
														{emp.ssoStatus && <span className="emp-dir-card__presence" title={emp.ssoStatus} />}
													</span>
													<div className="emp-dir-card__info">
														<h3 className="emp-dir-card__name" title={emp.Name}>{highlightMatch(emp.Name)}</h3>
														<div className="emp-dir-card__tags">
															{emp.Designation && <span className="emp-dir-designation-badge">{highlightMatch(emp.Designation)}</span>}
															{emp.Level && <span className="emp-dir-level-badge">E-{emp.Level}</span>}
															{!emp.Designation && emp.Department && <span className="emp-dir-card__sub">{highlightMatch(emp.Department)}</span>}
														</div>
													</div>
													{id && (
														<button
															type="button"
															className="emp-dir-card__id"
															onClick={() => handleCopyText(id, "Employee ID")}
															title="Copy Employee ID"
														>
															<code>{highlightMatch(id)}</code>
															<i className="pi pi-copy" aria-hidden="true" />
														</button>
													)}
												</div>

												<div className="emp-dir-card__meta">
													{emp.Department && emp.Designation && (
														<span className="emp-dir-dept-badge">{highlightMatch(emp.Department)}</span>
													)}
													{emp.Region && (
														<span className={`emp-dir-region-badge emp-dir-region-badge--${emp.Region.toLowerCase()}`}>
															{highlightMatch(emp.Region)}
														</span>
													)}
													{emp.Location && (
														<span className="emp-dir-location">
															<i className="pi pi-map-marker" />
															{highlightMatch(emp.Location)}
														</span>
													)}
													{emp.ssoStatus && (
														<span className={`emp-dir-status-badge emp-dir-status-badge--${online ? "online" : "offline"}`}>
															<span className="emp-dir-status-badge__dot" />
															{emp.ssoStatus}
														</span>
													)}
												</div>

												<div className="emp-dir-card__contacts">
													{mail ? (
														<div className="emp-dir-card-contact-row">
															<a href={`mailto:${mail}`} className="emp-dir-mail-link" title={mail}>
																<i className="pi pi-envelope" />
																<span>{highlightMatch(mail)}</span>
															</a>
															<button type="button" className="emp-dir-quick-copy-btn" onClick={() => handleCopyText(mail, "Email")} title="Copy Email">
																<i className="pi pi-copy" />
															</button>
														</div>
													) : (
														<div className="emp-dir-card-contact-row emp-dir-card-contact-row--empty">
															<span className="emp-dir-na"><i className="pi pi-envelope" /> No email on record</span>
														</div>
													)}
													{emp.Mobile ? (
														<div className="emp-dir-card-contact-row">
															<a href={`tel:${emp.Mobile}`} className="emp-dir-phone">
																<i className="pi pi-phone" />
																<span>{highlightMatch(emp.Mobile)}</span>
															</a>
															<button type="button" className="emp-dir-quick-copy-btn" onClick={() => handleCopyText(emp.Mobile, "Mobile number")} title="Copy Mobile">
																<i className="pi pi-copy" />
															</button>
														</div>
													) : (
														<div className="emp-dir-card-contact-row emp-dir-card-contact-row--empty">
															<span className="emp-dir-na"><i className="pi pi-phone" /> No number on record</span>
														</div>
													)}
												</div>

												<div className="emp-dir-card__actions">
													<a className={`emp-dir-card__action${mail ? "" : " is-disabled"}`} href={mail ? `mailto:${mail}` : undefined} aria-disabled={!mail}>
														<i className="pi pi-send" aria-hidden="true" /> Email
													</a>
													<a className={`emp-dir-card__action${emp.Mobile ? "" : " is-disabled"}`} href={emp.Mobile ? `tel:${emp.Mobile}` : undefined} aria-disabled={!emp.Mobile}>
														<i className="pi pi-phone" aria-hidden="true" /> Call
													</a>
												</div>
											</article>
										);
									})}
								</div>
							)}
						</div>
					) : (
						/* ── Table View Mode Layout ── */
						isViewingAd ? (
							<DataTable
								filters={filters}
								globalFilterFields={["Name", "Emp_id", "Department", "Mail", "Mobile", "ssoStatus"]}
								emptyMessage={
									<div className="emp-dir-empty">
										<i className="pi pi-search" />
										<p>No personnel match your search criteria.</p>
									</div>
								}
								rows={12}
								paginator
								rowsPerPageOptions={[12, 25, 50]}
								scrollable
								scrollHeight="flex"
								value={empTableData}
								stripedRows
								showGridlines
								className="emp-dir-table"
								sortMode="multiple"
							>
								<Column
									header="#"
									body={(_, opts) => <span className="emp-dir-row-num">{opts.rowIndex + 1}</span>}
									style={{ width: '3.5rem', textAlign: 'center' }}
								/>
								<Column
									field="Department"
									header="Department"
									style={{ width: '18%' }}
									sortable
									body={(rowData) => (
										<span className="emp-dir-dept-badge">{rowData.Department}</span>
									)}
								/>
								<Column
									field="Name"
									header="Employee Name"
									style={{ width: '22%' }}
									sortable
									body={(rowData) => (
										<span className="emp-dir-name">
											<span className="emp-dir-avatar" style={getAvatarStyle(rowData.Name)}>
												{getInitials(rowData.Name)}
											</span>
											<span className="emp-dir-name-text">{highlightMatch(rowData.Name)}</span>
										</span>
									)}
								/>
								<Column
									field="Emp_id"
									header="Employee ID"
									style={{ width: '13%' }}
									sortable
									body={(rowData) => (
										<button
											type="button"
											className="emp-dir-empid-btn"
											onClick={() => handleCopyText(rowData.Emp_id, "Employee ID")}
											title="Click to copy Employee ID"
										>
											<code>{rowData.Emp_id}</code>
											<i className="pi pi-copy" />
										</button>
									)}
								/>
								<Column
									field="Mail"
									header="E-Mail Address"
									style={{ width: '25%' }}
									sortable
									body={(rowData) => (
										<div className="emp-dir-cell-copy-wrap">
											<a href={`mailto:${rowData.Mail}`} className="emp-dir-mail-link">
												<i className="pi pi-envelope" />
												{highlightMatch(rowData.Mail)}
											</a>
											<button
												type="button"
												className="emp-dir-quick-copy-btn"
												onClick={() => handleCopyText(rowData.Mail, "Email address")}
												title="Copy Email"
											>
												<i className="pi pi-copy" />
											</button>
										</div>
									)}
								/>
								<Column
									field="Mobile"
									header="Contact Number"
									style={{ width: '16%' }}
									body={(rowData) => (
										<div className="emp-dir-cell-copy-wrap">
											<a href={`tel:${rowData.Mobile}`} className="emp-dir-phone">
												<i className="pi pi-phone" />
												{highlightMatch(rowData.Mobile)}
											</a>
											{rowData.Mobile && (
												<button
													type="button"
													className="emp-dir-quick-copy-btn"
													onClick={() => handleCopyText(rowData.Mobile, "Contact number")}
													title="Copy Contact Number"
												>
													<i className="pi pi-copy" />
												</button>
											)}
										</div>
									)}
								/>
								{currentUserId === "00162" && (
									<Column
										field="ssoStatus"
										header="SSO Status"
										style={{ width: '12%', textAlign: 'center' }}
										sortable
										body={(rowData) => {
											const isOnline = rowData.ssoStatus === "Logged In";
											return (
												<span className={`emp-dir-status-badge emp-dir-status-badge--${isOnline ? 'online' : 'offline'}`}>
													<span className="emp-dir-status-badge__dot" />
													{rowData.ssoStatus}
												</span>
											);
										}}
									/>
								)}
							</DataTable>
						) : (
							<DataTable
								filters={hrdFilters}
								globalFilterFields={["EmpNo", "Name", "Level", "Designation", "Department", "Region", "Location", "Mobile", "Email"]}
								emptyMessage={
									<div className="emp-dir-empty">
										<i className="pi pi-search" />
										<p>No personnel match your search criteria.</p>
									</div>
								}
								rows={12}
								paginator
								rowsPerPageOptions={[12, 25, 50, 100]}
								scrollable
								scrollHeight="flex"
								value={hrdFilteredData}
								stripedRows
								showGridlines
								className="emp-dir-table emp-dir-table--hrd"
								sortMode="multiple"
								multiSortMeta={[{ field: "Region", order: 1 }]}
							>
								<Column
									header="#"
									body={(_, opts) => <span className="emp-dir-row-num">{opts.rowIndex + 1}</span>}
									style={{ width: '3.2rem', textAlign: 'center' }}
								/>
								<Column
									field="Region"
									header="Region"
									style={{ width: '9%' }}
									sortable
									body={(rowData) => (
										<span className={`emp-dir-region-badge emp-dir-region-badge--${rowData.Region.toLowerCase()}`}>{rowData.Region}</span>
									)}
								/>
								<Column
									field="Location"
									header="Location"
									style={{ width: '10%' }}
									sortable
									body={(rowData) => (
										<span className="emp-dir-location">
											<i className="pi pi-map-marker" />
											{highlightMatch(rowData.Location)}
										</span>
									)}
								/>
								<Column
									field="Name"
									header="Employee Name"
									style={{ width: '18%' }}
									sortable
									body={(rowData) => (
										<span className="emp-dir-name">
											<span className="emp-dir-avatar" style={getAvatarStyle(rowData.Name)}>
												{getInitials(rowData.Name)}
											</span>
											<span className="emp-dir-name-text">{highlightMatch(rowData.Name)}</span>
										</span>
									)}
								/>
								<Column
									field="Designation"
									header="Designation"
									style={{ width: '12%' }}
									sortable
									body={(rowData) => (
										<span className="emp-dir-designation-badge">{rowData.Designation}</span>
									)}
								/>
								<Column
									field="Level"
									header="Level"
									style={{ width: '6%', textAlign: 'center' }}
									sortable
									body={(rowData) => (
										<span className="emp-dir-level-badge">E-{rowData.Level || "—"}</span>
									)}
								/>
								<Column
									field="Department"
									header="Department"
									style={{ width: '11%' }}
									sortable
									body={(rowData) => (
										<span className="emp-dir-dept-badge">{rowData.Department}</span>
									)}
								/>
								<Column
									field="EmpNo"
									header="Emp No"
									style={{ width: '8%' }}
									sortable
									body={(rowData) => (
										<button
											type="button"
											className="emp-dir-empid-btn"
											onClick={() => handleCopyText(rowData.EmpNo, "Employee ID")}
											title="Click to copy Employee ID"
										>
											<code>{rowData.EmpNo}</code>
											<i className="pi pi-copy" />
										</button>
									)}
								/>
								<Column
									field="Mobile"
									header="Mobile"
									style={{ width: '11%' }}
									sortable
									body={(rowData) => (
										rowData.Mobile ? (
											<div className="emp-dir-cell-copy-wrap">
												<a href={`tel:${rowData.Mobile}`} className="emp-dir-phone">
													<i className="pi pi-phone" />
													{highlightMatch(rowData.Mobile)}
												</a>
												<button
													type="button"
													className="emp-dir-quick-copy-btn"
													onClick={() => handleCopyText(rowData.Mobile, "Mobile number")}
													title="Copy Mobile"
												>
													<i className="pi pi-copy" />
												</button>
											</div>
										) : <span className="emp-dir-na">—</span>
									)}
								/>
								<Column
									field="Email"
									header="E-Mail Address"
									style={{ width: '18%' }}
									sortable
									body={(rowData) => (
										rowData.Email ? (
											<div className="emp-dir-cell-copy-wrap">
												<a href={`mailto:${rowData.Email}`} className="emp-dir-mail-link">
													<i className="pi pi-envelope" />
													{highlightMatch(rowData.Email)}
												</a>
												<button
													type="button"
													className="emp-dir-quick-copy-btn"
													onClick={() => handleCopyText(rowData.Email, "Email address")}
													title="Copy Email"
												>
													<i className="pi pi-copy" />
												</button>
											</div>
										) : <span className="emp-dir-na">—</span>
									)}
								/>
							</DataTable>
						)
					)}
				</Dialog>

				<Dialog
					visible={showAddAppDialog}
					onHide={() => setShowAddAppDialog(false)}
					className="add-app-dialog"
					modal
					header={
						<div className="add-app-dialog-header">
							<span className="add-app-dialog-header__icon">
								<i className="pi pi-plus" />
							</span>
							<div>
								<p className="add-app-dialog-header__eyebrow">IT Administrator Tools</p>
								<h2 className="add-app-dialog-header__title">Add Application Card</h2>
							</div>
						</div>
					}
					style={{ width: "min(500px, 92vw)" }}
				>
					<form onSubmit={handleAddApp} className="add-app-form">
						<div className="form-field">
							<label htmlFor="app-title">Application Title *</label>
							<InputText
								id="app-title"
								value={newAppTitle}
								onChange={(e) => setNewAppTitle(e.target.value)}
								placeholder="e.g. Weather Portal"
								required
							/>
						</div>

						<div className="form-field">
							<label htmlFor="app-desc">Short Description *</label>
							<InputText
								id="app-desc"
								value={newAppDesc}
								onChange={(e) => setNewAppDesc(e.target.value)}
								placeholder="e.g. Real-time weather monitoring system"
								required
							/>
						</div>

						<div className="form-field">
							<label htmlFor="app-url">URL *</label>
							<InputText
								id="app-url"
								value={newAppUrl}
								onChange={(e) => setNewAppUrl(e.target.value)}
								placeholder="e.g. https://weather.erldc.in"
								required
							/>
						</div>

						<div className="form-row">
							<div className="form-field">
								<label htmlFor="app-accent">Accent Color</label>
								<select
									id="app-accent"
									value={newAppAccent}
									onChange={(e) => setNewAppAccent(e.target.value)}
									className="form-select"
								>
									<option value="blue">Blue</option>
									<option value="green">Green</option>
									<option value="red">Red</option>
									<option value="amber">Amber</option>
									<option value="indigo">Indigo</option>
									<option value="violet">Violet</option>
									<option value="teal">Teal</option>
								</select>
							</div>

							<div className="form-field">
								<label htmlFor="app-icon">Icon</label>
								<select
									id="app-icon"
									value={newAppIcon}
									onChange={(e) => setNewAppIcon(e.target.value)}
									className="form-select"
								>
									<option value="pi pi-box">Box</option>
									<option value="pi pi-desktop">Desktop</option>
									<option value="pi pi-globe">Globe</option>
									<option value="pi pi-chart-bar">Chart Bar</option>
									<option value="pi pi-database">Database</option>
									<option value="pi pi-wrench">Wrench</option>
									<option value="pi pi-comments">Comments</option>
									<option value="pi pi-bolt">Bolt</option>
									<option value="pi pi-users">Users</option>
								</select>
							</div>
						</div>

						<div className="form-field">
							<label htmlFor="app-image">Image File Upload</label>
							<input
								type="file"
								id="app-image"
								accept="image/*"
								onChange={handleImageChange}
								className="form-file-input"
							/>
							{newAppImage && (
								<div className="form-image-preview">
									<img src={newAppImage} alt="Preview" />
									<button
										type="button"
										className="remove-preview-btn"
										onClick={() => setNewAppImage("")}
									>
										Remove Image
									</button>
								</div>
							)}
						</div>

						<div className="form-actions">
							<button
								type="button"
								className="form-btn form-btn--cancel"
								onClick={() => setShowAddAppDialog(false)}
							>
								Cancel
							</button>
							<button type="submit" className="form-btn form-btn--submit">
								Add Card
							</button>
						</div>
					</form>
				</Dialog>

				<Dialog
					visible={showEditAppDialog}
					onHide={() => setShowEditAppDialog(false)}
					className="add-app-dialog"
					modal
					header={
						<div className="add-app-dialog-header">
							<span className="add-app-dialog-header__icon">
								<i className="pi pi-pencil" />
							</span>
							<div>
								<p className="add-app-dialog-header__eyebrow">IT Administrator Tools</p>
								<h2 className="add-app-dialog-header__title">Modify Application Card</h2>
							</div>
						</div>
					}
					style={{ width: "min(500px, 92vw)" }}
				>
					<form onSubmit={handleSaveEdit} className="add-app-form">
						<div className="form-field">
							<label htmlFor="edit-app-title">Application Title *</label>
							<InputText
								id="edit-app-title"
								value={editAppTitle}
								onChange={(e) => setEditAppTitle(e.target.value)}
								placeholder="e.g. Weather Portal"
								required
							/>
						</div>

						<div className="form-field">
							<label htmlFor="edit-app-desc">Short Description *</label>
							<InputText
								id="edit-app-desc"
								value={editAppDesc}
								onChange={(e) => setEditAppDesc(e.target.value)}
								placeholder="e.g. Real-time weather monitoring system"
								required
							/>
						</div>

						<div className="form-field">
							<label htmlFor="edit-app-url">URL *</label>
							<InputText
								id="edit-app-url"
								value={editAppUrl}
								onChange={(e) => setEditAppUrl(e.target.value)}
								placeholder="e.g. https://weather.erldc.in"
								required
							/>
						</div>

						<div className="form-row">
							<div className="form-field">
								<label htmlFor="edit-app-accent">Accent Color</label>
								<select
									id="edit-app-accent"
									value={editAppAccent}
									onChange={(e) => setEditAppAccent(e.target.value)}
									className="form-select"
								>
									<option value="blue">Blue</option>
									<option value="green">Green</option>
									<option value="red">Red</option>
									<option value="amber">Amber</option>
									<option value="indigo">Indigo</option>
									<option value="violet">Violet</option>
									<option value="teal">Teal</option>
								</select>
							</div>

							<div className="form-field">
								<label htmlFor="edit-app-icon">Icon</label>
								<select
									id="edit-app-icon"
									value={editAppIcon}
									onChange={(e) => setEditAppIcon(e.target.value)}
									className="form-select"
								>
									<option value="pi pi-box">Box</option>
									<option value="pi pi-desktop">Desktop</option>
									<option value="pi pi-globe">Globe</option>
									<option value="pi pi-chart-bar">Chart Bar</option>
									<option value="pi pi-database">Database</option>
									<option value="pi pi-wrench">Wrench</option>
									<option value="pi pi-comments">Comments</option>
									<option value="pi pi-bolt">Bolt</option>
									<option value="pi pi-users">Users</option>
								</select>
							</div>
						</div>

						<div className="form-field">
							<label htmlFor="edit-app-image">Image File Upload</label>
							<input
								type="file"
								id="edit-app-image"
								accept="image/*"
								onChange={handleEditImageChange}
								className="form-file-input"
							/>
							{editAppImage && (
								<div className="form-image-preview">
									<img src={editAppImage} alt="Preview" />
									<button
										type="button"
										className="remove-preview-btn"
										onClick={() => setEditAppImage("")}
									>
										Remove Image
									</button>
								</div>
							)}
						</div>

						<div className="form-actions">
							<button
								type="button"
								className="form-btn form-btn--cancel"
								onClick={() => setShowEditAppDialog(false)}
							>
								Cancel
							</button>
							<button type="submit" className="form-btn form-btn--submit">
								Save Changes
							</button>
						</div>
					</form>
				</Dialog>

				<Dialog
					visible={showAddQuickLinkDialog}
					onHide={() => setShowAddQuickLinkDialog(false)}
					className="add-app-dialog"
					modal
					header={
						<div className="add-app-dialog-header">
							<span className="add-app-dialog-header__icon">
								<i className="pi pi-link" />
							</span>
							<div>
								<p className="add-app-dialog-header__eyebrow">IT Administrator Tools</p>
								<h2 className="add-app-dialog-header__title">Add Quick Link</h2>
							</div>
						</div>
					}
					style={{ width: "min(460px, 92vw)" }}
				>
					<form onSubmit={handleAddQuickLink} className="add-app-form">
						<div className="form-field">
							<label htmlFor="ql-label">Link Label *</label>
							<InputText
								id="ql-label"
								value={newQuickLinkLabel}
								onChange={(e) => setNewQuickLinkLabel(e.target.value)}
								placeholder="e.g. ERP System"
								required
							/>
						</div>

						<div className="form-field">
							<label htmlFor="ql-url">URL *</label>
							<InputText
								id="ql-url"
								value={newQuickLinkUrl}
								onChange={(e) => setNewQuickLinkUrl(e.target.value)}
								placeholder="e.g. https://erp.erldc.in"
								required
							/>
						</div>

						<div className="form-row">
							<div className="form-field">
								<label htmlFor="ql-tone">Color Tone</label>
								<select
									id="ql-tone"
									value={newQuickLinkTone}
									onChange={(e) => setNewQuickLinkTone(e.target.value)}
									className="form-select"
								>
									<option value="violet">Violet</option>
									<option value="teal">Teal</option>
									<option value="red">Red</option>
									<option value="green">Green</option>
									<option value="blue">Blue</option>
									<option value="amber">Amber</option>
									<option value="indigo">Indigo</option>
								</select>
							</div>

							<div className="form-field">
								<label htmlFor="ql-icon">Icon</label>
								<select
									id="ql-icon"
									value={newQuickLinkIcon}
									onChange={(e) => setNewQuickLinkIcon(e.target.value)}
									className="form-select"
								>
									<option value="pi pi-link">Link</option>
									<option value="pi pi-users">Users</option>
									<option value="pi pi-globe">Globe</option>
									<option value="pi pi-file-pdf">PDF Document</option>
									<option value="pi pi-desktop">Desktop</option>
									<option value="pi pi-lock-open">Lock Open</option>
									<option value="pi pi-ban">Ban</option>
									<option value="pi pi-eye">Eye</option>
									<option value="pi pi-database">Database</option>
									<option value="pi pi-file-edit">File Edit</option>
									<option value="pi pi-file-excel">Excel File</option>
								</select>
							</div>
						</div>

						<div className="form-actions">
							<button
								type="button"
								className="form-btn form-btn--cancel"
								onClick={() => setShowAddQuickLinkDialog(false)}
							>
								Cancel
							</button>
							<button type="submit" className="form-btn form-btn--submit">
								Add Link
							</button>
						</div>
					</form>
				</Dialog>

				<Dialog
					visible={showEditQuickLinkDialog}
					onHide={() => setShowEditQuickLinkDialog(false)}
					className="add-app-dialog"
					modal
					header={
						<div className="add-app-dialog-header">
							<span className="add-app-dialog-header__icon">
								<i className="pi pi-pencil" />
							</span>
							<div>
								<p className="add-app-dialog-header__eyebrow">IT Administrator Tools</p>
								<h2 className="add-app-dialog-header__title">Modify Quick Link</h2>
							</div>
						</div>
					}
					style={{ width: "min(460px, 92vw)" }}
				>
					<form onSubmit={handleSaveEditQuickLink} className="add-app-form">
						<div className="form-field">
							<label htmlFor="edit-ql-label">Link Label *</label>
							<InputText
								id="edit-ql-label"
								value={editQuickLinkLabel}
								onChange={(e) => setEditQuickLinkLabel(e.target.value)}
								placeholder="e.g. ERP System"
								required
							/>
						</div>

						<div className="form-field">
							<label htmlFor="edit-ql-url">URL *</label>
							<InputText
								id="edit-ql-url"
								value={editQuickLinkUrl}
								onChange={(e) => setEditQuickLinkUrl(e.target.value)}
								placeholder="e.g. https://erp.erldc.in"
								required
							/>
						</div>

						<div className="form-row">
							<div className="form-field">
								<label htmlFor="edit-ql-tone">Color Tone</label>
								<select
									id="edit-ql-tone"
									value={editQuickLinkTone}
									onChange={(e) => setEditQuickLinkTone(e.target.value)}
									className="form-select"
								>
									<option value="violet">Violet</option>
									<option value="teal">Teal</option>
									<option value="red">Red</option>
									<option value="green">Green</option>
									<option value="blue">Blue</option>
									<option value="amber">Amber</option>
									<option value="indigo">Indigo</option>
								</select>
							</div>

							<div className="form-field">
								<label htmlFor="edit-ql-icon">Icon</label>
								<select
									id="edit-ql-icon"
									value={editQuickLinkIcon}
									onChange={(e) => setEditQuickLinkIcon(e.target.value)}
									className="form-select"
								>
									<option value="pi pi-link">Link</option>
									<option value="pi pi-users">Users</option>
									<option value="pi pi-globe">Globe</option>
									<option value="pi pi-file-pdf">PDF Document</option>
									<option value="pi pi-desktop">Desktop</option>
									<option value="pi pi-lock-open">Lock Open</option>
									<option value="pi pi-ban">Ban</option>
									<option value="pi pi-eye">Eye</option>
									<option value="pi pi-database">Database</option>
									<option value="pi pi-file-edit">File Edit</option>
									<option value="pi pi-file-excel">Excel File</option>
								</select>
							</div>
						</div>

						<div className="form-actions">
							<button
								type="button"
								className="form-btn form-btn--cancel"
								onClick={() => setShowEditQuickLinkDialog(false)}
							>
								Cancel
							</button>
							<button type="submit" className="form-btn form-btn--submit">
								Save Changes
							</button>
						</div>
					</form>
				</Dialog>
			</section>

			<footer className="dx-footer">
				<span>© Grid Controller of India Limited · Eastern Regional Load Dispatch Centre</span>
				{siteVisits !== null && (
					<span className="dx-footer__visits" aria-label="Site visit counter">
						<i className="pi pi-eye" aria-hidden="true" />
						<strong>{(displayedVisits ?? siteVisits).toLocaleString("en-IN")}</strong>
						site visits
					</span>
				)}
			</footer>
		</main>
	);
}
