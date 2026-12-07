# Render API

The Render server renders a Workspace's published Template in a locale with your recipient's data, and returns the subject, HTML, plain text, sender fields and Version: what the Node SDK's `render()` returns, over HTTP, for platforms that don't run Node. It's the SDK inside (`apps/render-server`), so locale chains, signature checks and polling for new Versions all work as they do in the SDK.

It renders only. Send the result with the mailer you already use.

There are two ways to run it, with the same API:

- **Hosted by Livery**, on request: write to support@liverymail.com for its address. Nothing to run. Recipient data passes through Livery's memory (below).
- **Self-hosted** next to your app, from the Docker image `ghcr.io/andrewkuktenko/livery-render-server`. Recipient data never leaves your network, and it keeps rendering from its disk cache while Livery is down.

## Recipient data and the hosted server

The Node SDK renders inside your process, so no recipient data reaches Livery. The hosted Render server is the one exception: each request's `data` and the email rendered from it pass through Livery's memory. Nothing else keeps them. The hosted server has no disk cache, logs only metadata (the route, status, duration, Workspace, Template key, Version and error code, never the data, the rendered email or the send key), and sends Sentry no request bodies. The decision and the tests that hold it to this are in [ADR 0041](adr/0041-the-hosted-render-server-is-the-one-place-recipient-data-reaches-livery-and-it-keeps-none.md).

If your recipient data can't pass through a third party, self-host it: the same server, run by you. Livery's [privacy policy](privacy-policy.md) says the same.

## Render an email

