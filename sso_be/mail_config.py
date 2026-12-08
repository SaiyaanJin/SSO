import os
import base64
import mimetypes
import requests
import json

# ==========================================
# 1. AZURE APP CONFIGURATION
# ==========================================
# Credentials are read from environment variables, or from sso_be/.env
# (gitignored). Never hardcode secrets here: GitHub push protection blocks them.

def _load_dotenv():
    env_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
    if not os.path.exists(env_path):
        return
    with open(env_path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_dotenv()

# Tenant ID: Identifies your Microsoft Entra ID (Azure AD) Directory
TENANT_ID = os.getenv("SSO_MAIL_TENANT_ID", "")

# Client ID: Identifies this specific Application registered in Azure
CLIENT_ID = os.getenv("SSO_MAIL_CLIENT_ID", "")

# Client Secret: the 'Value' column from Azure, not the 'Secret ID'.
CLIENT_SECRET = os.getenv("SSO_MAIL_CLIENT_SECRET", "")

# Mailbox to send emails from (Must be a valid email under your tenant)
SENDER = os.getenv("SSO_MAIL_SENDER", "alerts_erldc@grid-india.in")

# ==========================================
# 2. HELPER FUNCTION: GET ACCESS TOKEN
# ==========================================
def get_access_token():
    """
    Connects to Microsoft Azure identity platform using the credentials above
    and fetches a temporary security/access token. This token authorizes us
    to send emails on behalf of the SENDER.
    """
    # The URL endpoint to request a security token from Azure AD
    token_url = f"https://login.microsoftonline.com/{TENANT_ID}/oauth2/v2.0/token"

    # Request payload specifying we want to authenticate with client credentials
    payload = {
        "grant_type": "client_credentials",
        "client_id": CLIENT_ID,
        "client_secret": CLIENT_SECRET,
        "scope": "https://graph.microsoft.com/.default"  # Access scope for Graph API
    }

    # Make the HTTP POST request to obtain the token
    response = requests.post(token_url, data=payload)

    # For debugging purposes: prints status code details
    print("Authentication Status Code:", response.status_code)
    
    # If the authentication fails, raise an exception to halt execution
    response.raise_for_status()

    # Extract the token string from the JSON response
    return response.json()["access_token"]


def send_mail(
    to,
    subject,
    body,
    cc=None,
    bcc=None,
    attachments=None,
    html=True
):
    
    """
    Send email using Microsoft Graph API.

    Parameters
    ----------
    to : list[str]
    subject : str
    body : str
    cc : list[str], optional
    bcc : list[str], optional
    attachments : str | list[str], optional
    html : bool
    """

    # Get Access Token
    token = get_access_token()

    # Graph Endpoint
    url = f"https://graph.microsoft.com/v1.0/users/{SENDER}/sendMail"

    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json"
    }

    # --------------------------
    # Prepare Attachments
    # --------------------------

    attachment_payload = []

    if attachments:

        if isinstance(attachments, str):
            attachments = [attachments]

        for filepath in attachments:

            if not os.path.exists(filepath):
                print(f"Attachment not found: {filepath}")
                continue

            filename = os.path.basename(filepath)

            mime_type, _ = mimetypes.guess_type(filepath)

            if mime_type is None:
                mime_type = "application/octet-stream"

            with open(filepath, "rb") as f:
                encoded = base64.b64encode(f.read()).decode("utf-8")

            attachment_payload.append({
                "@odata.type": "#microsoft.graph.fileAttachment",
                "name": filename,
                "contentType": mime_type,
                "contentBytes": encoded
            })

    # --------------------------
    # Build Message
    # --------------------------

    message = {
        "message": {
            "subject": subject,
            "body": {
                "contentType": "HTML" if html else "Text",
                "content": body
            },
            "toRecipients": [
                {
                    "emailAddress": {
                        "address": email
                    }
                }
                for email in to
            ]
        },
        "saveToSentItems": True
    }

    if cc:
        message["message"]["ccRecipients"] = [
            {
                "emailAddress": {
                    "address": email
                }
            }
            for email in cc
        ]

    if bcc:
        message["message"]["bccRecipients"] = [
            {
                "emailAddress": {
                    "address": email
                }
            }
            for email in bcc
        ]

    if attachment_payload:
        message["message"]["attachments"] = attachment_payload

    # --------------------------
    # Send Mail
    # --------------------------

    response = requests.post(
        url,
        headers=headers,
        json=message
    )

    if response.status_code == 202:
        print("Email sent successfully.")
        return True

    raise Exception(
        f"Microsoft Graph Error {response.status_code}: {response.text}"
    )