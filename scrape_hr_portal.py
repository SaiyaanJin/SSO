import requests, re, os

url = "https://hr.posoco.in/hrMainNormalUser.aspx"

headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Cookie": "_ga_LY6834REJW=GS2.1.s1756444364$o13$g0$t1756444364$j60$l0$h0; _ga_MJ4SKWRK2R=GS2.1.s1756444366$o7$g0$t1756444366$j60$l0$h0; _ga=GA1.1.362629231.1715661891; _ga_L51E1BD9JB=GS2.2.s1756444366$o7$g0$t1756444366$j60$l0$h0; ASP.NET_SessionId=0qm14ftmrfn23idjmyrkwsvo; colThemeFusion=css/cupertino; .ASPXAUTH=4BE008F6FB3DDEDC5F72CF36EF000DF709AE6A0BA12AAC2153B2076E8FE3764F570C8FBF5609E6C31998D0CDEAA9DEA9EAB263163AB0E2C98CE2CE3EC6C260F068CC177FACAE6061B263286CE2AFF96E12C91B4E3F4D17996E17D70E03990175A9C4E5CF9E45CF6C39680F3E3FC206E01CF576B4B42AAEB506659823E14EA77B"
}

session = requests.Session()
session.verify = False

import requests.packages.urllib3
requests.packages.urllib3.disable_warnings()

try:
    resp = session.get(url, headers=headers, timeout=15)
    print("HR Portal Status:", resp.status_code)
    print("Page Title:", re.findall(r"<title>(.*?)</title>", resp.text, re.IGNORECASE))
    
    with open("e:/Applications/SSO/hr_portal_main.html", "w", encoding="utf-8") as f:
        f.write(resp.text)
    print("Saved hr_portal_main.html, length:", len(resp.text))
except Exception as e:
    print("Error fetching HR portal:", e)
