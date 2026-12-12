# Castboard maker guide

## Five-minute lab

Use Node.js 22+ and run `npm run demo`. Open the printed link for **readings**. Edit a number, save and open Office, Kitchen and Small. They share the same Metrics copy and poll independently. Studio controls the layout and appearance of each panel. Use a browser for high resolution. The 400 × 300 paper design uses high contrast with no automatic page changes.

The gallery uses a temporary configuration, an available loopback port and synthetic sources. Follow the printed links, since Setup may report the original configured port. Stop with Ctrl+C. Copy the printed configuration file to a new project directory to keep changes. Never enter real credentials in the lab.

### Watch your own JSON

Run `npm run create-connector -- my-sensor`, then `npm run demo -- my-sensor my-sensor/fixture.json`. Open the printed screen links. Save `{"room":{"temperature":0}}` in that file. The same panels should read zero within one 15-second polling cycle. Replace the filename with your own JSON and match its keys in recipe.json. Restart to pick up mapping edits. With no input path or when using the optional Wasm conversion the demo starts from a snapshot instead.

For an adoption trial, start from a clean checkout and time the first changed reading on all three screen sizes (target five minutes). Time finding a suitable recipe (two minutes), building a new mapping with a fixture and preview (twenty minutes), and diagnosing a missing field via Diagnostics (five minutes). Count completions without help and record the first point of confusion. These are targets for voluntary tests, with no usage reporting built into the app.

## Browse and connect

Open **Plugins → Recipes** to search and inspect signed examples. Adding one creates a new Metrics copy with inline sample values. Choose **Local file (JSON)** or **Web endpoint (JSON)** in the copy, supply your own authorized source, and keep the mapping to read the nested field. Clear the mapping to use canonical Metrics JSON. Test the connection, then add a panel to a screen. Change the mapping if your actual provider uses different field names.

Plugins and configuration patches check the structure of a Metrics recipe before saving. If you enter an unsupported version or malformed path, the previous mapping stays live. Correct the draft in **JSON mapping recipe** and save again. The check works offline. A valid path can still be missing from the payload, so run **Test connection** to check the source. For local files, run `npm run check-connector -- my-sensor my-sensor/fixture.json` before saving to check both the mapping and your sample.

The [online package directory](PLUGIN-CATALOG.md) lists widgets, support modules and connectors. The [recipe source](../catalog/recipes.json) has a separate [signed snapshot](../catalog/signed.json). These ten samples map exported data and never supply remote URLs, credentials or arbitrary code. Metrics views work on browser and native targets. An embedded image requires the optional renderer.

```sh
npm run catalog -- list temperature
npm run catalog -- preview room-temperature
npm run catalog -- import room-temperature my-room
npm run check-connector -- my-room
npm run preview -- my-room
npm run demo -- my-room
npm run refresh-connector -- my-room my-room/fixture.json
```

The catalog command defaults to the bundled snapshot. Set CASTBOARD_CATALOG_URL to an HTTPS raw signed.json URL to check an online copy against the public key in the checkout. The command rejects redirects and failed signature checks. Choose an immutable revision to prevent rollbacks. Each import requires a new directory. Roll back by selecting the previous mapping. Removing a local recipe does not remove a configured plugin.

The example snapshot uses a one-off Ed25519 key. No signing secret is distributed or retained. For new releases, a maintainer must provision a private key outside this checkout, run `node scripts/sign-catalog.mjs /path/to/private-key` and review the public key change, source and signature in a trusted release. Verify the publisher separately before accepting a new key. Signing authenticates bytes and does not establish provider eligibility.

## Build with a coding assistant

Ask your assistant to generate a synthetic fixture and a metrics@1 mapping, run the checker and show the scene. The lab needs no credentials, MCP write access, receivers or network APIs.

`npm run create-connector -- new-room` copies the [reference recipe](../examples/connectors/room-temperature/recipe.json). Try `{"room":{"temperature":0}}`. Null means unknown. A missing field or numeric string fails validation. A recipe selects up to twelve numeric fields by dotted paths. The refresh command replaces metrics.json atomically after validation. Run it for each new local input. Use the resulting file in Metrics without a mapping.

For a numeric transform, append an explicit fourth argument after the command name, directory and input path, for example `npm run check-connector -- my-room my-room/fixture.json convert.wasm`. The same optional path works for refresh, preview and demo. The ABI is a pure exported `convert(f64) -> f64` function. No imports, memory, tables, globals or start sections are accepted. Null values pass through untouched. The worker receives only the numbers and module, runs with an empty environment and terminates after a one-second deadline. Maximum module size is 32 KiB. No downloaded JavaScript is executed. This limited worker relies on the host WebAssembly engine. It does not sandbox legacy JavaScript extensions, which remain fully trusted. MCP dry runs can instantiate those providers.

The source contract metrics@1 supplies metrics with label, numeric or null value and optional unit. Set missing warningAbove and warningBelow to null in direct plugin output. The status@1 contract supplies items with name and status (ok, warning, error, unknown). Version recipes and packages independently. Keep additions optional within a major version and change the contract suffix for breaking changes. Legacy untyped panel bindings remain supported.

## Simulate pixels and test receivers

`npm run preview` prints actual native scene data without installing the renderer. For screenshots, prepare the optional renderer with `npm ci --prefix services/frame-renderer` and set CASTBOARD_CHROMIUM_PATH to an installed Chromium binary or install Playwright Chromium there. Then run `npm run simulate`. The printed directory contains browser PNGs at four sizes, a native scene JSON and approximate text rendering, and the 15,000-byte mono1 frame with a decoded preview. External requests are blocked. The simulator does not reproduce physical panel timing or LVGL fonts.

