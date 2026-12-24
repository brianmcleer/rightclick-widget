'use strict'
// Ground elevation in the menu: the off-by-default setting, the service address
// check, unit conversion, the text shown and copied, and the wiring.
// Run from the widget folder:   node --test "tests/*.test.cjs"
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs, readText, makeT } = require('./helpers/load.cjs')

const el = loadTs('runtime/lib/elevation.ts')
const L = { ft: 'ft', m: 'm' }
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
const widget = code(readText('src/runtime/widget.tsx'))
const setting = code(readText('src/setting/setting.tsx'))

test('off unless enabled is exactly true', () => {
  for (const cfg of [undefined, null, {}, { enabled: false }, { enabled: 'true' }, { enabled: 1 }, { url: 'https://x.example/a/ImageServer' }]) {
    assert.equal(el.elevationEnabled(cfg), false, JSON.stringify(cfg))
    assert.equal(el.elevationServiceUrl(cfg), null)
  }
  assert.equal(el.elevationEnabled({ enabled: true }), true)
})

test('the shipped config.json does not turn it on, and carries no service address', () => {
  const cfg = JSON.parse(readText('config.json'))
  assert.equal(el.elevationEnabled(cfg.elevation), false)
  assert.equal(cfg.elevation?.url || '', '')
})

test('an empty address uses the Esri world service', () => {
  const c = el.checkElevationUrl('  ')
  assert.deepEqual(c, { ok: true, url: el.WORLD_ELEVATION_URL, world: true })
  assert.equal(el.elevationServiceUrl({ enabled: true }), el.WORLD_ELEVATION_URL)
})

test('a good address is kept, without a trailing slash or query', () => {
  const u = 'https://gis.example.org/arcgis/rest/services/Elev/ImageServer'
  assert.deepEqual(el.checkElevationUrl(u), { ok: true, url: u, world: false })
  assert.equal(el.checkElevationUrl(u + '/').url, u)
  assert.equal(el.checkElevationUrl(u + '?f=json').url, u)
  assert.equal(el.checkElevationUrl(u.replace('ImageServer', 'imageserver')).ok, true)
})

test('a bad address is reported and never swapped for the world service', () => {
  assert.deepEqual(el.checkElevationUrl('http://gis.example.org/a/ImageServer'), { ok: false, reason: 'notHttps' })
  assert.deepEqual(el.checkElevationUrl('gis.example.org/a/ImageServer'), { ok: false, reason: 'notHttps' })
  assert.deepEqual(el.checkElevationUrl('https://gis.example.org/arcgis/rest/services/Elev/MapServer'), { ok: false, reason: 'notImageService' })
  assert.deepEqual(el.checkElevationUrl('https://gis.example.org/arcgis/rest/services/Elev/ImageServe'), { ok: false, reason: 'notImageService' })
  assert.equal(el.elevationServiceUrl({ enabled: true, url: 'https://gis.example.org/x/MapServer' }), null)
})

test('units default to feet', () => {
  assert.equal(el.elevationUnits(undefined), 'feet')
  assert.equal(el.elevationUnits({ units: 'yards' }), 'feet')
  assert.equal(el.elevationUnits({ units: 'meters' }), 'meters')
  assert.equal(el.elevationUnits({ units: 'both' }), 'both')
})

test('zero is a real height; NaN, null, text and Infinity are not', () => {
  assert.equal(el.hasHeight(0), true)
  assert.equal(el.hasHeight(-12.5), true)
  for (const v of [NaN, null, undefined, '1397', Infinity]) assert.equal(el.hasHeight(v), false, String(v))
})

test('meters to feet', () => {
  assert.equal(el.metersToFeet(0), 0)
  assert.ok(Math.abs(el.metersToFeet(1397.84) - 4586.09) < 0.01)
})

test('text for the menu: feet, meters or both, one decimal, locale grouping', () => {
  assert.equal(el.formatElevation(1397.84, 'feet', L, 'en-US'), '4,586.1 ft')
  assert.equal(el.formatElevation(1397.84, 'meters', L, 'en-US'), '1,397.8 m')
  assert.equal(el.formatElevation(1397.84, 'both', L, 'en-US'), '4,586.1 ft (1,397.8 m)')
  assert.equal(el.formatElevation(0, 'feet', L, 'en-US'), '0.0 ft')
  assert.equal(el.formatElevation(1397.84, 'meters', L, 'de-DE'), '1.397,8 m')
  assert.equal(el.formatElevation(NaN, 'feet', L, 'en-US'), '')
  assert.equal(el.formatElevation(null, 'both', L, 'en-US'), '')
})

