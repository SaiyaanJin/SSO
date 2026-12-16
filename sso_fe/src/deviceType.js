// Works out what kind of device a computer account belongs to.
//
// Hardware details reported by the PC itself (Refresh Status, user PCs only)
// win; otherwise the operating system, OU and naming convention in Active
// Directory are used. AD alone cannot tell a laptop from a desktop, so such
// PCs are shown as "User PC" until they have answered a status check.

export const DEVICE_TYPES = {
	userpc:  { label: "User PC",           icon: "pi-desktop" },
	laptop:  { label: "Laptop",            icon: "pi-tablet" },
	server:  { label: "Server",            icon: "pi-server" },
	dc:      { label: "Domain Controller", icon: "pi-shield" },
	storage: { label: "Storage / NAS",     icon: "pi-database" },
	network: { label: "Network Appliance", icon: "pi-sitemap" },
	printer: { label: "Printer",           icon: "pi-print" },
	unknown: { label: "Unknown",           icon: "pi-question-circle" },
};

// SMBIOS chassis types
const LAPTOP_CHASSIS = [8, 9, 10, 14, 30, 31, 32];
const ALL_IN_ONE_CHASSIS = 13;

// Returns { key, label, icon, detail, source }
export const getDeviceType = (c) => {
	const name = (c.Name || "").replace(/\$$/, "");
	const os = c.OS || "";
	const hw = c.Hardware || null;
	const make = (key, detail, source) => ({ key, ...DEVICE_TYPES[key], detail: detail || "", source });

	if (/OU=Domain Controllers/i.test(c.DN || "")) return make("dc", "", "Domain Controllers OU in Active Directory");
	if (/storage server/i.test(os))                return make("storage", "", "Operating system in Active Directory");
	if (/server/i.test(os)) {
		return /NAS\d*$/i.test(name)
			? make("storage", "", "Server with a NAS computer name")
			: make("server", "", "Operating system in Active Directory");
	}
	if (/cisco|pulse|fortinet|palo alto/i.test(os)) return make("network", "", "Operating system in Active Directory");
	if (/print/i.test(os))                          return make("printer", "", "Operating system in Active Directory");

	if (hw && (hw.Model || hw.Chassis?.length)) {
		const chassis = hw.Chassis || [];
		const isLaptop = chassis.some(t => LAPTOP_CHASSIS.includes(t));
		const detail = hw.Model || (chassis.includes(ALL_IN_ONE_CHASSIS) ? "All-in-One" : "");
		return make(isLaptop ? "laptop" : "userpc", detail, "Hardware details reported by the PC");
	}
	if (/windows/i.test(os)) {
		const aio = name.match(/(DL|HP)AIO/i);
		return aio
			? make("userpc", `${aio[1].toUpperCase() === "DL" ? "Dell" : "HP"} All-in-One`, "Computer name")
			: make("userpc", "", "Operating system in Active Directory — could be a desktop or a laptop");
	}
	return make("unknown", "", "No recognisable operating system in Active Directory");
};
