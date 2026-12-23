'use strict'
// Data actions in the menu: the off-by-default setting, the row list built from
// the framework's answer, and the wiring the widget needs.
// Run from the widget folder:   node --test "tests/*.test.cjs"
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs, readText, makeT } = require('./helpers/load.cjs')

const da = loadTs('runtime/lib/dataActions.ts')
const A = (id, label, extra = {}) => ({ id, name: id, label, ...extra })

test('off unless enabled is exactly true', () => {
  for (const cfg of [undefined, null, {}, { enabled: false }, { enabled: 'true' }, { enabled: 1 }, { maxRows: 5 }]) {
    assert.equal(da.dataActionsEnabled(cfg), false, JSON.stringify(cfg))
  }
  assert.equal(da.dataActionsEnabled({ enabled: true }), true)
})

test('the shipped config.json does not turn it on', () => {
  const cfg = JSON.parse(readText('config.json'))
  assert.equal(da.dataActionsEnabled(cfg.dataActions), false)
})

test('max rows: default 6, kept between 1 and 20', () => {
  assert.equal(da.dataActionMaxRows(undefined), 6)
  assert.equal(da.dataActionMaxRows({}), 6)
  assert.equal(da.dataActionMaxRows({ maxRows: 0 }), 6)
  assert.equal(da.dataActionMaxRows({ maxRows: 'x' }), 6)
  assert.equal(da.dataActionMaxRows({ maxRows: 3 }), 3)
  assert.equal(da.dataActionMaxRows({ maxRows: 3.6 }), 4)
  assert.equal(da.dataActionMaxRows({ maxRows: 500 }), 20)
})

test('rows: flattened across groups, in framework order, deduplicated', () => {
  const groups = {
    viewInTable: [A('w1-viewInTable', 'View in table', { index: 2, widgetId: 'w1' })],
    export: [A('export-json', 'Export to JSON', { index: 5 }), A('export-csv', 'Export to CSV', { index: 4 })],
    report: [A('w2-report', 'Generate report', { index: 1, widgetId: 'w2' }), A('w2-report', 'Generate report', { index: 1, widgetId: 'w2' })],
    noIndex: [A('z', 'Zoom to')]
  }
  const { rows, more } = da.buildDataActionRows(groups, 'rc', 10)
  assert.deepEqual(rows.map(r => r.label), ['Generate report', 'View in table', 'Export to CSV', 'Export to JSON', 'Zoom to'])
  assert.deepEqual(rows.map(r => r.action), ['data-action:0', 'data-action:1', 'data-action:2', 'data-action:3', 'data-action:4'])
  assert.equal(rows[0].dataAction, groups.report[0])
  assert.equal(more, 0)
})

test('rows: no label, own actions and junk are dropped; the list is cut at the limit', () => {
  const groups = {
    a: [A('1', ''), A('2', '   '), A('3', 'Keep one'), null, { label: 'no id' }],
    own: [A('4', 'My own action', { widgetId: 'rc' })],
    b: [A('5', 'Keep two'), A('6', 'Keep three')],
    junk: 'not a list'
  }
  const all = da.buildDataActionRows(groups, 'rc', 10)
  assert.deepEqual(all.rows.map(r => r.label), ['Keep one', 'Keep two', 'Keep three'])
  const cut = da.buildDataActionRows(groups, 'rc', 2)
  assert.deepEqual(cut.rows.map(r => r.label), ['Keep one', 'Keep two'])
  assert.equal(cut.more, 1)
  assert.deepEqual(da.buildDataActionRows(null, 'rc', 5), { rows: [], more: 0 })
  assert.deepEqual(da.buildDataActionRows({}, 'rc', 5), { rows: [], more: 0 })
})

test('menu action strings round trip and reject anything else', () => {
  assert.equal(da.parseDataActionIndex('data-action:0'), 0)
  assert.equal(da.parseDataActionIndex('data-action:12'), 12)
  for (const bad of ['', 'custom:abc', 'data-action:', 'data-action:-1', 'data-action:1x', 'zoom-in', null, undefined]) {
    assert.equal(da.parseDataActionIndex(bad), -1, String(bad))
  }
})

test('wiring: the manifest lets the widget use data actions and the widget gates every path on the setting', () => {
  const manifest = JSON.parse(readText('manifest.json'))
  assert.equal(manifest.properties.canConsumeDataAction, true)
  const widget = readText('src/runtime/widget.tsx')
  assert.match(widget, /const dataActionsOn = dataActionsEnabled\(/)
  // The feature lookup, the framework call and the rows all sit behind the setting.
  assert.match(widget, /if \(dataActionsOn && found\.length\) resolveDataActionsRef/)
  assert.match(widget, /if \(dataActionsOn && cm\.dataActions\)/)
  assert.match(widget, /hitFeatures: \(featureScopedActions\.length \|\| dataActionsOn\) \? null : undefined/)
  // Records level, with this widget's id, the way the framework's own lists call it.
  assert.match(widget, /getSupportedActions\(props\.id, dataSets as any, DataLevel\.Records\)/)
  assert.match(widget, /executeDataAction\(row\.dataAction as any, held\.dataSets as any, DataLevel\.Records, props\.id\)/)
  const setting = readText('src/setting/setting.tsx')
  assert.match(setting, /checked=\{config\.dataActions\?\.enabled === true\}/)
})

test('help guide: the data actions lines appear only when the setting is on', () => {
  const messages = loadTs('runtime/translations/default.ts').default
  const { buildHelpSections } = loadTs('runtime/helpSections.ts')
  const t = makeT(messages)
  const base = {
    zoomIn: true, zoomOut: true, centerHere: true, copyCoordinates: true, coordinateFormats: true, address: true,
    plotMarker: true, plotCoordinates: true, addText: true, streetView: true, googleMaps: true, pictometry: true,
    measureDistance: true, measureArea: true, whatsHere: true, propertyReport: true, mailingLabels: true,
    hotkeys: true, longPress: true, propertyReportLabel: 'Property information', mailingLabelsLabel: 'Mailing labels',
    measureUnits: 'feet', importedSystems: [], customAlways: [], customFeature: []
  }
  const text = (f) => JSON.stringify(buildHelpSections(t, f))
  assert.ok(!text({ ...base, dataActions: false }).includes(messages.helpMenuDataActions))
  assert.ok(!text({ ...base, dataActions: false }).includes(messages.helpTroubleDataActions))
  assert.ok(text({ ...base, dataActions: true }).includes(messages.helpMenuDataActions))
  assert.ok(text({ ...base, dataActions: true }).includes(messages.helpTroubleDataActions))
})
