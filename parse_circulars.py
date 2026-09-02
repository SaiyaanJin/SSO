import os, sys, re, json
from pypdf import PdfReader

CIRCULARS_DIR = r"e:\Applications\SSO\sso_fe\posoco_circulars"

files = os.listdir(CIRCULARS_DIR)
print(f"Total circular files found: {len(files)}")

# Parse filenames into structured metadata
circulars_meta = []
for fname in files:
    m = re.match(r"^(\d{4}-\d{2}-\d{2})\s*-\s*(.+?)\.(pdf|html)$", fname, re.IGNORECASE)
    if m:
        date_str, title, ext = m.groups()
        circulars_meta.append({
            "filename": fname,
            "date": date_str,
            "title": title,
            "ext": ext.lower(),
            "size": os.path.getsize(os.path.join(CIRCULARS_DIR, fname))
        })
    else:
        print("Unmatched filename:", fname)

# Sort descending by date
circulars_meta.sort(key=lambda x: x["date"], reverse=True)
print(f"Parsed {len(circulars_meta)} circulars. Newest: {circulars_meta[0]['date']}, Oldest: {circulars_meta[-1]['date']}")

# Save circulars index JSON
with open(r"e:\Applications\SSO\sso_be\workspace_data\circulars_index.json", "w", encoding="utf-8") as f:
    json.dump(circulars_meta, f, indent=2)

print("Saved circulars_index.json")
