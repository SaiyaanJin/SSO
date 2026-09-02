import os, re, json
from pypdf import PdfReader

CIRCULARS_DIR = r"e:\Applications\SSO\sso_fe\posoco_circulars"

with open(r"e:\Applications\SSO\sso_be\workspace_data\circulars_index.json", "r", encoding="utf-8") as f:
    circulars = json.load(f)

# Keywords to track money/reimbursements/allowances
KEYWORDS = [
    "E1", "E2", "E3", "E4", "E5", "E6", "E7", "E8", "E9",
    "reimbursement", "allowance", "ceiling", "entitlement", "perks", "crockery",
    "laptop", "mobile", "conveyance", "travelling", "lease", "hba", "briefcase",
    "medical", "uniform", "prp", "honorarium", "cafeteria"
]

extracted_data = []

for item in circulars:
    fname = item["filename"]
    fpath = os.path.join(CIRCULARS_DIR, fname)
    text = ""
    
    if item["ext"] == "pdf":
        try:
            reader = PdfReader(fpath)
            for page in reader.pages:
                t = page.extract_text()
                if t:
                    text += t + "\n"
        except Exception as e:
            # print(f"Error reading {fname}: {e}")
            pass
    elif item["ext"] == "html":
        try:
            with open(fpath, "r", encoding="utf-8", errors="ignore") as hf:
                raw = hf.read()
                text = re.sub(r"<[^>]+>", " ", raw)
        except Exception:
            pass

    # Check for E1-E9 references or key financial terms
    found_levels = set(re.findall(r"\b(E[1-9]|E7A|E8A|E9A)\b", text))
    
    # Store relevant snippet if financial / level rules found
    if found_levels or any(kw in text.lower() for kw in ["perks", "reimbursement", "entitlement", "ceiling"]):
        extracted_data.append({
            "filename": fname,
            "date": item["date"],
            "title": item["title"],
            "levels": sorted(list(found_levels)),
            "text_snippet": text[:1500]
        })

print(f"Extracted key provisions from {len(extracted_data)} circulars.")

# Let's save a summary of latest circulars with level references
with open(r"e:\Applications\SSO\sso_be\workspace_data\extracted_provisions_summary.json", "w", encoding="utf-8") as f:
    json.dump(extracted_data, f, indent=2)

print("Saved extracted_provisions_summary.json")
