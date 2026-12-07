# A fallback is reported on the render result, strict mode throws, and alerts carry only the error class

`renderEmail()` in `@livery/render` tries the Tenant's entry, then its Group's, then the Workspace default. Any failure moves on to the next level: a Tenant or Group missing from the bundle, a missing Template or en-US email (`MissingEntryError`), a Liquid parse or render error, and a `RenderLimitError`. Only the Workspace's own failure is thrown. When a more general level rendered, the result has `fallback: { level, skipped: [{ level, id, error }] }`; with no fallback the field is absent. `send()` copies the same `fallback` onto its result, both on success and on a `"deliver"` failure, so a developer can log next to their own send records whether the Tenant's own email went out (US 14). Doing it in `@livery/render` keeps one fallback rule for the SDK and the editor preview. Publish checks (`checkBundle`) treat a result with a fallback as a failure of the Tenant's own email, so a check can never pass on the Group's or Workspace's email.

In the SDK, `strict: true` turns a fallback into a `FallbackError` (the nearest level's error is its `cause`), and a missing bundle into a `NoBundleError`, from both `render()` and `send()`. In strict mode `send()` throws for any render-stage failure, so CI fails on a missing Template as well. Delivery failures stay results in both modes. In non-strict mode `send()` keeps the result shape from ADR 0006: a render-stage failure resolves `{ ok: false, stage: "render" }` and calls `onError(error, { type: "render", template, tenant })`. `onError` also gets every failed or rejected poll (`{ type: "poll" }`), once per poll. A hook that throws is ignored.

Every skipped level and every failed render is counted as an alert: Template key, Tenant ID, Version (null with no bundle) and the error's class name. The SDK batches them for 10 seconds and posts them to `POST /v1/alerts`; a failed post is dropped and not retried, and `close()` posts what's pending. The contract's `AlertEvent` is a strict object, so the API refuses any extra field, and the error class must look like a class name. Error messages are never sent, because a Liquid error message can quote template data. The API stores one row per event in `alert_events` and `GET /v1/alerts` returns them summed per Template, Tenant, Version and error class.

(Superseded in part by ADR 0069: with one entry in the bundle there is no fallback, so `FallbackError`, `fallback` and `type: "fallback"` are removed. Alerts still carry only the error class, without a Tenant.)

## Considered options

- Throwing the fallback's error and letting the caller retry at the next level: every app would reimplement the chain.
- Sending error messages with alerts for easier debugging: they can carry recipient data, which the spec forbids leaving the process. The operator can reproduce the error with the sample payload in the preview.
- Retrying failed alert posts: they would pile up in memory while Livery is down, which is exactly when the SDK must stay light.

## Consequences

- `onError` is also called for each fallback, outside strict mode, with a `FallbackError` and `{ type: "fallback", template, tenant, fallback }`, from both `render()` and `send()`. A mistyped Tenant ID renders the Workspace's email, and without this the only signs were the result field and a server-side alert, so an app couldn't log every Livery problem in one place. It is not called when `render()` throws, since the caller already has the error.
- Alert posts are left out of the audit log (`recordWrites` skips `/v1/alerts`); they're telemetry and are stored in `alert_events`.
- The same Tenant can produce two alerts for one render (its own failure and its Group's). Counts are per skipped level, not per send.
