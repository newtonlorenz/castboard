# Castboard maker guide

## Five-minute lab

From the checkout root, run `npm run demo` with Node.js 22 or newer. The demo needs no package install, sign-in or physical display.

1. Open **Start here** from the terminal. The Desktop (1920 × 1080), Kitchen (1024 × 600) and Tiny e-ink (200 × 200) previews all use the same local `room.temperature` measurement.
2. Enter `0` and choose **Send reading**. Check for **0 °C** on all three. Each screen name opens the running dashboard in a separate tab.
3. Try the controls below. Choose **Send reading** again to restore a fresh value.

| Control | What changes in the temporary file | What to look for |
| --- | --- | --- |
| Make stale | Sets `updatedAt` two hours in the past | The value stays visible with **Stale · 2h ago**. |
| Remove field | Omits `room.temperature` | **No reading** replaces the number. Open **Diagnostics** for the mapping error. |
| Send null | Sets `room.temperature` to `null` | **Unknown** appears without a unit. |

The previews reload after a successful edit. Independent tabs poll every 15 seconds. The sample becomes stale after five minutes without a new observation. To start in a particular state, use `npm run demo -- --state stale` with `fresh`, `stale`, `missing` or `unknown`. Only the built-in room demo offers the sample controls. They cannot write to a custom connector.

Use the printed loopback links since Setup may report the configured port. Desktop uses the **office** route. The terminal also links to Small (320 × 240) and Paper (400 × 300). The e-ink preview shows the browser layout. Use the simulator below to check the one-bit pixels.

Stop with Ctrl+C. To keep the built-in gallery, copy the printed configuration and `room-sample.json` together into a new project directory. Keep real credentials out of the lab.

### Watch your own JSON

Run `npm run create-connector -- my-sensor`, then `npm run demo -- my-sensor my-sensor/fixture.json`. Open the printed screen links. Save `{"room":{"temperature":0}}` in that file. The same panels should read zero within one 15-second polling cycle. Replace the filename with your own JSON and match its keys in recipe.json. Restart to pick up mapping edits. When you supply a connector directory without an input file, or request a Wasm conversion, the demo uses a snapshot.

For an adoption trial, start from a clean checkout and time the first changed reading on all three screen sizes (target five minutes). Time finding a suitable recipe (two minutes), building a new mapping with a fixture and preview (twenty minutes), and diagnosing a missing field via Diagnostics (five minutes). Count completions without help and record the first point of confusion. These are targets for voluntary tests, with no usage reporting built into the app.

### Try an ESP32 touchscreen