`POST /v1/render` with a send key (`lv_live_send_…`, or `lv_sdk_…` from before v3, from Settings → Keys in the Livery editor, or an Account's from the Account area) as `Authorization: Bearer <key>` and a JSON body:

| Field | Required | Meaning |
| --- | --- | --- |
| `template` | yes | The Template key, such as `booking.confirmed`. |
| `data` | yes | The payload, matching the Template's schema. Top-level keys are Liquid variables. Slots also read the Theme as `theme.<field>` and the Workspace details as `workspace.<field>`, unless `data` has its own top-level `theme` or `workspace`. |
| `workspace` | with an Account key | The Workspace to render for, by its ID or slug (such as `fernwick-house`). An Account send key works for every Workspace of its Account, so it names one on each request. A Workspace's own key needs none; given, it must name that Workspace. |
| `locale` | no | The recipient's locale, such as `fr-CA`. Defaults to en-US and falls back along the locale chain (`fr-CA`, `fr`, `en-US`). |
| `strict` | no | `true` refuses what publish checks refuse: a variable `data` lacks, or a locale that isn't a locale tag. For CI and staging. |
| `timeZone` | no | An IANA time zone for the email's dates, such as `Europe/Paris`, in place of the Theme's. |

A 200 answer is the rendered email:

```json
{
  "subject": "Réservation B-1042 confirmée",
  "html": "<!doctype html><html lang=\"fr\">…</html>",
  "text": "Bonjour Ada, à bientôt pour 3 nuits.",
  "from": { "name": "Fernwick House", "address": "stay@fernwickhouse.example" },
  "replyTo": { "address": "help@fernwickhouse.example" },
  "version": 1,
  "locale": "fr"
}
```

`from` and `replyTo` come from the Workspace's Theme, and are absent when it sets none. Both are `{ name?, address }`, so one function formats both headers; `replyTo` never has a `name`, as the Theme has only a reply-to address. `locale` is the locale that rendered. `unknownLocale` appears only when `locale` wasn't a locale tag, so en-US rendered.

Every other answer is `{ "error": { "code": "…", "message": "…" } }`. The message says what to fix, and the code is stable:

| Code | Status | When |
| --- | --- | --- |
| `unauthorized` | 401 | No send key, one that isn't a send key (or is over 256 characters), one Livery refused (revoked), an Account key naming a Workspace its Account doesn't have, or, self-hosted, any key but the server's own. Hosted, a key Livery refused gets this for a minute before Livery is asked again. |
| `invalid_data` | 400 or 422 | 400: the body isn't a render request. 422 (strict only): a variable `data` lacks, or a locale that isn't a locale tag. |
| `workspace_required` | 400 | An Account send key, and no `workspace`. |
| `workspace_mismatch` | 403 | A Workspace's own send key, and a `workspace` that names another Workspace. |
| `template_not_found` | 404 | The published Version has no such Template. |
| `payload_too_large` | 413 | The body is over 1 MiB. |
| `render_failed` | 422 | The email failed to render with this data: a Liquid error, or a render limit. |
| `rate_limited` | 429 | Hosted only: this send key's Workspace sent more than 50 requests a second (bursts of 100, all its keys together; for an Account key, its Account, every Workspace it names together), or the server is starting too many SDKs for keys or Workspaces it hasn't seen at once. Retry after `Retry-After` seconds. |
| `no_bundle` | 503 | No published Version could be loaded yet: nothing is published, or Livery can't be reached and there's no cached bundle. |
| `not_found` | 404 | No such route. |
| `internal` | 500 | A bug in the Render server. |

The OpenAPI 3.1 document is [`apps/render-server/openapi.json`](../apps/render-server/openapi.json), and every Render server serves it at `GET /openapi.json`. Generate a typed request from it in any language.

## Examples

Each example renders `booking.confirmed` for the Workspace `fernwick-house` in `fr-CA`, prints the subject, and prints the error's code and message when the server refuses. With a Workspace's own send key you can leave `workspace` out. They read `LIVERY_SDK_KEY` and `LIVERY_RENDER_URL` from the environment: the hosted server's URL, or your own server's. They use only each language's standard library.

### curl

```sh
curl -sS --fail-with-body "${LIVERY_RENDER_URL:?Set LIVERY_RENDER_URL to the Render server}/v1/render" \
  -H "Authorization: Bearer $LIVERY_SDK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "template": "booking.confirmed",
    "workspace": "fernwick-house",
    "locale": "fr-CA",
    "data": { "firstName": "Ada", "reference": "B-1042", "checkIn": "2027-05-12", "nights": 3 }
  }'
```

### Python

```python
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
```

### Ruby

```ruby
require "json"
require "net/http"

RENDER_URL = ENV.fetch("LIVERY_RENDER_URL")

class RenderError < StandardError
  attr_reader :code

  def initialize(code, message)
    super("#{code}: #{message}")
    @code = code
  end
end

def render(template, data, workspace: nil, locale: nil)
  uri = URI("#{RENDER_URL}/v1/render")
  body = { template: template, data: data, workspace: workspace, locale: locale }.compact
  response = Net::HTTP.post(
    uri,
    body.to_json,
    "Authorization" => "Bearer #{ENV.fetch("LIVERY_SDK_KEY")}",
    "Content-Type" => "application/json",
  )
  result = JSON.parse(response.body)
  raise RenderError.new(result["error"]["code"], result["error"]["message"]) unless response.is_a?(Net::HTTPSuccess)

  result
end

begin
  email = render(
    "booking.confirmed",
    { firstName: "Ada", reference: "B-1042", checkIn: "2027-05-12", nights: 3 },
    workspace: "fernwick-house",
    locale: "fr-CA",
  )
rescue RenderError => error
  warn error.message # error.code is stable: template_not_found, invalid_data, …
  exit 1
end

# Hand email["subject"], email["html"], email["text"], email["from"] and email["replyTo"]
# (nil when the Theme sets none) to your mailer: both are { "name"?, "address" }.
puts email["subject"]
puts "Version #{email["version"]}, locale #{email["locale"]}"
```

### PHP

With the curl extension, which PHP's official images include.

```php
<?php

$renderUrl = getenv('LIVERY_RENDER_URL') ?: throw new RuntimeException('Set LIVERY_RENDER_URL to the Render server');

class RenderError extends Exception
{
    public function __construct(public readonly string $errorCode, string $message)
    {
        parent::__construct("$errorCode: $message");
    }
}

function render(string $template, array $data, ?string $workspace = null, ?string $locale = null): array
{
    global $renderUrl;
    $body = array_filter(
        ['template' => $template, 'data' => $data, 'workspace' => $workspace, 'locale' => $locale],
        fn ($value) => $value !== null,
    );
    $request = curl_init("$renderUrl/v1/render");
    curl_setopt_array($request, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => json_encode($body),
        CURLOPT_HTTPHEADER => [
            'Authorization: Bearer ' . getenv('LIVERY_SDK_KEY'),
            'Content-Type: application/json',
        ],
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 10,
    ]);
    $response = curl_exec($request);
    if ($response === false) {
        throw new RuntimeException(curl_error($request));
    }
    $status = curl_getinfo($request, CURLINFO_RESPONSE_CODE);
    $result = json_decode($response, true);
    if ($status !== 200) {
        throw new RenderError($result['error']['code'], $result['error']['message']);
    }
    return $result;
}

try {
    $email = render(
        'booking.confirmed',
        ['firstName' => 'Ada', 'reference' => 'B-1042', 'checkIn' => '2027-05-12', 'nights' => 3],
        workspace: 'fernwick-house',
        locale: 'fr-CA',
    );
} catch (RenderError $error) {
    fwrite(STDERR, $error->getMessage() . "\n"); // $error->errorCode is stable: template_not_found, …
    exit(1);
}

// Hand $email['subject'], $email['html'], $email['text'], $email['from'] and
// $email['replyTo'] ?? null to your mailer: both are ['name'?, 'address'].
echo $email['subject'], "\n";
echo "Version {$email['version']}, locale {$email['locale']}\n";
```

### Go

```go
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"time"
)

type RenderRequest struct {
	Template  string         `json:"template"`
	Workspace string         `json:"workspace,omitempty"`
	Locale    string         `json:"locale,omitempty"`
	Data      map[string]any `json:"data"`
}

type Address struct {
	Name    string `json:"name"`
	Address string `json:"address"`
}

type RenderedEmail struct {
	Subject string   `json:"subject"`
	HTML    string   `json:"html"`
	Text    string   `json:"text"`
	From    *Address `json:"from,omitempty"`
	ReplyTo *Address `json:"replyTo,omitempty"`
	Version int      `json:"version"`
	Locale  string   `json:"locale"`
}

type RenderError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (e *RenderError) Error() string { return e.Code + ": " + e.Message }

var client = &http.Client{Timeout: 10 * time.Second}

func render(request RenderRequest) (*RenderedEmail, error) {
	url := os.Getenv("LIVERY_RENDER_URL")
	if url == "" {
		return nil, fmt.Errorf("set LIVERY_RENDER_URL to the Render server")
	}
	body, err := json.Marshal(request)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequest(http.MethodPost, url+"/v1/render", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+os.Getenv("LIVERY_SDK_KEY"))
	req.Header.Set("Content-Type", "application/json")
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		var failure struct{ Error RenderError }
		if err := json.NewDecoder(res.Body).Decode(&failure); err != nil {
			return nil, err
		}
		return nil, &failure.Error
	}
	var email RenderedEmail
	return &email, json.NewDecoder(res.Body).Decode(&email)
}

func main() {
	email, err := render(RenderRequest{
		Template:  "booking.confirmed",
		Workspace: "fernwick-house",
		Locale:    "fr-CA",
		Data:      map[string]any{"firstName": "Ada", "reference": "B-1042", "checkIn": "2027-05-12", "nights": 3},
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, err) // a *RenderError's Code is stable: template_not_found, …
		os.Exit(1)
	}
	// Hand email.Subject, email.HTML, email.Text, email.From and email.ReplyTo (nil when the
	// Theme sets none) to your mailer.
	fmt.Println(email.Subject)
	fmt.Printf("Version %d, locale %s\n", email.Version, email.Locale)
}
```

## Self-host it with Docker

The image runs as an unprivileged user and listens on port 8788. It needs one variable, your send key, and a volume for its cache:

```sh
docker run -d --name livery-render --restart unless-stopped \
  -p 8788:8788 \
  -e LIVERY_SDK_KEY \
  -v livery-render-cache:/var/cache/livery \
  ghcr.io/andrewkuktenko/livery-render-server:latest
```

Then point the examples at it with `LIVERY_RENDER_URL=http://localhost:8788`. Each release of the SDK publishes the image with the same version (`:1.2.3`) and as `:latest`. Pin a version in production and upgrade it with the SDK.

A self-hosted server renders with that one key and accepts only that key, with no rate limit. It loads the last bundle it saved in the volume on start, then polls Livery for new Versions every minute, as the SDK does. While Livery is down it keeps rendering the bundle it has, restarts included. Keep the volume: without it, a server that starts while Livery is down has nothing to render and answers `no_bundle`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `LIVERY_SDK_KEY` | (required) | The send key it renders with; requests must carry the same key. |
| `LIVERY_WORKSPACE` | unset | With an Account send key: the Workspace (ID or slug) a request that names none renders for, and the one `/readyz` waits for. Add `-e LIVERY_WORKSPACE` to the `docker run` line. |
| `LIVERY_PUBLIC_KEYS` | Livery's own | The keys bundles are signed with, as JSON (`{"<key id>": "<key>"}`). Only for a Livery other than Livery's own: staging, or `pnpm dev`, which prints its keys on start. |
| `LIVERY_API_URL` | `https://api.liverymail.com` | The Livery API it polls. Only with `LIVERY_PUBLIC_KEYS`. |
| `LIVERY_CACHE_DIR` | `/var/cache/livery` | Where the last good bundle is kept, or `off`. The directory must be writable only by the container's user (`node`); a new named volume is. |
| `PORT` | `8788` | The port it listens on. |
| `SENTRY_DSN` | unset | Your Sentry project, for its own errors. It never sends request bodies, headers or the send key. |

Against a Livery other than Livery's own, add `-e LIVERY_API_URL -e LIVERY_PUBLIC_KEYS` to the `docker run` line.

For an orchestrator:

- `GET /healthz` answers `{"ok":true}` while the process is up (liveness). The image's Docker `HEALTHCHECK` calls it.
- `GET /readyz` answers 503 `{"ready":false,"version":null}` until a bundle is loaded, then 200 `{"ready":true,"version":<n>}` (readiness). It's 503 again (`"ready":false` with the loaded Version) while Livery refuses the send key, since every render then answers `unauthorized`.
- It stops on SIGTERM (`docker stop`) after finishing the requests it's serving.
- It logs one JSON line per request on stdout, with the same metadata as the hosted server, and a `poll_failed` line when it can't reach Livery.

## How the examples are tested

Every block on this page except the JSON is a file in [`apps/render-server/examples`](../apps/render-server/examples), and `pnpm check` fails if a block and its file differ (`apps/render-server/test/docs.test.ts`).

CI's `render-image` job (`pnpm test:render-image`, `apps/render-server/test/image.test.ts`) builds the image and runs the `docker run` line above, with a local image name, a free port and a fake Livery, then runs each example in its language's official image (`curlimages/curl`, `python`, `ruby`, `php`, `golang`): each must print this email's subject, and fail with `unauthorized` for a key the server doesn't accept. curl's output must match the JSON above, except for the HTML and text. The same job restarts the container with Livery unreachable and renders from the cache volume. Docker runs the examples, not the toolchains on the CI machine, so the language versions are pinned in the test and run the same on a laptop with Docker. GitHub's runners have Docker, so no example is reduced to an equivalent HTTP check.
