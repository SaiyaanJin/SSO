import os, re, json
from pypdf import PdfReader

CIRCULARS_DIR = r"e:\Applications\SSO\sso_fe\posoco_circulars"

# Key financial circular categories to analyze for E1 to E9 levels
TARGET_PATTERNS = {
    "Crockery & Utensils": [r"crockery", r"utensil"],
    "Laptop & PC Scheme": [r"laptop", r"computer"],
    "Mobile & Telephone": [r"mobile", r"phone", r"call charges", r"sim"],
    "Briefcase & Bag": [r"briefcase", r"bag"],
    "Travelling Allowance (TA)": [r"travelling allowance", r"ta rules", r"journey entitlement", r"accommodation charges"],
    "Leased Accommodation & HRA": [r"leased accommodation", r"company leased", r"hra"],
    "Uniform & Liveries": [r"uniform", r"liveries"],
    "Perks & Cafeteria": [r"perks", r"cafeteria", r"35%"],
    "House Building Advance (HBA)": [r"hba", r"house building"],
    "Medical & Health Checkup": [r"medical", r"health checkup", r"prmb"]
}

files = sorted(os.listdir(CIRCULARS_DIR), reverse=True) # latest first

provisions_by_category = {}

for cat, patterns in TARGET_PATTERNS.items():
    matching_circulars = []
    for fname in files:
        fname_lower = fname.lower()
        if any(re.search(p, fname_lower) for p in patterns):
            fpath = os.path.join(CIRCULARS_DIR, fname)
            date_str = fname[:10]
            title = fname[13:].rsplit(".", 1)[0]
            
            # Read first 2 pages text
            text = ""
            if fname.endswith(".pdf"):
                try:
                    reader = PdfReader(fpath)
                    for page in reader.pages[:2]:
                        t = page.extract_text()
                        if t: text += t + "\n"
                except Exception:
                    pass
            elif fname.endswith(".html"):
                try:
                    with open(fpath, "r", encoding="utf-8", errors="ignore") as hf:
                        text = re.sub(r"<[^>]+>", " ", hf.read())
                except Exception:
                    pass
            
            # Extract E1-E9 mentions and key numbers / rupees
            levels = sorted(list(set(re.findall(r"\b(E[1-9]|E7A|E8A|E9A)\b", text))))
            amounts = re.findall(r"(?:Rs\.?|INR|₹)\s*[\d,]+(?:\.\d+)?|\b\d{1,3}(?:,\d{3})+\b", text)
            
            matching_circulars.append({
                "filename": fname,
                "date": date_str,
                "title": title,
                "levels": levels,
                "snippet": text[:800].strip(),
                "amounts_found": amounts[:5]
            })
    provisions_by_category[cat] = matching_circulars[:5] # keep top 5 latest circulars per cat

with open(r"e:\Applications\SSO\sso_be\workspace_data\latest_provisions_db.json", "w", encoding="utf-8") as f:
    json.dump(provisions_by_category, f, indent=2)

print("Targeted extraction complete. Saved latest_provisions_db.json")