Run `npm run demo:spotify -- --recovery` and open the printed address. Tap **Link account**, then **Check again** twice to simulate sign-in and speaker recovery. Close the player to return to the same four tiles. This [local Spotify demo](SPOTIFY-REMOTE.md#practice-reconnecting) needs no credentials, hardware or audio.

### Build a mapping in the browser

Start with a new folder. These commands create two files and start a temporary gallery that watches the second file.

```sh
npm run create-connector -- my-sensor
npm run demo -- my-sensor my-sensor/fixture.json
```

1. Open **Edit readings** from the terminal. Under **JSON mapping recipe**, expand **Build and preview with sample JSON**. The builder appears for **Local file (JSON)** and **Web endpoint (JSON)**.
2. Paste the synthetic sample below. Choose **Preview sample**, remove the unmatched `room.temperature` and add `bench.humidity`. Enter **Humidity** and **%**. The matched value should be **0**.
3. Choose **Download recipe.json**. Check the paths, labels and units. Save it as `my-sensor/recipe.json` in place of the generated example. Leave the gallery running.
4. Save `{"bench":{"humidity":41}}` in `my-sensor/fixture.json`. Choose **Save settings** in Plugins, then open the printed Small link. The reading should be **41%**. **Test connection** checks the saved source. **Save settings** only updates the gallery configuration, so keep the downloaded file for later runs.

```json
{"bench":{"humidity":0}}
```

The sample stays in this tab. The builder sends no requests during preview and keeps the sample out of saved drafts. Added paths, labels and units become part of the draft. Use made-up keys and values without credentials. **Clear sample** removes the preview and leaves the mapping intact. **Use example** loads a room sensor. The builder accepts up to 64 KiB of sample JSON and lists the first 24 available numeric or null fields. For longer inputs, make a smaller representative sample or edit the mapping directly.

To try recovery, save `{}` in the input file. Open **Diagnostics** after a screen polls. Follow **Configure readings** to check field 1. Restore the input and wait up to 15 seconds for the next screen poll. If a screen says **Can’t read file**, check that the path printed in the terminal points to a file you can open. For **Invalid JSON**, check quotes, commas and brackets in the input file. Save the correction and leave the screens open. The next poll replaces the hint with your reading. An invalid recipe must be fixed before launching.

Stop the gallery with Ctrl+C. Verify both files from the checkout root.

```sh
npm run check-connector -- my-sensor
npm run preview -- my-sensor
```

Both should report humidity at 41%. See the [example contribution guide](../examples/connectors/README.md) for a testable three-file example.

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

**Timestamp compatibility.** `refresh-connector` now writes the conversion time as `refreshedAt`. It copies a valid top-level `updatedAt` from the source and omits the field if missing or null. Use an ISO 8601 string such as `2026-01-01T10:00:00Z`. Invalid timestamps stop conversion and leave the previous export intact. If your script relied on the old conversion timestamp, read `refreshedAt` instead. With maximum observation age enabled, an undated reading counts as stale even after conversion.

For a numeric transform, append an explicit fourth argument after the command name, directory and input path, for example `npm run check-connector -- my-room my-room/fixture.json convert.wasm`. The same optional path works for refresh, preview and demo. The ABI is a pure exported `convert(f64) -> f64` function. No imports, memory, tables, globals or start sections are accepted. Null values pass through untouched. The worker receives only the numbers and module, runs with an empty environment and terminates after a one-second deadline. Maximum module size is 32 KiB. No downloaded JavaScript is executed. This limited worker relies on the host WebAssembly engine. It does not sandbox legacy JavaScript extensions, which remain fully trusted. MCP dry runs can instantiate those providers.

The source contract metrics@1 supplies metrics with label, numeric or null value and optional unit. Set missing warningAbove and warningBelow to null in direct plugin output. The status@1 contract supplies items with name and status (ok, warning, error, unknown). Version recipes and packages independently. Keep additions optional within a major version and change the contract suffix for breaking changes. Legacy untyped panel bindings remain supported.

## Simulate pixels and test receivers

`npm run preview` prints actual native scene data without installing the renderer. For screenshots, prepare the optional renderer with `npm ci --prefix services/frame-renderer` and set CASTBOARD_CHROMIUM_PATH to an installed Chromium binary or install Playwright Chromium there. Then run `npm run simulate`. The output directory contains five browser PNGs, a native scene JSON file and an approximate text rendering. Compare `tiny-preview.png` (200 × 200, 5,000 bytes in `tiny.mono1`) with `paper-preview.png` (400 × 300, 15,000 bytes in `paper.mono1`). These previews decode the actual one-bit frames. Try `npm run simulate -- --state missing` or `npm run preview -- --state stale` for repeatable failure cases. External requests are blocked. The simulator does not reproduce physical panel timing or LVGL fonts.

Run `npm run simulate -- examples/connectors/printer-job` to compare the same mapping at each size. The gallery enables **Large readings** in the Metrics panel options. Office and Kitchen show two readings per page alongside a UTC clock. Small has one reading per page and touch controls. Paper shows the first two readings and Tiny e-ink shows the first. Both omit controls and rotation. Put essential fields first, keep labels short and check the decoded frame at its actual size. Native rendering uses text rows and its own font settings.

See the [experimental GDEY042T81 example](../receivers/epaper/README.md) and [ESP32 guide](embedded-displays.md). Browser and native support differ. The compatibility check includes linked screens, missing native layouts, native image dependencies and placeholder web pages. Verify images and remote embeds on the actual receiver.

## Read-only cloud sources

Install **Cloud metrics** and configure one instance per account and provider. Select its copy as the source for a **Metrics** panel in Studio. The default cache is five minutes. Choose an appropriate interval for playback and events. Live integrations require separate provider approval and credentials. Tests use synthetic inputs.

| Source | Requirements | Output |
| --- | --- | --- |
| Demo | Offline | Synthetic room temperature |
| YouTube | Restricted YouTube Data API key and public channel ID. [Channel statistics](https://developers.google.com/youtube/v3/docs/channels) | Views and rounded subscriber count when visible |
| Google Analytics 4 | Property access, numeric property ID and [analytics.readonly](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/runReport) token | Yesterday's active users |
| Spotify Metrics | Eligible [developer application](https://developer.spotify.com/personal), user-read-currently-playing scope | Playing indicator only, no playback controls |
| Nest | Authorized [SDM chime](https://developers.google.com/nest/device-access/traits/device/doorbell-chime) file from the selected device | Last press UTC time without images |

Use environment references for apiKey, analyticsToken and spotifyToken. For managed OAuth, register the exact loopback callback `http://127.0.0.1:49651/callback`. Use a private absolute CASTBOARD_ACCOUNT_DIR outside the checkout with owner-only permissions. Export these variables in the shell for both login and server processes. Use a dedicated process and account directory per deployment.

- Google Analytics needs CASTBOARD_GA4_CLIENT_ID and CASTBOARD_GA4_CLIENT_SECRET.
- Spotify uses CASTBOARD_SPOTIFY_CLIENT_ID and PKCE. The [Spotify touch remote](SPOTIFY-REMOTE.md) uses a separate login with playback and playlist access.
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
