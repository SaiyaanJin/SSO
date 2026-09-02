import re, json

with open("e:/Applications/SSO/hr_portal_main.html", "r", encoding="utf-8", errors="ignore") as f:
    html = f.read()

print("HTML Total Length:", len(html))

# Search for Useful Information
useful_matches = re.findall(r".{0,100}Useful Information.{0,200}", html, re.IGNORECASE)
print("\n--- Useful Information mentions ---")
for m in useful_matches[:10]:
    print("  *", m.strip())

# Search for all links/hrefs/PDFs/documents
hrefs = re.findall(r"href=[\"']([^\"']+)[\"']", html, re.IGNORECASE)
doc_hrefs = [h for h in hrefs if any(ext in h.lower() for ext in [".pdf", ".doc", ".docx", ".xls", ".xlsx", "download", "ashx", "aspx"])]
print(f"\n--- Document links found ({len(doc_hrefs)}) ---")
for h in doc_hrefs:
    print("  *", h)

# Search for Executive designations / levels / pay scales / tables
table_snippets = re.findall(r"<table.*?>.*?</table>", html, re.DOTALL | re.IGNORECASE)
print(f"\nTotal <table> elements found: {len(table_snippets)}")

# Check for level text (E1, E2, E3...)
level_text = re.findall(r".{0,50}\b(E[0-9]|E7A|E8A|E9A)\b.{0,100}", html)
print(f"\n--- Executive Grade (E1-E9) mentions ({len(level_text)}) ---")
for lt in level_text[:15]:
    print("  *", lt.strip())