See the [experimental GDEY042T81 example](../receivers/epaper/README.md) and [ESP32 guide](embedded-displays.md). Browser and native support differ. The compatibility check includes linked screens, missing native layouts, native image dependencies and placeholder web pages. Verify images and remote embeds on the actual receiver.

## Read-only cloud sources

Install **Cloud metrics** and configure one instance per account and provider. Select its copy as the source for a **Metrics** panel in Studio. The default cache is five minutes. Choose an appropriate interval for playback and events. Live integrations require separate provider approval and credentials. Tests use synthetic inputs.

| Source | Requirements | Output |
| --- | --- | --- |
| Demo | Offline | Synthetic room temperature |
| YouTube | Restricted YouTube Data API key and public channel ID. [Channel statistics](https://developers.google.com/youtube/v3/docs/channels) | Views and rounded subscriber count when visible |
| Google Analytics 4 | Property access, numeric property ID and [analytics.readonly](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/runReport) token | Yesterday's active users |
| Spotify | Eligible [developer application](https://developer.spotify.com/personal), user-read-currently-playing scope | Playing indicator only, no playback controls |
| Nest | Authorized [SDM chime](https://developers.google.com/nest/device-access/traits/device/doorbell-chime) file from the selected device | Last press UTC time without images |

Use environment references for apiKey, analyticsToken and spotifyToken. For managed OAuth, register the exact loopback callback `http://127.0.0.1:49651/callback`. Use a private absolute CASTBOARD_ACCOUNT_DIR outside the checkout with owner-only permissions. Export these variables in the shell for both login and server processes. Use a dedicated process and account directory per deployment.

- Google Analytics needs CASTBOARD_GA4_CLIENT_ID and CASTBOARD_GA4_CLIENT_SECRET.
- Spotify uses CASTBOARD_SPOTIFY_CLIENT_ID and PKCE.
- Google Pub/Sub uses CASTBOARD_PUBSUB_CLIENT_ID and CASTBOARD_PUBSUB_CLIENT_SECRET.

Run `npm run account -- ga4`, `npm run account -- spotify` or `npm run account -- pubsub`. Open the consent link on the same host within five minutes. Check the requested access. For GA4 or Spotify enable **Use the local OAuth account** in the source. Access tokens stay in memory. Refresh tokens rotate in owner-only files, unencrypted at rest. Only one managed account per provider is supported per directory. To disconnect, stop the consuming process, use e.g. `npm run account -- spotify forget` and revoke the grant with the provider.

### Dedicated Nest subscription

First set up [Google Device Access](https://developers.google.com/nest/device-access/get-started), grant the specific device through Partner Connections Manager and finish the [SDM authorization](https://developers.google.com/nest/device-access/authorize) including devices.list. Set up events and create a **dedicated** pull subscription. This step requires separate SDM consent. Pub/Sub login alone does not grant Nest access. Use an identity with subscriber rights limited to this subscription.

```sh
npm run chime -- projects/PROJECT/subscriptions/SUB enterprises/ENTERPRISE/devices/DEVICE /private/output --dedicated
```

This optional process acknowledges all decoded messages in that subscription, including irrelevant events. Never share it with another consumer. It saves only the latest matching chime time to last-chime.json, without camera content or identifiers. Use a separate output directory per device. The plugin reads that file. Before the first press the file may be absent. Stop with Ctrl+C. Delete the file when disconnecting. No event history or stream access is included.

## Access and troubleshooting

Set CASTBOARD_PRIVATE_DISPLAYS=1 in the server environment and restart to require paired browser sessions. Register a receiver with an assigned dashboard in Displays. Use HTTPS on a dedicated origin, or localhost for testing. Visit /admin/pair and enter its display ID and key. The server issues a one-day HttpOnly SameSite cookie. The browser sees the assigned dashboard, reachable screens and connected sources. Sign out at /admin/pair. Rotate the device key or disable the device for immediate revocation. Browser access also ends at restart. Cast receivers that cannot interactively pair need a different delivery route. Legacy custom request handlers are disabled in paired mode. Studio preview can require a paired session to load data.

By default the trusted-LAN behavior is preserved. Use `"browserGrants":["data"]` on a plugin to disable direct browser actions and streams or `[]` to block all three direct operations. Omission preserves legacy access. Device API scope is separate. Trusted extensions and their internal reads still run with host authority. Only connect trusted sources. Protect the admin and display network. See [security guidance](../SECURITY.md).

Open **Plugins → Diagnostics** to check bindings, last successful server reads, error categories, browser panel reports, render times and receiver acknowledgements. Acknowledgement means the receiver accepted a revision and cannot verify physical pixels. Test connection uses the same output-schema validation as live reads. Check authorization, increase cache time for quota errors or review your mapping for schema errors.

Metrics and Status Board support a maximum observation age in milliseconds using the incoming updatedAt field. Missing or old timestamps count as stale when enabled. The separate staleMs option permits reuse on read failures for up to one day. Zero disables reuse. persistLastGood additionally saves normalized rows under .castboard-cache beside the configuration, unencrypted with owner-only file permissions. Opt in only for non-sensitive values. Old records expire on read and are pruned on startup and hourly. Stop the server and delete the cache directory for immediate removal. Browser keepLastGood is independent. A disconnected device may still show its previous view.
