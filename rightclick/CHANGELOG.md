# Changelog

Newest first. `manifest.json` and `package.json` are bumped together.

## 2.6.2 (2026-12-24)

- New setting under Elevation: **More elevation formats**, a tick list of the rows that list offers (feet, meters, feet and inches, feet and meters, coordinates and elevation). All are on unless you untick them; untick them all and the More elevation formats row is left out. Saved as `elevation.formats`.
- Apps saved before this setting keep all five rows.
- Tests: 1 more. 125 in all.
- Translations: the new text is English until the next `exb-i18n sync`.

## 2.6.1 (2026-12-24)

- New: **More elevation formats**, a row under Copy Elevation that opens like More coordinate formats. It lists the height in feet, in meters, in feet and inches, in feet with meters, and together with the coordinates (`39.118900, -108.596497, 4608.2 ft`). Click a row to copy it.
- Changed: the feet and meters rows that 2.6.0 put under More coordinate formats moved to the new list.
- The new row is there from the start with Copy Elevation, so it never renumbers the 1 to 9 keys when the height arrives.
- Tests: 2 more. 124 in all.
- Translations: the new text is English until the next `exb-i18n sync`.

## 2.6.0 (2026-12-24)

- New (off by default): ground elevation in the menu. Turn on **Show ground elevation** under Elevation in the settings, and a right click shows the height of the ground at that spot at the top of the menu, under the address (for example `Elevation: 4,586.2 ft`). Click it to copy it.
- A **Copy Elevation** row sits with the coordinate rows, and **More coordinate formats** lists the height in feet and in meters, each copied on click. The copied text is a plain number with its unit (`4586.2 ft`), so it pastes cleanly.
- Settings: **Elevation service** (a tiled elevation image service, an address ending in `/ImageServer`) and **Units** (feet, meters, or feet and meters). With no service entered, Esri's world elevation service is used and the settings say so. An address that is typed but not valid is reported beside the box, and no elevation is shown until it is fixed; it is never quietly swapped for the world service.
- The menu opens right away and the height fills in after. The Copy Elevation row is there from the start ("Looking up elevation..."), so its arrival never renumbers the 1 to 9 keys. Where the service has no data, the line and the row are dropped: no zero, no error.
- The height is read with `ElevationLayer.queryElevation` from the Maps SDK, with a cancel signal: a second right click cancels the first lookup, and closing the widget cancels whatever is running. The clicked point is sent as a real `Point` with its spatial reference, so maps in UTM or state plane work.
- The height is approximate and not for survey or design work. It is shown to one decimal at most, and the help guide and the settings say so.
- Help guide: a line in the menu section and a troubleshooting line, shown only when the setting is on.
- The new keys (`elevation.enabled`, `elevation.url`, `elevation.units`) ride through the XML settings export and import like every other key.
- Esri check on the new code (`docs/esri-guidance.md`): cancellable, no deprecated modules, no `__esri` types, every string from the translation files, the settings controls named for screen readers.
- Outside a service's coverage the Maps SDK answers a height of 0, not "no data", and only the sample info (resolution -1) says so. The lookup asks for the sample info and treats that as no height, so `0.0 ft` never shows outside the data.
- Checked against a live tiled elevation service in Experience Builder 1.22 on a UTM 12N map: a point inside the data returned a height, and points outside it returned no height.
- Tests: 18 more (`tests/elevation.test.cjs`). 122 in all.
- Apps already built are unchanged until the setting is turned on.
- Translations: the new text is English until the next `exb-i18n sync`.

## 2.5.0 (2026-12-23)

