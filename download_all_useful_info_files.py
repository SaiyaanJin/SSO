import requests, re, os, json
from urllib.parse import urljoin, parse_qs, urlparse

base_url = "https://hr.posoco.in"
main_page_url = "https://hr.posoco.in/hrMainNormalUser.aspx"

fresh_cookie = "_ga_LY6834REJW=GS2.1.s1756444364$o13$g0$t1756444364$j60$l0$h0; _ga_MJ4SKWRK2R=GS2.1.s1756444366$o7$g0$t1756444366$j60$l0$h0; _ga=GA1.1.362629231.1715661891; _ga_L51E1BD9JB=GS2.2.s1756444366$o7$g0$t1756444366$j60$l0$h0; ASP.NET_SessionId=0qm14ftmrfn23idjmyrkwsvo; colThemeFusion=css/cupertino; .ASPXAUTH=EDB0C5FD7F72252320CF28E267821804ABFDC66A17F133ABBAC9BAAD6153EE1F55FA9C64EF31A3FEF1CDFFDDB4E9F75F88D5761FD6A00A7C5148CF570C256327E2A1476B452651C26A95459331F0C836720F8897E840825CAC51795EA52D07A15D68048E7041CD5E830F9D868437EAE5BB8B281CB039CA97B064BFBCCA179F88"

headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Cookie": fresh_cookie
}

session = requests.Session()
session.verify = False
import requests.packages.urllib3
requests.packages.urllib3.disable_warnings()

out_dir = r"e:\Applications\SSO\sso_fe\posoco_useful_info"
if not os.path.exists(out_dir):
    os.makedirs(out_dir)

visited_urls = set()
files_to_download = {} # url -> filename / title

def discover_links_from_html(html, current_url):
    # Find all hrefs
    for match in re.finditer(r"href=[\"']([^\"'#]+)[\"']", html, re.IGNORECASE):
        href = match.group(1).strip()
        if not href or href.startswith("javascript:"):
            continue
        
        full = urljoin(current_url, href)
        if not full.startswith("https://hr.posoco.in") and not full.startswith("http://hr.posoco.in"):
            continue

        lower_href = href.lower()
        # If it's a Viewfile or static doc or pdf/doc/xls
        if "viewfile.aspx" in lower_href or any(lower_href.endswith(ext) for ext in [".pdf", ".doc", ".docx", ".xls", ".xlsx", ".zip"]):
            # Determine clean filename
            if "fn=" in lower_href:
                fn = lower_href.split("fn=")[1].split("&")[0]
            else:
                fn = os.path.basename(urlparse(full).path)
            
            if fn:
                files_to_download[full] = fn
        elif lower_href.startswith("hrinfo") or lower_href.startswith("/pages/hrinfo") or "useful" in lower_href:
            if full not in visited_urls:
                visited_urls.add(full)
                crawl_page(full)

def crawl_page(url):
    print(f"Crawling HR page: {url}...")
    try:
        r = session.get(url, headers=headers, timeout=12)
        if r.status_code == 200:
            # Check if response is actually a file/PDF
            ct = r.headers.get("Content-Type", "")
            cd = r.headers.get("Content-Disposition", "")
            if "pdf" in ct or "application" in ct or "filename=" in cd:
                fn = os.path.basename(urlparse(url).path) or "document.pdf"
                if "filename=" in cd:
                    fn = re.findall(r"filename=[\"']?([^\"';]+)", cd)[0]
                files_to_download[url] = fn
            else:
                discover_links_from_html(r.text, url)
        else:
            print(f"  Status {r.status_code}")
    except Exception as e:
        print(f"  Error: {e}")

# Start crawling from main page
visited_urls.add(main_page_url)
print("Starting Useful Information crawl...")
r_main = session.get(main_page_url, headers=headers, timeout=15)
if r_main.status_code == 200:
    discover_links_from_html(r_main.text, main_page_url)

print(f"\nDiscovered {len(files_to_download)} unique files/documents to download.")

# Download all discovered files
metadata_list = []

for file_url, fname in files_to_download.items():
    # Clean filename
    clean_fname = os.path.basename(fname).replace("%20", "_").replace(" ", "_")
    if not clean_fname.endswith((".pdf", ".doc", ".docx", ".xls", ".xlsx", ".html")):
        clean_fname += ".pdf"

    save_path = os.path.join(out_dir, clean_fname)
    print(f"Downloading: {clean_fname} from {file_url}...")
    try:
        resp = session.get(file_url, headers=headers, timeout=20)
        if resp.status_code == 200 and len(resp.content) > 100:
            with open(save_path, "wb") as f:
                f.write(resp.content)
            size_bytes = len(resp.content)
            
            # Category & Title
            raw_title = clean_fname.rsplit(".", 1)[0].replace("TO-", "").replace("-", " ").replace("_", " ").title()
            title_lower = raw_title.lower()

            if any(k in title_lower for k in ["policy", "manual", "rules", "service"]):
                cat = "HR Policies & Manuals"
            elif any(k in title_lower for k in ["lease", "rate", "da", "conveyance", "advance", "furniture", "pay"]):
                cat = "Allowances & Rates"
            elif any(k in title_lower for k in ["form", "format", "application", "claim"]):
                cat = "Forms & Formats"
            elif any(k in title_lower for k in ["chart", "org", "structure", "manpower", "report"]):
                cat = "Organization & Structure"
            else:
                cat = "General Info & Welfare"

            if size_bytes > 1024 * 1024:
                size_str = f"{size_bytes / (1024 * 1024):.1f} MB"
            else:
                size_str = f"{max(1, int(size_bytes / 1024))} KB"

            metadata_list.append({
                "filename": clean_fname,
                "title": raw_title,
                "category": cat,
                "ext": clean_fname.rsplit(".", 1)[-1].lower(),
                "size": size_str,
                "sizeBytes": size_bytes
            })
            print(f"  OK ({size_str})")
        else:
            print(f"  Failed status {resp.status_code}")
    except Exception as e:
        print(f"  Error: {e}")

# Save useful info index JSON
with open(r"e:\Applications\SSO\sso_be\workspace_data\useful_info_index.json", "w", encoding="utf-8") as f:
    json.dump(metadata_list, f, indent=2)

print(f"\nCompleted! Downloaded and indexed {len(metadata_list)} Useful Information files.")