test('copied text is a plain number with its unit', () => {
  assert.equal(el.elevationCopyText(1397.84, 'feet', L), '4586.1 ft')
  assert.equal(el.elevationCopyText(1397.84, 'meters', L), '1397.8 m')
  assert.equal(el.elevationCopyText(0, 'meters', L), '0.0 m')
  assert.equal(el.elevationCopyText(NaN, 'feet', L), '')
  assert.equal(el.primaryCopyUnit('feet'), 'feet')
  assert.equal(el.primaryCopyUnit('both'), 'feet')
  assert.equal(el.primaryCopyUnit('meters'), 'meters')
})

test('the height is read from the z of the returned point', () => {
  assert.equal(el.heightFromQueryResult({ geometry: { z: 1397.8 } }), 1397.8)
  assert.equal(el.heightFromQueryResult({ geometry: { z: 0 } }), 0)
  for (const r of [null, {}, { geometry: {} }, { geometry: { z: NaN } }, { geometry: { z: null } }]) {
    assert.ok(Number.isNaN(el.heightFromQueryResult(r)))
  }
})

test('outside the coverage the service answers z = 0 with resolution -1: that is no height', () => {
  assert.ok(Number.isNaN(el.heightFromQueryResult({ geometry: { z: 0 }, sampleInfo: [{ demResolution: -1 }] })))
  // a real zero inside the data still counts
  assert.equal(el.heightFromQueryResult({ geometry: { z: 0 }, sampleInfo: [{ demResolution: 1.19 }] }), 0)
  assert.equal(el.heightFromQueryResult({ geometry: { z: 1399.66 }, sampleInfo: [{ demResolution: 1.19 }] }), 1399.66)
})

test('the lookup uses ElevationLayer.queryElevation with a cancel signal, never REST identify', () => {
  assert.match(widget, /'esri\/layers\/ElevationLayer'/)
  assert.match(widget, /queryElevation\(point, \{[\s\S]{0,400}signal: controller\.signal/)
  assert.match(widget, /returnSampleInfo: true/)
  assert.doesNotMatch(widget, /getSamples|ImageryLayer|\/identify/)
  assert.match(widget, /elevationAbortRef\.current\?\.abort\(\)/)
})

test('no service address is written in the widget code', () => {
  for (const src of [widget, setting, readText('src/config.ts'), readText('README.md')]) {
    assert.doesNotMatch(src, /gjcity/i)
  }
})

test('the menu has the copy rows and the header line', () => {
  for (const a of ["'copy-elevation'", "'copy-elevation-ft'", "'copy-elevation-m'"]) assert.ok(widget.includes(a), a)
  assert.match(widget, /t\('elevationValue'/)
  assert.match(widget, /lookingUpElevation/)
})

test('the settings show a typed address that is not valid', () => {
  assert.match(setting, /checkElevationUrl\(config\.elevation\?\.url\)/)
  assert.match(setting, /elevationUrlNotHttps/)
  assert.match(setting, /role=\{check\.ok \? undefined : 'alert'\}/)
})

test('the help guide mentions elevation only when the setting is on', () => {
  const { buildHelpSections } = loadTs('runtime/helpSections.ts')
  const msgs = loadTs('runtime/translations/default.ts').default
  const base = {
    zoomIn: true, zoomOut: true, centerHere: true, copyCoordinates: true, coordinateFormats: true, address: true,
    plotMarker: true, plotCoordinates: true, addText: true, streetView: true, googleMaps: true, pictometry: false,
    measureDistance: true, measureArea: true, whatsHere: true, propertyReport: false, mailingLabels: false,
    hotkeys: true, longPress: true, propertyReportLabel: '', mailingLabelsLabel: '', measureUnits: 'feet',
    importedSystems: [], customAlways: [], customFeature: [], dataActions: false
  }
  const text = (f) => JSON.stringify(buildHelpSections(makeT(msgs), f))
  assert.ok(!/elevation/i.test(text({ ...base, elevation: false })))
  const on = text({ ...base, elevation: true })
  assert.ok(on.includes(msgs.helpMenuElevation))
  assert.ok(on.includes(msgs.helpTroubleElevation))
  assert.match(msgs.helpMenuElevation, /not for survey/)
})

test('no em dashes in the new text', () => {
  const rt = loadTs('runtime/translations/default.ts').default
  const st = loadTs('setting/translations/default.ts').default
  for (const [k, v] of Object.entries({ ...rt, ...st })) {
    if (/elevation|unitFtShort|unitMShort/i.test(k)) assert.doesNotMatch(String(v), /\u2014/, k)
  }
})
