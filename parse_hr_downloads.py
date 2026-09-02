import os, re, json
from pypdf import PdfReader

dir_path = r"e:\Applications\SSO\hr_portal_downloads"
files = os.listdir(dir_path)

print("Downloaded files:", files)

parsed_data = {}

for fname in files:
    fpath = os.path.join(dir_path, fname)
    if fname.endswith(".aspx"):
        with open(fpath, "r", encoding="utf-8", errors="ignore") as f:
            html = f.read()
        
        # Clean HTML tags to readable text
        # Extract tables
        tables = re.findall(r"<table.*?>.*?</table>", html, re.DOTALL | re.IGNORECASE)
        table_data = []
        for t in tables:
            rows = re.findall(r"<tr.*?>.*?</tr>", t, re.DOTALL | re.IGNORECASE)
            row_list = []
            for r in rows:
                cells = re.findall(r"<t[dh].*?>(.*?)</t[dh]>", r, re.DOTALL | re.IGNORECASE)
                clean_cells = [re.sub(r"<[^>]+>", " ", c).strip() for c in cells]
                clean_cells = [re.sub(r"\s+", " ", c) for c in clean_cells if c]
                if clean_cells:
                    row_list.append(clean_cells)
            if row_list:
                table_data.append(row_list)
        
        parsed_data[fname] = table_data
    elif fname.endswith(".pdf"):
        text = ""
        try:
            reader = PdfReader(fpath)
            for page in reader.pages[:10]:
                t = page.extract_text()
                if t: text += t + "\n"
        except Exception as e:
            text = str(e)
        parsed_data[fname] = text[:2000]

with open(r"e:\Applications\SSO\sso_be\workspace_data\official_hr_portal_parsed.json", "w", encoding="utf-8") as f:
    json.dump(parsed_data, f, indent=2)

print("\nParsed all official HR portal pages. Saved official_hr_portal_parsed.json")
