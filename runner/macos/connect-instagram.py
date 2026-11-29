"""Enroll the owner's Meta application without putting credentials in argv."""
import getpass
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import webbrowser


META_DEVELOPER_LOGIN = "https://business.facebook.com/business/loginpage/?next=https%3A%2F%2Fdevelopers.facebook.com%2Fapps%2F"


def main():
    base = Path.home() / "Library/Application Support/Reel Studio"
    config = json.loads((base / "runner-config.json").read_text())
    studio = config["REEL_STUDIO_URL"].rstrip("/")
    if not studio.startswith("https://"):
        raise ValueError("Pair the Mac with the hosted Reel Studio first.")
    print("Connect a professional Instagram account linked to a Facebook Page you manage.")
    print("Sign in with the Facebook account that manages the linked Page and select your Meta business app.")
    print("Enable the Instagram API with Facebook Login and Facebook Login for Business.")
    print("Register this exact Valid OAuth Redirect URI:\n\n" + studio + "/api/instagram/callback\n")
    print("Select pages_show_list, pages_read_engagement, instagram_basic and instagram_content_publish.")
    print("Meta developer sign-in: " + META_DEVELOPER_LOGIN)
    webbrowser.open(META_DEVELOPER_LOGIN)
    app_id = input("Meta app ID: ").strip()
    app_secret = getpass.getpass("Meta app secret (hidden): ").strip()
    config_id = input("Facebook Login for Business configuration ID (Enter to use scopes): ").strip()
    if not re.fullmatch(r"\d{1,32}", app_id) or not app_secret or (config_id and not re.fullmatch(r"\d{1,32}", config_id)):
        raise ValueError("Check the Meta app credentials and run setup again.")
    patch = {
        "REEL_RUNNER_PUBLIC_URL": "http://127.0.0.1:8788", "RUNNER_PORT": "8788",
        "META_CALLBACK_VIA_STUDIO": "1", "META_APP_ID": app_id, "META_APP_SECRET": app_secret,
        "META_LOGIN_CONFIG_ID": config_id or None,
    }
    node = shutil.which("node")
    if not node:
        raise ValueError("Open this setup in a terminal with Node.js on its PATH.")
    subprocess.run([node, str(Path(__file__).with_name("install.mjs")), "configure", "--stdin"],
                   input=json.dumps(patch), text=True, check=True)
    print("In Reel Studio on this Mac, open Accounts and choose Connect Instagram. Select the profile to authorize.")
    webbrowser.open(studio + "/?accounts=1")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, EOFError, KeyboardInterrupt, subprocess.SubprocessError):
        sys.exit("Instagram setup is incomplete. Check the Mac pairing and Meta app settings, then try again.")
