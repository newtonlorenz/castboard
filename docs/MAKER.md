# Make a connector

Start with Node 22 or later. Run `npm run demo` in a checkout. Follow the printed link for **readings**, edit the value and save. Open Office and Small side by side. They share the same Metrics copy and poll independently. The gallery runs on a random loopback port with a temporary configuration. Use the printed URLs since setup links based on the configured port may differ. Stop with Ctrl+C. The temporary config can be copied to a new project directory. Keep real secrets out of the demo.

## Build with a coding assistant

Ask your assistant to map synthetic data to a v1 recipe, run the checker and show the native panel output. No credentials, device registration, MCP write access or network calls are needed.

```sh
npm run create-connector -- my-room
npm run check-connector -- my-room
npm run preview -- my-room
npm run demo -- my-room
npm run refresh-connector -- my-room my-room/fixture.json
```

The [reference recipe](../examples/connectors/room-temperature/recipe.json) selects numeric fields by dotted paths. Edit fixture.json with a sample such as `{"room":{"temperature":0}}`. Null means unknown. A missing field or numeric string fails validation. Recipes only map data. They cannot choose endpoints, files, shell commands or credentials. The last command atomically replaces my-room/metrics.json after validation. Run it on each new local input and point a **Metrics → Local file (JSON)** copy at the output. Stop updating if your producer fails and surface its observation time separately. An old but readable file counts as a successful read.

The preview prints actual 320 × 240 native scene data. The paper screen is a 400 × 300 high-contrast browser layout. Physical fonts, ghosting, sleep and refresh timings need board testing. See [the encoder example](../display-adapters/.examples/monochrome/README.md).

## Connector directory

Search **Plugins → Library** by provider, description or contract. The [generated directory](PLUGIN-CATALOG.md) includes support modules and visual panels. For the rows below install **Cloud metrics**, configure its provider and save. In Studio select a **Metrics** panel and choose that installed copy as the source. These are read-only adapters. Use a separate instance per account and provider.

| Source | Requirements | What is returned |
| --- | --- | --- |
| Demo | Offline | Synthetic room temperature |
| YouTube | Restricted YouTube Data API key and public channel ID. [Channel statistics](https://developers.google.com/youtube/v3/docs/channels) | Views and rounded subscriber count when visible |
| Google Analytics 4 | Property access, numeric property ID and [analytics.readonly](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/runReport) token | Yesterday's active users |
| Spotify | Eligible [developer application](https://developer.spotify.com/personal), user-read-currently-playing token | Playing indicator only. No media or controls |
| Nest | Authorized [SDM chime](https://developers.google.com/nest/device-access/traits/device/doorbell-chime) event file, one decoded event per file, from a separately managed subscription for the selected doorbell | Last press UTC time. No images or live subscription setup |

Use server-side environment references for apiKey, analyticsToken and spotifyToken. Renew short-lived tokens externally and restart to reload environment values. No OAuth enrollment or automatic token refresh is included. Respect provider terms, quotas and account eligibility. Default installed cache is five minutes. Choose an appropriate interval for playback. Network adapters are fixture-tested only.

## Contracts and trust

The source contract metrics@1 supplies a metrics array with label, numeric or null value and optional unit. For direct plugin output normalize omitted warningAbove and warningBelow to null. The status@1 contract supplies items with name and status (ok, warning, error, unknown). Version recipes and packages independently. Keep additions optional within a major version and change the contract suffix for breaking changes. Legacy untyped panel bindings remain supported.

For arbitrary code see [extensions](extensions.md). Install only trusted packages. The catalog does not fetch or run third-party code. MCP configuration validation can instantiate providers. Use recipes for untrusted mapping requests.

On a trusted network, set a plugin's `"browserGrants":["data"]` to block direct browser action and stream routes or `[]` to block all three direct operations. Omission preserves legacy access. Device API scope is separate. This filter does not authenticate users or restrict trusted plugin code, proxy plugins or custom routes. Restrict network reachability and disable sensitive integrations on shared deployments. See [security guidance](../SECURITY.md).

## Diagnose a blank panel

Open **Plugins → Diagnostics**. Check the source, last successful server read, failure category, browser reports and device requests. Test the configured source in Plugins to validate the output schema. For authorization renew credentials, for quota increase cache time and for schema errors check the fixture. A request does not prove that the screen refreshed.

Metrics and Status Board can reuse their own last successful read in memory after a provider failure for up to one day via staleMs. Zero disables reuse. This is measured from the successful fetch. It does not extend an external source's retention policy. The browser keepLastGood option is independent. A disconnected receiver may still show its previous view. Avoid retaining sensitive content.