- New (off by default): data actions in the menu. Turn on **Show data actions for the feature under the pointer** under Data actions in the settings, and a right click on a map feature lists what the other widgets in the app can do with it (View in table, Export, a custom widget's own action) at the end of the menu. The rows come from Experience Builder's own data action framework, so a widget added to the app later shows up with no Right Click configuration. The small text under each row names the layer and the feature.
- Which actions are offered is chosen on the widget's Action tab in the builder, under Data action, the same place as for Esri's widgets. `manifest.json` now carries `canConsumeDataAction` so that list appears.
- A data action that opens its own dialog (Export options, for example) shows it and closes it the way Esri's widgets do.
- Setting: **Most rows to show** (1 to 20, default 6).
- With the setting on, each right click looks for a feature in every layer that is on, not only the layers named by feature rows. The lookup is the same cancellable query the feature rows use, and a second right click cancels the first.
- Help guide: a line in the menu section and a troubleshooting line, shown only when the setting is on.
- Tests: 8 more (`tests/dataActions.test.cjs`) for the off-by-default setting, the row list, the action strings, the wiring and the help text.
- Apps already built are unchanged until the setting is turned on.
- Translations: the new text is English until the next `exb-i18n sync`.
- Seen in a running app (EB 1.22, Chrome): right-clicking a feature listed 8 data actions, and View in table opened the record in the Table widget.

## 2.4.3 (2026-12-04)

Esri check (WIDGETHANDOFF Section 22) against Esri's developer guidance for the Maps SDK for JavaScript, authentication and accessibility. Experience Builder 1.22 ships `@arcgis/core` 5.2.0. See `docs/esri-guidance.md`.

- Fixed: layers added in the widget settings were requested with plain `fetch`, so a secured service failed for a signed-in user. Field lookups (runtime and settings) and What's Here queries on those layers now use `esri/request`, which adds the signed-in user's token in a header or form body, never in the address.
- Fixed: What's Here searches could not be cancelled. A new What's Here, a new right click, or a layer toggled during the live refresh now cancels the search still running, and closing the widget cancels whatever is left. A cancelled search is never reported as an error or as "nothing here".
- Changed: the map popup opens through the map component (`openPopup` on `jimuMapView.mapComponent`), and its open state is read from the component's popup element when the app uses it. `view.openPopup()` and `view.popup` are deprecated in Maps SDK 5.2 and are used only when there is no map component.
- Changed: the Measure Distance and Measure Area panels sit in the map component's top-right slot, and each measurement component is linked to the map through `referenceElement`. `view.ui` (deprecated since 5.1) and the component's `view` are used only when there is no map component.
- Changed: projection uses the 5.2 operator names (`projectLoad`, `projectIsLoaded`, `projectExecute`), and length and area use the geometry operators with their 5.2 names (`geodeticLengthExecute` and so on). `geometryEngine` (deprecated since 4.32) was tried first; it is now only a fallback for a build without the operators. The old operator names are still used on releases before 5.2.
- Changed: What's Here names each feature in Esri's order: popup title, then the first column of the layer's attribute table template, then a field its labels use, then `displayField`, before the old guesses (NAME, ADDRESS and so on). The object id fallback reads the layer's own `objectIdField`.
- Fixed: Zoom to, zoom in, zoom out and center now carry a cancel signal. A second map move cancels the one still running, and a cancelled or interrupted move is no longer reported as an unhandled error.
- Fixed: the What's Here "order by" setting is checked before it reaches a query. Only plain field names, each with an optional ASC or DESC, are sent; anything else leaves the results unsorted.
- Accessibility: with the map selected, the Menu key or Shift+F10 opens the menu at the center of the map, with focus in the menu. Before, the menu could only be opened with a right click or a long press. The help guide says so in every language.
- Accessibility: zoom in, zoom out, center and Zoom to no longer animate when the system asks for reduced motion, and the What's Here row hover fade stops too.
- Language: the "Area:" and "Total:" labels drawn on the map, and the unit names in distance labels, now come from the translation files, and numbers in distance labels follow the app locale. All 39 languages carry the new labels and the keyboard help line (hand translations, kept by exb-i18n-kit as manual), and the "Perimeter:" label was corrected where the machine translation was wrong (Finnish, Vietnamese, Thai, Hebrew, Croatian and others).
- Build: TypeScript 6 reported the side-effect import of `arcgis-map-components` (TS2882); `src/vendor-shims.d.ts` now declares it. The widget's own code no longer uses the deprecated global `__esri` types (`src/runtime/lib/esriTypes.ts`).
- Tests: `tests/esriGuidance.test.cjs` (30 tests) covers the map component helpers, the label order, the order-by check, the keyboard keys, the translations and the rules above. 96 tests in all.
- Seen working in Developer Edition 1.22 (Transportation Map External): the What's Here popup opens through the map component, the Measure Area panel sits in the map's top-right slot linked by `referenceElement` with the orange fill, a second Zoom to cancels the first with no console errors, and Shift+F10 opens the menu with focus in it.
- `package-lock.json` version brought in line with `manifest.json` and `package.json`. README requirements now name Experience Builder 1.22.

## 2.4.2 (2026-12-02)

- Fixed: Measure Area filled the measured shape with solid black. Hiding Esri's built-in area label cleared the symbol on a polygon graphic, and a polygon with no symbol is drawn with the SDK default black fill. The label graphic is now hidden instead, so the normal see-through orange fill shows.
- Fixed: the measurement panels had no padding, so the unit list and results ran into the panel border. Each panel now has padding and a title bar (Measure Distance, Measure Area), which also tells the two apart when both are open.
- Fixed: Measure Distance showed a stray label of a foot or two on top of the total. The double-click that ends a line adds a second point right next to the last one; points closer than 3 screen pixels are now ignored when labeling.

## 2.4.1 (2026-11-25)

### Fixed

- What's Here found nothing on City Map External. Its saved layer selection
  was an old include list naming the City Map service by the web map layer
  id it had in January (`19c05f48fe1-layer-33`). The service was re-added to
  the web map in August and got a new id (`19ffd51de58-layer-33`), so the
  list matched nothing and every layer was filtered out. A top-level layer
  that an old include list does not mention anywhere is now treated as new
  and searched (`makeSelectionFilter` in `lib/layerWalk.ts`); the list still
  applies inside layers it does mention. The settings panel uses the same
  rule when it converts an old list, so converting can no longer untick
  every layer. Checked on the live app: Townships, Sections, Parks and
  Street Centerline are found where 2.4.0 found none.

### Added

- Two regression tests for a stale include list (66 tests).

## 2.4.0 (2026-11-25)

### Changed

- **What's Here follows the map.** It searches every layer that is switched
  on and showing at the current zoom, in Esri's Map Layers widget, Map Layers
  Custom, or anything else that sets a layer's visibility. The walk is in the
  new `src/runtime/lib/layerWalk.ts` and reads the live map on every right
  click. It handles group layers at any depth, a group with visibility mode
  "inherited", map service sublayers and group sublayers at any depth, scale
  ranges on the layer and on every group or service above it, the layer
  view's own "not drawn" state, and subtype group layers (only the subtypes
  switched on are searched). Helper layers hidden from the layer list are
  skipped. Results are listed topmost layer first, as the layer list shows.
