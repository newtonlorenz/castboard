# Metrics

Show any numeric readings: temperature, attendance, production, costs or custom totals. Enter values or connect a JSON source.

Package ID: `metrics`. Category: Display plugins. MIT licensed. Names shown in admin can be changed for each installed copy; package IDs stay stable.

## Set up

Install from **Plugins → Library**. Select the installed copy, give it a name, choose its content source and save its settings. Multiple copies can use separate sources and defaults.

Available sources: **Sample data** (`demo`), **Enter here** (`inline`), **Web endpoint (JSON)** (`http-json`), **Local file (JSON)** (`file-json`).

Start with **Sample data** to try the layout without an external service. Choose **Enter here** to enter your own content. HTTP and file JSON must match the [canonical contracts](../../docs/PLUGIN-CONTRACTS.md). File paths are relative to the Castboard configuration. JSON files and HTTP responses are limited to 1 MiB. See the [configuration guide](../../docs/CONFIGURATION.md) for environment references and secret values.

Add the installed copy to a screen with **Add to a screen**. Screen Studio can override the display settings below for each panel. Browser rendering supports phones, tablets, kiosks and Cast displays; image mode renders the same view for an embedded receiver. Native mode is supported only by packages with a native view; use image mode for camera/video and rich companion panels.

A provider failure is isolated to its panel. It retries on the configured refresh cadence. Core data widgets show an unavailable state; RSS news can retain its previous update and label it as stale. Demo values are illustrative. Camera demo mode does not contact a live camera.

Missing readings appear as unknown, and zero is a real value. Optional per-reading upper/lower thresholds mark warnings with words. This panel shows current readings, not historical charts.

## Connection settings

| Setting | Key | Accepted values | Default | Notes |
| --- | --- | --- | --- | --- |
| Reuse last successful read on failure (ms) | `staleMs` | integer; min 0; max 86400000 | 0 |  |
| Name in admin | `displayName` | string; up to 100 characters | — |  |
| Content source | `provider` | Sample data, Enter here, Web endpoint (JSON), Local file (JSON) | demo |  |
| JSON source URL | `url` | string | — |  |
| JSON file path | `path` | string | — |  |
| Private request headers | `headers` | object | — |  |
| Source timeout · milliseconds | `timeoutMs` | integer; min 500; max 60000 | 8000 |  |
| Metrics items | `metrics` | array; up to 100 items | [] |  |
| Display title | `title` | string; up to 120 characters | — |  |
| Check source · seconds | `refreshSeconds` | integer; min 15; max 3600 | 60 |  |
| Change pages automatically | `autoRotate` | boolean | true |  |
| Time per page · seconds | `rotationSeconds` | integer; min 5; max 600 | 20 |  |
| Show page controls | `showControls` | boolean | true |  |
| Items per page | `pageSize` | integer; min 0; max 30 | 0 | 0 fits the panel height. Automatic pages also work on screens without touch. |
| Decimal places | `precision` | integer; min 0; max 4 | 1 |  |
| Store successful reads locally across restarts (requires staleMs) | `persistLastGood` | boolean | false |  |
| JSON mapping recipe | `recipe` | object | — | Leave empty for canonical metrics JSON. Use a metrics@1 recipe for nested fields. |
| Maximum age of updatedAt in ms (0 disables) | `maxAgeMs` | integer; min 0; max 86400000 | 0 |  |

## Panel overrides

Panel overrides affect only that panel. Source credentials and content settings remain on the installed plugin.

| Setting | Key | Accepted values | Default | Notes |
| --- | --- | --- | --- | --- |
| Display title | `title` | string; up to 120 characters | — |  |
| Check source · seconds | `refreshSeconds` | integer; min 15; max 3600 | 60 |  |
| Change pages automatically | `autoRotate` | boolean | true |  |
| Time per page · seconds | `rotationSeconds` | integer; min 5; max 600 | 20 |  |
| Show page controls | `showControls` | boolean | true |  |
| Items per page | `pageSize` | integer; min 0; max 30 | 0 | 0 fits the panel height. Automatic pages also work on screens without touch. |
| Decimal places | `precision` | integer; min 0; max 4 | 1 |  |
| Large readings | `largeReadings` | boolean | false | Use larger type for one or two short readings per page in browser and image mode. Check long labels at the target size. |

## Privacy and maintenance

Private headers and tokens stay on the server; source connections are separate from display options. Use environment references for credentials; keep local configuration and personal data out of Git. Installing an external plugin loads trusted server code.

See [the catalog](../../docs/PLUGIN-CATALOG.md), [source contracts](../../docs/PLUGIN-CONTRACTS.md), [panel bridge contracts](../../docs/AMBIENT-PLUGINS.md) and [authoring guide](../../docs/PLUGINS.md). Report reproducible issues with the package ID, provider type and redacted data shape.

<!-- Generated by scripts/plugin-docs.mjs; update plugin.json and regenerate. -->
