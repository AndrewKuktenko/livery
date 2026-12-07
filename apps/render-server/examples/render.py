import json
import os
import sys
import urllib.error
import urllib.request

RENDER_URL = os.environ["LIVERY_RENDER_URL"]


class RenderError(Exception):
    def __init__(self, code, message):
        super().__init__(f"{code}: {message}")
        self.code = code


def render(template, data, workspace=None, locale=None):
    body = {"template": template, "data": data}
    if workspace is not None:
        body["workspace"] = workspace
    if locale is not None:
        body["locale"] = locale
    request = urllib.request.Request(
        f"{RENDER_URL}/v1/render",
        data=json.dumps(body).encode(),
        headers={
            "Authorization": f"Bearer {os.environ['LIVERY_SDK_KEY']}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            return json.load(response)
    except urllib.error.HTTPError as response:
        error = json.load(response)["error"]
        raise RenderError(error["code"], error["message"]) from None


try:
    email = render(
        "booking.confirmed",
        {"firstName": "Ada", "reference": "B-1042", "checkIn": "2027-05-12", "nights": 3},
        workspace="fernwick-house",
        locale="fr-CA",
    )
except RenderError as error:
    print(error, file=sys.stderr)  # error.code is stable: template_not_found, invalid_data, …
    sys.exit(1)

# Hand email["subject"], email["html"], email["text"], email["from"] and
# email.get("replyTo") to your mailer: both are {"name"?, "address"}.
print(email["subject"])
print(f"Version {email['version']}, locale {email['locale']}")