- **An open What's Here list updates by itself** when someone switches a
  layer on or off, adds a layer, or zooms a layer into or out of range. It
  waits for a short pause so a burst of toggles costs one search, keeps the
  detail view on screen, and announces the update to screen readers.
- **Each search matches what the layer draws**: it starts from the layer's
  own query (definition expression, branch version, layer time), adds a
  filter another widget set on the layer view, the subtype filter, and the
  time slider for time-aware layers.
- **Layer selection is now a list of layers to leave out**
  (`whatsHereLayerSelection.mode: 'excluded'`, `excludedKeys`). Layers added
  to the map later are searched without visiting the settings. Unticking a
  whole group stores the group, so its future layers stay out too. Apps
  saved with the old include list (`mode: 'selected'`) keep working; the
  settings panel converts them to the new form with the same layers ticked
  and shows a note to save the app. The "Trust" buttons are only shown for an
  unconverted include list, since the new form does not need them.
- The address lookup and the layer search now run at the same time.
- Feature-scoped custom actions use the same layer walk, so they also skip
  layers that are out of range at the current zoom.
- Help guide: What's Here lines say it searches the layers that are on and
  updates by itself; new troubleshooting line for a layer missing from the
  list.

### Fixed

- What's Here read the layer selection from the first render only (the
  layer collector was memoized with no dependencies), so a selection changed
  in the builder did not apply until the page reloaded.
