# Share a connector example

Try a working mapping from the repository root with Node.js 22 or later. These examples use invented data. The commands do not connect to a printer or sensor.

```sh
npm run check-connector -- examples/connectors/printer-job
npm run preview -- examples/connectors/printer-job
npm run demo -- examples/connectors/printer-job examples/connectors/printer-job/fixture.json
```

Open the printed Paper link. Progress is **0%** and time left is **Unknown**. On Small choose **Next** to see time left. Stop the gallery with Ctrl+C.

| Example | Input | What to check |
| --- | --- | --- |
| [Room temperature](room-temperature/recipe.json) | [One nested number](room-temperature/fixture.json) | [A decimal with a unit](room-temperature/expected.json) |
| [Printer job](printer-job/recipe.json) | [Two job fields](printer-job/fixture.json) | [Zero and unknown](printer-job/expected.json) |

## Add an example

1. Run `npm run create-connector -- examples/connectors/plant-pot` with a new directory name. Start with a lowercase letter and use lowercase letters, digits and hyphens.
2. Edit `fixture.json` to contain a tiny synthetic input. Try `{"sensor":{"moisture":37}}`. Leave out real identifiers, URLs, credentials and personal information.
3. Edit `recipe.json` or [build a mapping in the browser](../../docs/MAKER.md#build-a-mapping-in-the-browser). Use version `1.0.0`, contract `metrics@1` and one to twelve fields. Each field needs a path and a display label. Units are optional.
4. Write `expected.json` by hand from the intended readings in display order. Use an empty string for a missing unit. Compare the output from `npm run check-connector -- examples/connectors/plant-pot` with this file.
5. Run `npm run test:connectors`. Each example directory is checked through the mapper, local file provider and native scene preview. The full `npm test` suite includes these checks.

For the plant example, the mapping in `recipe.json` would be

```json
{
  "version": "1.0.0",
  "contract": "metrics@1",
  "fields": [{"path":"sensor.moisture","label":"Soil moisture","unit":"%"}]
}
```

The corresponding `expected.json` would contain

```json
{"metrics":[{"label":"Soil moisture","value":37,"unit":"%"}]}
```

Paths are case-sensitive. Use dots for nested keys and numeric array indexes, such as `sensors.0.value`. Keys may contain ASCII letters, digits, underscores and hyphens. Use numbers or explicit `null` for unknown readings. Missing fields and quoted numbers fail validation. A path can have up to 160 characters, a label 100 and a unit 30.

Submit the three JSON files together. Example contributions need no executable code, credentials or signing key. An example demonstrates the mapping only. Publishing to the signed catalog and access to a provider's API are separate decisions.
