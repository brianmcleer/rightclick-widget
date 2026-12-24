# Esri's developer guidance, and how Right Click meets it

Esri publishes guidance for building with the ArcGIS Maps SDK for JavaScript, Calcite and ArcGIS
authentication as a set of developer agent skills
([Esri/esri-developer-agent-skills](https://github.com/Esri/esri-developer-agent-skills)). This page
goes down that guidance and says what Right Click does about each point. Checked on 4 December 2026
for version 2.4.3, on Experience Builder 1.22, which ships Maps SDK for JavaScript 5.2.0
(`@arcgis/core` 5.2.0 in `client\pnpm-lock.yaml`).

"Checked" means it was read in the source or covered by a test. "Types" means it was confirmed in the
Maps SDK 5.2.0 type definitions. "In an app" means it was seen working in Developer Edition 1.22
(Transportation Map External).

## ArcGIS Maps SDK for JavaScript

| Esri's guidance | What Right Click does | How it was checked |
| --- | --- | --- |
| Use components, not the Core API widgets (deprecated in 5.0) | No `esri/widgets` imports. Measuring uses the `arcgis-distance-measurement-2d` and `arcgis-area-measurement-2d` components (since 2.3.0). | Checked; test in `tests/esriGuidance.test.cjs` |
| Open popups with the map component's `openPopup()`; `view.openPopup()` and `view.popup` are deprecated in 5.2 | What's Here opens its popup with `jimuMapView.mapComponent.openPopup()` and reads whether it is open from the component's `popupElement` when the app uses it. The view is used only when there is no map component. On the classic popup, `visible` is the only way to know it is open; on 5.x it is undefined until a popup first opens, which reads as closed. | Types; `src/runtime/lib/mapComponent.ts`, tests; in an app |
| Put UI in the map component's slots; `view.ui` (DefaultUI) is deprecated in 5.1 | The measurement panels go in the map component's `top-right` slot, and each measurement component points its `referenceElement` at the map component. `view.ui` and the component's `view` only when there is no map component. | Types; tests; in an app |
| Popups switched off by the app stay off | Right Click never changes `popupEnabled` or `popupDisabled`. | Checked |
| Highlights through named `view.highlights` entries, not `highlightOptions` | Right Click draws its own highlight graphic and does not use `highlightOptions`. | Checked |
| Watch with `reactiveUtils.watch`, not Accessor `.watch()` | Every watch uses `reactiveUtils.watch`, and each handle is removed when its popup or panel closes. | Checked |
| Use geometry operators, not `geometryEngine` (deprecated since 4.32); 5.2 renamed operator functions | Projection uses `projectLoad`, `projectIsLoaded` and `projectExecute`. Length and area use the geodetic and planar length and area operators with their 5.2 names. The old names are used on releases before 5.2, and `geometryEngine` only when a build has no operators. | Types; tests |
| Queries start from `createQuery()` so the layer's `definitionExpression` is kept | What's Here and feature-scoped custom actions build every map layer query from `createQuery()`, then add the layer view filter, the subtypes switched on and the view's time extent with `AND`. | Checked; tests in `tests/layerWalk.test.cjs` |
| Order by field names only | The "order by" setting reaches a query only when it is plain field names with ASC or DESC; anything else is dropped. | Test |
| Build `where` clauses safely | The only value Right Click puts in a `where` clause is a subtype code: numbers stay bare, text is quoted with quotes doubled. The other parts come from the layer (definition expression, layer view filter). Layers added in settings are queried by location only, with no `where` clause. | Checked; tests in `tests/layerWalk.test.cjs` |
| Query by field name, show the alias | Layers added in settings list fields by name; the alias is shown. | Checked |
| Decide the display field: popup title, table template's first column, a labeling field, `displayField`, then the object id | What's Here rows use that order, then a few well-known name fields, then the first value, then the layer's own `objectIdField`. | `src/runtime/lib/featureLabel.ts`, tests |
| Pass an `AbortSignal`, cancel old work before new work, cancel on unmount | What's Here searches carry a signal. A new What's Here, a new right click or a layer toggled during the live refresh cancels the search still running, and closing the widget cancels the rest. A cancelled search is never shown as an error or as "nothing here". Map moves (Zoom to, zoom in, zoom out, center) carry a signal too, and a new move cancels the one still running. | Checked; tests; in an app (a second Zoom to cancels the first, no console errors) |
| A layer saved not visible still queries | What's Here follows the layers that are on in the map; a layer switched off is left out on purpose, and the help guide says so. | Checked |
| Local coordinate systems | A bare `{x, y}` is made a real `Point` with its spatial reference before projecting. Imported coordinate systems (WKT) are projected the same way. | Checked; tests in `tests/wkt.test.cjs` |
| Import types from modules, not the deprecated `__esri` types | The widget's code uses its own type names (`src/runtime/lib/esriTypes.ts`). The `__esri` block left at the top of `widget.tsx` only supports the shared editor shim. | Checked; test |

## Ground elevation (2.6.0)

Checked on 24 December 2026 against the same guidance.

| Esri's guidance | What Right Click does | How it was checked |
| --- | --- | --- |
| Use the SDK's own layer, not hand-built REST calls | The height comes from `ElevationLayer.queryElevation`. No REST `identify` or `getSamples`, and no `ImageryLayer`. `ElevationLayer` is current in Maps SDK 5.2. | Types; test in `tests/elevation.test.cjs` |
| Pass an `AbortSignal`, cancel old work before new work, cancel on unmount | Each lookup carries a signal. A new right click cancels the last lookup, and closing the widget cancels the one running. A cancelled lookup shows nothing. | Checked; test |
| Local coordinate systems: send a real `Point` | The clicked spot is sent as a `Point` with the map's spatial reference; the layer projects it to the service. | Checked; in an app (the same query, run in Developer Edition 1.22 on a UTM 12N map, returned a height) |
| No data is not zero | Outside a service's coverage the SDK returns z = 0 and sample info with resolution -1. The lookup asks for the sample info and shows nothing there. | Test; in an app |
| No `__esri` types, strings from translation files | None used; every new string is in `translations/default.ts`. | Tests |
| No secrets in code or config | The setting holds a service address only. The widget's code, README and tests carry no organization's address; with none entered, Esri's public world service is used. A secured service is read as the signed-in user by the layer itself. | Test |
| Accessible names, status announced | The settings switch, address box and units list are named; a bad address is announced as an alert; copying announces "Elevation copied". The header line is a mouse shortcut; the Copy Elevation row is the keyboard path. | Checked |

## Authentication

| Esri's guidance | What Right Click does |
| --- | --- |
| No secrets in browser code or saved app config | Right Click holds no keys. Locator and service addresses in the settings are addresses only. |
| Requests for protected data run as the signed-in user; tokens never in the address | Map layers are queried through the layers themselves. Layers added in settings, their field lists, and the settings panel's field lookup use `esri/request`, which adds the signed-in user's token for a secured service in a header or form body. Before 2.4.3 these used plain `fetch` and a secured service failed. |
| Nothing made public as a workaround | Right Click changes no sharing. |

## Accessibility and language

| Esri's guidance | What Right Click does |
| --- | --- |
| Every control has an accessible name | Menu rows have text; icon buttons carry `title` or `aria-label`; dialogs label every field. |
| Keyboard, visible focus, announced status | With the map selected, the Menu key or Shift+F10 opens the menu at the center of the map (move the map with the arrow keys first to pick the spot), with focus in the menu. The arrow keys move through it and number shortcuts pick a row; focus rings show on popup rows and buttons; results and errors are announced to screen readers. |
| Motion stops under `prefers-reduced-motion` | Zoom in, zoom out, center and Zoom to jump instead of animating, and the row hover fade stops. |
| Translated strings | Interface strings in 39 languages. The "Area:" and "Total:" map labels and distance unit names were English before 2.4.3; they now come from the translation files, translated in every language. |

## Not checked here

- Ground elevation (2.6.0, off by default): the query itself was run in a live app, but the menu line, the Copy Elevation rows and the settings section were not seen in a running app, because the Developer Edition client was not rebuilding during the check. They are covered by tests and tsc.
- Data actions in the menu (2.5.0, off by default) were written against the Experience Builder 1.22 type definitions and checked by tests, not in a running app. They add no Maps SDK calls of their own: the feature lookup is the existing cancellable point query, started from `createQuery()`.
- Reduced motion and the cancelling of a What's Here search were checked in the source and by tests, not in a running app.
- When an app does not turn on Esri's popup component (`popupComponentEnabled`), the only way to know the classic popup is open is its `visible` flag, which Maps SDK 5.2 marks deprecated along with `view.popup`. Right Click reads it only in that case; Esri makes the popup component the default at SDK 6.0.
- Internal error texts that are never shown ("Query failed for layer ...", "... is not registered") are still English.
- Esri's documentation server (`https://developers-mcp.arcgis.com/mcp`) was not used; the points above come from the skills and the Maps SDK 5.2.0 type definitions.
