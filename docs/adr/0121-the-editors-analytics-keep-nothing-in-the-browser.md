# The editor's analytics keep nothing in the browser

Amends ADR 0112. PostHog kept its made-up browser ID in `localStorage` (`persistence: "localStorage"`), chosen then because it isn't a cookie. A review of the privacy policy (2026-11-23) pointed out that the EU's rule (ePrivacy Art. 5(3)) covers anything stored on the device, cookie or not, and that product analytics isn't "strictly necessary": with the ID stored, the dashboard would need to ask EU visitors for consent before sending an event.

**PostHog runs with `persistence: "memory"`.** It writes no cookie and nothing to storage. The ID it makes up lives as long as the page; a signed-in person is named again, by their opaque ID, on every page load (`setPerson`), so their events still join up. Events before sign-in are anonymous and no longer link to the person who then signs in, which nothing here needs.

**"Signed in" is no longer read from a stored ID that changed.** It is sent when a person appears on a page that was open with nobody signed in (the password form, joining by an invitation), or when a page opens on a session less than a minute old and wasn't loaded again (an emailed link, Google and GitHub land that way). The session's start comes with `GET /v1/auth/get-session`; a page loaded again is told apart by the browser's navigation type.

## Considered options

- **Ask for consent.** A banner on a dashboard people work in all day, for eight named events, and a second code path for those who say no.
- **Keep the ID in `sessionStorage`.** Still storage on the device.
- **Count sign-ins on the server.** The API knows every sign-in exactly, but the events' pipeline is the browser's, and the API sends PostHog nothing (ADR 0112).

## Consequences

- The privacy policy's Cookies section says analytics write nothing to the browser.
- A second tab opened within a minute of signing in by link counts a second "signed in"; a browser whose clock is more than a minute off counts none for link sign-ins.
- Do Not Track and Global Privacy Control still switch analytics off altogether.