- A subtype group layer was taken for a plain group layer and never searched.
- A group layer's scale range was ignored, so layers inside a group that was
  out of range were still searched.

### Added

- `tests/layerWalk.test.cjs`: 24 tests for the layer walk, the selection
  rules and the query. The dependency test now also checks bare
  `import 'x'` lines and allows the component packages Experience Builder
  supplies (`arcgis-map-components` and friends).

## 2.3.0 (2026-11-23)

### Changed

- **Measure Distance** and **Measure Area** now run on the Maps SDK `arcgis-distance-measurement-2d` and `arcgis-area-measurement-2d` components instead of the `DistanceMeasurement2D` and `AreaMeasurement2D` widget classes. Reason: Esri deprecated the widgets in the ArcGIS Maps SDK for JavaScript at version 5.0 and plans to remove them as early as Q1 2027, so anything built on them stops working on an Experience Builder release that ships without them. See [Deprecation: Widgets in ArcGIS Maps SDK for JavaScript](https://support.esri.com/en-us/knowledge-base/deprecation-widgets-in-arcgis-maps-sdk-for-javascript-000040437).
- The measurement panel is the component inside a themed panel with the same Close button. The unit list is limited through the component's `unitOptions` and the "New measurement" button is hidden through `hideStartButton`, so the code that removed those from the widget's markup is gone (`hideUnwantedUnits`, `beautifyMeasurePanel`).
- The widget's own segment, total, area and perimeter labels are drawn from the component's analysis geometry. Esri's built-in on-map label is still suppressed; in the components it is part of a CIM symbol, so the label suppressor now takes the text out of that symbol.

## 2.2.1 (2026-11-19)

### Changed

- Imported coordinate systems now sit under "More coordinate formats" by
  default, with the other alternate formats, instead of taking a row in the
  main menu. The per-system switch "Show as its own row in the menu" is off
  for new imports and unset means off. A system saved with the switch on
  keeps its own row until the switch is turned off. If "More coordinate
  formats" is turned off for the app, imported rows still show in the main
  menu so they stay reachable.

## 2.2.0 (2026-11-19)

### Changed

- **Add Text and Mailing Labels dialogs** are now jimu-ui `Modal`s
  (`src/runtime/components/Dialogs.tsx`) with `TextInput`, `NumericInput`,
  `Select`, `Checkbox` and `Button`, in place of hand-built overlays with
  fixed colors. They follow the app theme and dark mode, keep focus inside,
  and close on Escape or the header X. Add Text is disabled until something
  is typed. The Mailing Labels dialog title uses the configured menu label.
- **What's Here popup** reads the app theme. Its stylesheet, the inline
  fallback and the popup HTML take their colors from `rcPalette`, which the
  widget fills from the theme tokens on every render; about 85 fixed colors
  are gone. Every string in the popup is now a translation key, including
  the summary line, Back and Zoom to, the empty and error states, and the
  fallback names for common system fields.
- **Measurement panels** use the theme surface, border and shadow, and the
  Close button is a Calcite button (plain themed button if Calcite's element
  is not registered). Close, the perimeter label and the area unit
  abbreviations are translated.
- The What's Here popup title and the coordinate marker popup title no
  longer start with an emoji.
- The clipboard fallback prompt and the buffer distance error are
  translated.

### Added

- `tests/`: 40 tests on the Node test runner, no dependencies (they use the
  TypeScript in the Experience Builder client). They cover WKT recognition,
  the pure helpers in `config.ts`, the help guide (content, gating both
  ways, writing rules) and source rules (every used translation key exists,
  no dashes or emoji in strings, no Maps SDK import in settings, no dynamic
  import, no undeclared dependency, no hard-coded UI colors, versions
  agree). Run with `node --test "tests/*.test.cjs"` from the widget folder.
- `docs/`: `handover/` (README, CODE_STRUCTURE, STORAGE, MAINTENANCE,
  TROUBLESHOOTING), `EXPORT_FORMAT.md` for the XML configuration export and
  `PORTING_1.21.md`.
- `telemetry` is now a typed key in `IMConfig`.

### Fixed

- Help guide: with every action turned off, "The menu, button by button"
  showed as an empty section. It is now dropped. The troubleshooting line
  for a missing custom row gave a cause but nothing to do. Both were found
  by the new tests.

### Notes

- New strings are English in the other 39 locales until the next
  `exb-i18n sync`.

## 2.1.0 (2026-11-19)

### Added

- **Imported coordinate systems**: Copy Coordinates Settings has a new
  "Imported coordinate systems" block. The app author imports a `.prj` file
  (or pastes WKT) and the menu gains a row that copies the clicked location
  in that system. This is for systems with no WKID, such as a county grid or
  a low distortion projection. Each system has a menu label (defaults to the
  name in the file), decimal places, coordinate order (Easting, Northing or
  Northing, Easting) and a switch for its own row versus a row under "More
  coordinate formats". WKT 1 and WKT 2 are accepted. The settings panel
  checks the text for structure only (no `esri/*` import under
  `src/setting`); the widget builds the `SpatialReference` from the WKT at
  runtime, caches it, and projects with `projectOperator`. A system whose
  projection fails for a point simply has no row. Round-trips through the
  XML export. Telemetry records `copy-coordinates` with detail `imported`.
- Config: `copySettings.importedSystems` (`ImportedCoordinateSystem`), plus
  `parseWktInfo` and `normalizeWkt` in `config.ts`. Existing apps are
  unchanged until a system is imported.
- Help guide: the imported rows are listed in the menu section, explained
  under "Coordinates and the address", and have a troubleshooting line.

### Changed

- Error messages that used a bare `alert()` now also write to the screen
  reader live region (`notify`).
- README: requirements and install steps now say Experience Builder 1.21 and
  pnpm, matching the manifest.

### Fixed

- Measure Distance and Measure Area failed silently when their modules did
  not load. The user now gets a message and the error reaches telemetry.
- Help guide: the "press and hold" sentence in Start here showed even when
  long press was turned off; the address wording and the default measurement
  unit were hard-coded English and are now translatable strings.
- Settings: removed em dashes from five option and hint strings.
- `src/vendor-shims.d.ts`: removed the classic-JSX global namespace left over
  from before the widget moved to `react-jsx`.

### Notes

- New strings are English in the other 39 locales until the next
  `exb-i18n sync`.

## 2.0.0 (2026-10-15)

### Added

- **Custom actions**: the menu is now an engine the app author extends from
  settings, not a fixed list. A new "Custom Actions" section adds rows that
  show on every right click, or only when the user right clicks on a feature
  from a layer named by title or URL (nested group layers and map service
  sublayers at any depth). Each row does one of four things: open a link,
  copy text, open another widget in the app, or select the feature in its
  Experience Builder data source so Table, List and Chart widgets follow.
  Link and copy rows use templates with `{lat}` `{lon}` `{x}` `{y}` `{wkid}`
  `{address}` `{scale}` `{zoom}` and, for feature rows, `{layer}`
  `{layerUrl}` `{objectid}` and any `{FIELDNAME}`. Widget rows reuse the
  Property Report container handling (controller, accordion, nested) and
  hand the target the point, address and matched feature through
  `MutableStoreManager` (key `actionPoint` by default) plus a
  `rightclick-action` window event, so any widget can be a target without
  changes on its side. Feature rows show a hint under the label (a chosen
  field or the layer name) and sit at the end of the menu so arriving after
  the query never renumbers the rows above. Rows are reorderable in settings
  and round-trip through the XML export. Telemetry records `custom` with the
  action type. The help guide describes configured rows and explains why a
  feature row may be missing. Each row picks its menu group (Navigation,
  Coordinates, Graphics, External links, Measure tools, Information, or an
  own group at the end) and lands after that group's last row. A feature
  row with no layer named follows whatever feature is under the click from
  any layer that is on, one row per layer found (points, then lines, then
  polygons, topmost first), and its label can carry `{layer}`, `{objectid}` or
  `{FIELDNAME}` (for example "Search the web for {layer}").
- Config: `customActions` in `config.ts` (`CustomActionConfig`,
  `customActionMatchesLayer`, `defaultCustomAction`). Existing apps are
  unchanged until a row is added.

### Notes

- New settings and runtime strings are English in the other 39 locales until
  the next `exb-i18n sync`.

## 1.3.4 (2026-09-18)

- Settings: a **Show help guide** option. Turn it off and the question-mark button and the first-run hint both disappear; the guide itself is untouched. Undefined means on, so apps configured before this release keep their help button.

## 1.3.3 (2026-09-18)

- Security: the beacon's session id now falls back to `crypto.getRandomValues` and then to a clock value instead of `Math.random`, which CodeQL flags as insecure randomness (shared beacon 1.1.1). The id only groups one page load's events; it is never a secret or a credential.
- Build: `tsconfig.json` is `jsx: react-jsx` with `jsxImportSource: @emotion/react`, matching the Experience Builder client. ts-loader reads the widget tsconfig, and the previous classic `jsx: react` setting made the settings panel and runtime fail with "Cannot convert undefined or null to object" after a full rebuild. No functional change.

## 1.3.2 (2026-09-18)

- Added: anonymous usage and error telemetry (shared beacon module; off unless the portal publishes an exb-beacon-sink table; telemetry: false in config disables it).

## 1.3.1 (2026-09-17)

- Packaging: the Visual Studio editor shims are no longer in the release zip. `publish.ps1` strips them from a staging copy (`$ReleaseOnlyExclude`) and refuses to zip if any ambient `declare module` of react, jimu or esri survives. The shims stay in the GitHub repo; clone users delete them before building.

## 1.3.0

### Added

- In-widget help guide (handoff Section 10). A Help button (Calcite `question`
  icon) sits at the right end of the "Location" header row of the context
  menu, on the same line as the label. It closes the menu and opens the shared
  `HelpPopup` (copied unchanged from the pattern) with a searchable accordion.
  `?` or `F1` while the menu is open does the same. Sections are built in
  `src/runtime/helpSections.ts` from feature flags computed with the same
  checks `getMenuItems()` uses, so the guide only describes rows the menu
  shows. Strings live in `src/runtime/translations/default.ts` with the
  shared `help*` keys. No first-run hint: the widget has no resting view, the
  menu is its only UI.

## 1.2.0

### Changed

- Context menu placement. The menu is now rendered in a portal on
  `document.body` and positioned by a layout effect that measures its real
  size after render, then flips it left of the pointer when it would run off
  the right edge and above the pointer when it would run off the bottom, and
  clamps the remainder inside the viewport with an 8 px margin. Its height is
  capped to the viewport and scrolls inside. The previous code guessed a fixed
  200 x 450 size, which let the menu run off the page on right clicks near the
  bottom or right of the map.
- Context menu appearance. Colors, radii and shadows now come from the
  Experience's theme through `src/runtime/theme.ts` (`useTokens()`), so the
  menu follows the app's theme and dark mode. Emoji row icons replaced with
  Calcite icons (`CalciteIcon`) so rows look the same on every OS and browser.
- The menu closes on window resize and page scroll, since its anchor is no
  longer valid after either.

### Fixed

- Visual Studio Error List. The widget now uses the GIS Division's
  self-contained editor setup (mode B): `tsconfig.json` with no `paths`,
  `"types": []`, classic `"jsx": "react"`, plus `src/exb-editor-shims.d.ts`
  (unchanged copy of `widgets\_vs`) and a widget-specific
  `src/vendor-shims.d.ts` (global JSX namespace, `MutableStoreManager`,
  namespace-imported `esri/*` modules, `calcite-components`). The three
  `// @ts-nocheck` lines are gone, so the sources are now really type checked.
  `npx tsc -p .` reports 0 errors.
- `setting.tsx` imported `AllWidgetSettingProps` from `jimu-for-builder`,
  which the editor shim declares as a shorthand module (TS2709). Replaced with
  a local structural `SettingProps` type; the builder passes the same object.
- `jsxFactory: "jsx"` in the old tsconfig broke `setting.tsx`, which has no
  `/** @jsx jsx */` pragma and compiles through `React.createElement`
  (TS2874, TS17016). The factory is now set per file by the pragma only.

## 1.1.0

- Prior release.
