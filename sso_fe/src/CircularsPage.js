import React, { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import { InputText } from "primereact/inputtext";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { TabView, TabPanel } from "primereact/tabview";
import GILogo from "./staticFiles/GILogo.png";
import "./CircularsPage.css";

const SSO_API = "https://sso.erldc.in:5000";

export default function CircularsPage() {
	const navigate = useNavigate();
	const [circulars, setCirculars] = useState([]);
	const [loading, setLoading] = useState(true);
	const [searchQuery, setSearchQuery] = useState("");
	const [selectedCategory, setSelectedCategory] = useState("All");

	// Useful Information State
	const [usefulInfoList, setUsefulInfoList] = useState([]);
	const [usefulLoading, setUsefulLoading] = useState(true);
	const [usefulSearch, setUsefulSearch] = useState("");
	const [selectedUsefulCat, setSelectedUsefulCat] = useState("All");

	// PDF Modal Window state
	const [viewingCircular, setViewingCircular] = useState(null);
	const [showPdfDialog, setShowPdfDialog] = useState(false);

	useEffect(() => {
		const token = localStorage.getItem("token");
		if (!token) {
			navigate("/");
			return;
		}

		// Fetch circulars list
		axios
			.get(`${SSO_API}/api/circulars`)
			.then((res) => {
				setCirculars(res.data || []);
				setLoading(false);
			})
			.catch((err) => {
				console.error("Failed to fetch circulars:", err);
				setLoading(false);
			});

		// Fetch Useful Information files
		axios
			.get(`${SSO_API}/api/useful-info`)
			.then((res) => {
				setUsefulInfoList(res.data || []);
				setUsefulLoading(false);
			})
			.catch((err) => {
				console.error("Failed to fetch useful info list:", err);
				setUsefulLoading(false);
			});
	}, [navigate]);

	// Filtered & Sorted Circulars (Date Descending)
	const filteredCirculars = useMemo(() => {
		let list = [...circulars];

		if (selectedCategory !== "All") {
			list = list.filter((c) => c.category === selectedCategory);
		}

		if (searchQuery.trim()) {
			const q = searchQuery.toLowerCase();
			list = list.filter(
				(c) =>
					c.title.toLowerCase().includes(q) ||
					c.date.includes(q) ||
					c.filename.toLowerCase().includes(q)
			);
		}

		// Ensure descending order by date
		return list.sort((a, b) => b.date.localeCompare(a.date));
	}, [circulars, selectedCategory, searchQuery]);

	// Categories list
	const categories = useMemo(() => {
		const cats = Array.from(new Set(circulars.map((c) => c.category)));
		return ["All", ...cats.sort()];
	}, [circulars]);

	const handleOpenCircular = (circular) => {
		setViewingCircular({
			title: circular.title,
			filename: circular.filename,
			fileUrl: `${SSO_API}/api/circulars/file/${encodeURIComponent(circular.filename)}`,
			downloadUrl: `${SSO_API}/api/circulars/download/${encodeURIComponent(circular.filename)}`
		});
		setShowPdfDialog(true);
	};

	const handleDownloadCircular = (filename, e) => {
		if (e) e.stopPropagation();
		window.open(`${SSO_API}/api/circulars/download/${encodeURIComponent(filename)}`, "_blank");
	};

	// Filtered Useful Info List
	const filteredUsefulInfo = useMemo(() => {
		let list = [...usefulInfoList];

		if (selectedUsefulCat !== "All") {
			list = list.filter((item) => item.category === selectedUsefulCat);
		}

		if (usefulSearch.trim()) {
			const q = usefulSearch.toLowerCase();
			list = list.filter(
				(item) =>
					item.title.toLowerCase().includes(q) ||
					item.filename.toLowerCase().includes(q)
			);
		}

		return list;
	}, [usefulInfoList, selectedUsefulCat, usefulSearch]);

	const usefulCategories = useMemo(() => {
		const cats = Array.from(new Set(usefulInfoList.map((item) => item.category)));
		return ["All", ...cats.sort()];
	}, [usefulInfoList]);

	const handleOpenUsefulDoc = (doc) => {
		setViewingCircular({
			title: doc.title,
			filename: doc.filename,
			fileUrl: `${SSO_API}/api/useful-info/file/${encodeURIComponent(doc.filename)}`,
			downloadUrl: `${SSO_API}/api/useful-info/download/${encodeURIComponent(doc.filename)}`
		});
		setShowPdfDialog(true);
	};

	const handleDownloadUsefulDoc = (filename, e) => {
		if (e) e.stopPropagation();
		window.open(`${SSO_API}/api/useful-info/download/${encodeURIComponent(filename)}`, "_blank");
	};

	return (
		<div className="circulars-container">
			{/* Top Header Navbar */}
			<header className="circulars-header sso-banner">
				<div className="circulars-brand">
					<img src={GILogo} alt="Grid-India Logo" className="brand-logo" />
					<div>
						<h1 className="brand-title">GRID-INDIA Circulars & HR Repository</h1>
						<p className="brand-subtitle">
							Official HR Circulars, Policies, Reimbursement Documents & Useful Information Manuals
						</p>
					</div>
				</div>
				<div className="header-actions">
					<Button
						label="Back to Dashboard"
						icon="pi pi-arrow-left"
						className="p-button-outlined p-button-secondary"
						onClick={() => navigate("/dashboard")}
					/>
				</div>
			</header>

			{/* Main Content Tabs */}
			<main className="circulars-main">
				<TabView>
					{/* TAB 1: ALL CIRCULARS (Date Descending) */}
					<TabPanel header="📜 All Circulars Directory" leftIcon="pi pi-file-pdf mr-2">
						{/* Search & Category Filter Bar */}
						<div className="filter-card">
							<div className="search-box p-input-icon-left">
								<i className="pi pi-search" />
								<InputText
									value={searchQuery}
									onChange={(e) => setSearchQuery(e.target.value)}
									placeholder="Search circulars by title, year, or keyword..."
									className="search-input"
								/>
							</div>

							<div className="category-pills">
								{categories.map((cat) => (
									<button
										key={cat}
										type="button"
										className={`cat-pill ${selectedCategory === cat ? "active" : ""}`}
										onClick={() => setSelectedCategory(cat)}
									>
										{cat}
									</button>
								))}
							</div>
						</div>

						{/* Circulars Count Header */}
						<div className="list-meta">
							<span>
								Showing <strong>{filteredCirculars.length}</strong> circulars (Sorted by latest date first)
							</span>
						</div>

						{/* Circulars Grid List */}
						{loading ? (
							<div className="loading-state">
								<i className="pi pi-spin pi-spinner" style={{ fontSize: "2rem" }} />
								<p>Loading circulars repository...</p>
							</div>
						) : filteredCirculars.length === 0 ? (
							<div className="empty-state">
								<i className="pi pi-file" style={{ fontSize: "3rem", color: "#94a3b8" }} />
								<p>No circulars found matching your search.</p>
							</div>
						) : (
							<div className="circulars-grid">
								{filteredCirculars.map((c) => (
									<div
										key={c.filename}
										className="circular-card"
										onClick={() => handleOpenCircular(c)}
									>
										<div className="card-top">
											<span className="date-badge">
												<i className="pi pi-calendar" /> {c.date}
											</span>
											<span className="cat-tag">{c.category}</span>
										</div>

										<h3 className="circular-title">{c.title}</h3>

										<div className="card-bottom">
											<span className="file-info">
												<i className={c.ext === "pdf" ? "pi pi-file-pdf pdf-icon" : "pi pi-code html-icon"} />{" "}
												{c.ext.toUpperCase()} ({c.size})
											</span>

											<div className="card-actions">
												<Button
													icon="pi pi-eye"
													label="View Window"
													className="p-button-sm p-button-outlined p-button-info"
													onClick={() => handleOpenCircular(c)}
												/>
												<Button
													icon="pi pi-download"
													title="Download PDF"
													className="p-button-sm p-button-secondary p-button-text"
													onClick={(e) => handleDownloadCircular(c.filename, e)}
												/>
											</div>
										</div>
									</div>
								))}
							</div>
						)}
					</TabPanel>

					{/* TAB 2: USEFUL INFORMATION & HR MANUALS */}
					<TabPanel header="📌 Useful Information & Manuals" leftIcon="pi pi-folder-open mr-2">
						{/* Search & Category Filter Bar */}
						<div className="filter-card">
							<div className="search-box p-input-icon-left">
								<i className="pi pi-search" />
								<InputText
									value={usefulSearch}
									onChange={(e) => setUsefulSearch(e.target.value)}
									placeholder="Search Useful Information, policies, forms, and manuals..."
									className="search-input"
								/>
							</div>

							<div className="category-pills">
								{usefulCategories.map((cat) => (
									<button
										key={cat}
										type="button"
										className={`cat-pill ${selectedUsefulCat === cat ? "active" : ""}`}
										onClick={() => setSelectedUsefulCat(cat)}
									>
										{cat}
									</button>
								))}
							</div>
						</div>

						{/* Useful Info Count Header */}
						<div className="list-meta">
							<span>
								Showing <strong>{filteredUsefulInfo.length}</strong> official HR documents & manuals
							</span>
						</div>

						{/* Useful Info Grid */}
						{usefulLoading ? (
							<div className="loading-state">
								<i className="pi pi-spin pi-spinner" style={{ fontSize: "2rem" }} />
								<p>Loading Useful Information repository...</p>
							</div>
						) : filteredUsefulInfo.length === 0 ? (
							<div className="empty-state">
								<i className="pi pi-folder-open" style={{ fontSize: "3rem", color: "#94a3b8" }} />
								<p>No documents found matching your search.</p>
							</div>
						) : (
							<div className="circulars-grid">
								{filteredUsefulInfo.map((doc) => (
									<div
										key={doc.filename}
										className="circular-card"
										onClick={() => handleOpenUsefulDoc(doc)}
									>
										<div className="card-top">
											<span className="cat-tag">{doc.category}</span>
										</div>

										<h3 className="circular-title">{doc.title}</h3>

										<div className="card-bottom">
											<span className="file-info">
												<i className={doc.ext === "pdf" ? "pi pi-file-pdf pdf-icon" : "pi pi-file html-icon"} />{" "}
												{doc.ext.toUpperCase()} ({doc.size})
											</span>

											<div className="card-actions">
												<Button
													icon="pi pi-eye"
													label="View Window"
													className="p-button-sm p-button-outlined p-button-info"
													onClick={() => handleOpenUsefulDoc(doc)}
												/>
												<Button
													icon="pi pi-download"
													title="Download Document"
													className="p-button-sm p-button-secondary p-button-text"
													onClick={(e) => handleDownloadUsefulDoc(doc.filename, e)}
												/>
											</div>
										</div>
									</div>
								))}
							</div>
						)}
					</TabPanel>
				</TabView>
			</main>

			{/* Inline PDF / Document Viewer Window Dialog (Modal) */}
			<Dialog
				header={
					<div className="pdf-dialog-header">
						<span>
							<i className="pi pi-file-pdf mr-2" /> {viewingCircular?.title}
						</span>
						{viewingCircular && (
							<Button
								label="Download Document"
								icon="pi pi-download"
								className="p-button-sm p-button-success"
								onClick={() => window.open(viewingCircular.downloadUrl || `${SSO_API}/api/circulars/download/${encodeURIComponent(viewingCircular.filename)}`, "_blank")}
							/>
						)}
					</div>
				}
				visible={showPdfDialog}
				style={{ width: "85vw", height: "90vh" }}
				modal
				onHide={() => {
					setShowPdfDialog(false);
					setViewingCircular(null);
				}}
				className="pdf-viewer-dialog"
			>
				{viewingCircular && (
					<iframe
						src={`${viewingCircular.fileUrl || `${SSO_API}/api/circulars/file/${encodeURIComponent(viewingCircular.filename)}`}#toolbar=1`}
						title={viewingCircular.title}
						className="pdf-iframe"
					/>
				)}
			</Dialog>
		</div>
	);
}
