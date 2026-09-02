import requests, re, os

base_url = "https://hr.posoco.in"

headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Cookie": "_ga_LY6834REJW=GS2.1.s1756444364$o13$g0$t1756444364$j60$l0$h0; _ga_MJ4SKWRK2R=GS2.1.s1756444366$o7$g0$t1756444366$j60$l0$h0; _ga=GA1.1.362629231.1715661891; _ga_L51E1BD9JB=GS2.2.s1756444366$o7$g0$t1756444366$j60$l0$h0; ASP.NET_SessionId=0qm14ftmrfn23idjmyrkwsvo; colThemeFusion=css/cupertino; .ASPXAUTH=4BE008F6FB3DDEDC5F72CF36EF000DF709AE6A0BA12AAC2153B2076E8FE3764F570C8FBF5609E6C31998D0CDEAA9DEA9EAB263163AB0E2C98CE2CE3EC6C260F068CC177FACAE6061B263286CE2AFF96E12C91B4E3F4D17996E17D70E03990175A9C4E5CF9E45CF6C39680F3E3FC206E01CF576B4B42AAEB506659823E14EA77B"
}

session = requests.Session()
session.verify = False
import requests.packages.urllib3
requests.packages.urllib3.disable_warnings()

out_dir = r"e:\Applications\SSO\hr_portal_downloads"
if not os.path.exists(out_dir):
    os.makedirs(out_dir)

target_pages = [
    "/Pages/hrInfoPayScales.aspx",
    "/Pages/hrInfoLeaseRates.aspx",
    "/Pages/hrInfoHotelDa.aspx",
    "/Pages/hrInfoConveyance.aspx",
    "/Pages/hrInfoDARates.aspx",
    "/Pages/hrInfoAdvances.aspx",
    "/Pages/hrinfofurniture.aspx",
    "/Pages/hrInfoManpowerSummary.aspx",
    "/Pages/Viewfile.aspx?FN=HR_Policies.pdf",
    "/Pages/Viewfile.aspx?FN=TO-Organization-Chart.pdf",
    "/Pages/Viewfile.aspx?FN=TO-HR-OrgnStru.pdf",
    "/Pages/Viewfile.aspx?FN=TO-JD-JS-MANUAL.pdf",
    "/Pages/Viewfile.aspx?FN=HandbookSuperannuationSeparationMatters-Saath.pdf"
]

for page in target_pages:
    full_url = base_url + page if page.startswith("/") else base_url + "/" + page
    fname = os.path.basename(page.split("?")[0])
    if "FN=" in page:
        fname = page.split("FN=")[1]
    
    save_path = os.path.join(out_dir, fname)
    print(f"Fetching: {full_url} -> {fname}...")
    try:
        r = session.get(full_url, headers=headers, timeout=15)
        print(f"  Status: {r.status_code}, Length: {len(r.content)} bytes")
        with open(save_path, "wb") as f:
            f.write(r.content)
    except Exception as e:
        print(f"  Error: {e}")

print("\nDownload complete.")
