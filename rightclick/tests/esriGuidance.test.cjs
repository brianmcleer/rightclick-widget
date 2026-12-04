'use strict'
// Esri check (WIDGETHANDOFF Section 22, December 2026): the map component
// helpers, and source rules for the Maps SDK 5.2 replacements.
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs, readText } = require('./helpers/load.cjs')

const mc = loadTs('runtime/lib/mapComponent.ts')
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
const widget = code(readText('src/runtime/widget.tsx'))
const setting = code(readText('src/setting/setting.tsx'))

// ── helpers ──────────────────────────────────────────────────────────────────

test('openMapPopup uses the map component when there is one', async () => {
  const calls = []
  const jmv = { mapComponent: { openPopup: (o) => { calls.push(['component', o]); return Promise.resolve() } } }
  const view = { openPopup: (o) => { calls.push(['view', o]) } }
  mc.openMapPopup(jmv, view, { title: 'x' })
  assert.deepEqual(calls, [['component', { title: 'x' }]])
})

test('openMapPopup falls back to the view only without a component', () => {
  const calls = []
  mc.openMapPopup({}, { openPopup: (o) => { calls.push(o) } }, { title: 'y' })
  assert.deepEqual(calls, [{ title: 'y' }])
})

test('openMapPopup never throws, even when the popup rejects', async () => {
  const jmv = { mapComponent: { openPopup: () => Promise.reject(new Error('no')) } }
  assert.doesNotThrow(() => mc.openMapPopup(jmv, null, {}))
  await new Promise((r) => setTimeout(r, 0))
})

test('isMapPopupOpen reads the popup component when the app uses it', () => {
  assert.equal(mc.isMapPopupOpen({ mapComponent: { popupElement: { open: true } } }, null), true)
  assert.equal(mc.isMapPopupOpen({ mapComponent: { popupElement: { open: false }, popup: { visible: true } } }, null), false)
})

test('isMapPopupOpen falls back to the classic popup, and an uncreated popup reads as closed', () => {
  assert.equal(mc.isMapPopupOpen({ mapComponent: { popupElement: null, popup: { visible: true } } }, null), true)
  assert.equal(mc.isMapPopupOpen(null, { popup: { visible: true } }), true)
  assert.equal(mc.isMapPopupOpen(null, { popup: undefined }), false)
  assert.equal(mc.isMapPopupOpen(null, null), false)
})

function fakeEl () {
  const el = { attrs: {}, removed: false, setAttribute (k, v) { this.attrs[k] = v }, remove () { this.removed = true } }
  return el
}

test('addToMapCorner puts the panel in the map component slot and takes it out again', () => {
  const children = []
  const jmv = { mapComponent: { appendChild: (e) => children.push(e) } }
  const uiCalls = []
  const view = { ui: { add: () => uiCalls.push('add'), remove: () => uiCalls.push('remove') } }
  const el = fakeEl()
  const undo = mc.addToMapCorner(jmv, view, el, 'top-right')
  assert.equal(el.attrs.slot, 'top-right')
  assert.equal(children[0], el)
  assert.deepEqual(uiCalls, [], 'view.ui is not used when there is a component')
  undo()
  assert.equal(el.removed, true)
})

test('addToMapCorner uses view.ui only when there is no component', () => {
  const uiCalls = []
  const view = { ui: { add: (e, p) => uiCalls.push(['add', p]), remove: () => uiCalls.push(['remove']) } }
  const undo = mc.addToMapCorner(null, view, fakeEl(), 'top-right')
  undo()
  assert.deepEqual(uiCalls, [['add', 'top-right'], ['remove']])
})

test('isAbortError recognises a cancelled request only', () => {
  assert.equal(mc.isAbortError({ name: 'AbortError' }), true)
  assert.equal(mc.isAbortError(new Error('x')), false)
  assert.equal(mc.isAbortError(null), false)
})

test('prefersReducedMotion is false outside a browser and does not throw', () => {
  assert.equal(mc.prefersReducedMotion(), false)
})

// ── source rules ─────────────────────────────────────────────────────────────

test('no Core API widgets are imported', () => {
  assert.doesNotMatch(widget + setting, /['"]esri\/widgets\//)
})

test('popups open through the map component helper, not view.openPopup or view.popup', () => {
  assert.doesNotMatch(widget, /mapView as any\)\.openPopup\(/)
  assert.doesNotMatch(widget, /\.popup\?\.visible/)
})

test('measurement panels are not added with view.ui directly', () => {
  assert.doesNotMatch(widget, /mapView\.ui\.(add|remove)\(/)
})

test('projection uses the Maps SDK 5.2 names when the SDK has them', () => {
  assert.doesNotMatch(widget, /projectOperator\.execute\(/)
  assert.match(widget, /projectExecute/)
})

test('geometryEngine is only a fallback after the geometry operators', () => {
  const ops = widget.indexOf("'esri/geometry/operators/geodeticLengthOperator'")
  const ge = widget.indexOf("'esri/geometry/geometryEngine'")
  assert.ok(ops > 0 && ge > ops, 'operators are loaded before geometryEngine')
  assert.match(widget, /geodeticLengthExecute/)
})

test('configured REST layers are requested with esriRequest (signed-in token), not fetch', () => {
  assert.doesNotMatch(widget, /fetch\(\s*`\$\{(layer\.url|queryUrl)\}/)
  assert.doesNotMatch(setting, /fetch\(\s*serviceUrl\s*\)/)
  assert.match(widget, /esriRequest\(queryUrl/)
})

test('What\'s Here layer queries carry a cancel signal', () => {
  assert.match(widget, /queryFeatures\(q, \{ signal \}\)/)
  assert.match(widget, /runWhatsHereQuery\(mapPoint, whController\.signal\)/)
})

test('map moves respect reduced motion', () => {
  assert.doesNotMatch(widget, /animate: true/)
  assert.match(widget, /prefers-reduced-motion: reduce/)
})

test('measurement labels on the map are translated', () => {
  assert.doesNotMatch(widget, /`Total: \$\{/)
  assert.doesNotMatch(widget, /`Area: \$\{/)
})

test('no __esri types outside the ambient declaration block', () => {
  const after = widget.slice(widget.indexOf('const projectIsLoaded'))
  assert.doesNotMatch(after, /__esri\./)
  assert.doesNotMatch(setting, /__esri\./)
})

// ── feature labels in Esri's order ───────────────────────────────────────────

const fl = loadTs('runtime/lib/featureLabel.ts')

test('label fields follow Esri: table template column, labeling field, displayField', () => {
  const layer = {
    attributeTableTemplate: { elements: [{ type: 'group' }, { type: 'field', fieldName: 'SITE_ADDR' }] },
    labelingInfo: [{ labelExpressionInfo: { expression: '$feature.STREET' } }],
    displayField: 'PARCEL_NUM'
  }
  assert.deepEqual(fl.labelFieldCandidates(layer), ['SITE_ADDR', 'STREET', 'PARCEL_NUM'])
})

test('labeling field is read from $feature["X"] and legacy [X], and an expression is skipped', () => {
  assert.deepEqual(fl.labelFieldCandidates({ labelingInfo: [{ labelExpressionInfo: { expression: '$feature["Owner Name"]' } }] }), ['Owner Name'])
  assert.deepEqual(fl.labelFieldCandidates({ labelingInfo: [{ labelExpression: '[NAME]' }] }), ['NAME'])
  assert.deepEqual(fl.labelFieldCandidates({ labelingInfo: [{ labelExpressionInfo: { expression: 'Upper($feature.NAME)' } }] }), [])
})

test('empty and duplicate label fields are dropped; a layer with none gives none', () => {
  assert.deepEqual(fl.labelFieldCandidates({ displayField: 'NAME', labelingInfo: [{ labelExpression: '[NAME]' }] }), ['NAME'])
  assert.deepEqual(fl.labelFieldCandidates({ displayField: '' }), [])
  assert.deepEqual(fl.labelFieldCandidates(null), [])
})

test('attribute values match the field name exactly, then without case', () => {
  assert.equal(fl.attributeValue({ Name: 'a', NAME: 'b' }, 'NAME'), 'b')
  assert.equal(fl.attributeValue({ name: 'a' }, 'NAME'), 'a')
  assert.equal(fl.attributeValue({}, 'NAME'), undefined)
})

// ── 2.4.3 follow-ups ─────────────────────────────────────────────────────────

const fs = require('node:fs')
const path = require('node:path')
const lw = loadTs('runtime/lib/layerWalk.ts')

test('the order-by setting passes only plain field names with ASC or DESC', () => {
  assert.equal(lw.safeOrderBy('NAME'), 'NAME')
  assert.equal(lw.safeOrderBy('ZONE desc,NAME'), 'ZONE desc, NAME')
  assert.equal(lw.safeOrderBy('  '), '')
  assert.equal(lw.safeOrderBy(undefined), '')
  assert.equal(lw.safeOrderBy("NAME; DROP TABLE x"), '')
  assert.equal(lw.safeOrderBy('NAME) OR (1=1'), '')
  assert.equal(lw.safeOrderBy("NAME'--"), '')
})

test('buildPointQuery leaves an unsafe order-by out of the query', () => {
  const layer = { createQuery: () => ({ where: '1=1' }) }
  assert.deepEqual(lw.buildPointQuery(layer, { point: {}, orderBy: 'ZONE DESC, NAME' }).orderByFields, ['ZONE DESC', 'NAME'])
  assert.equal(lw.buildPointQuery(layer, { point: {}, orderBy: 'NAME; DROP' }).orderByFields, undefined)
})

test('the Menu key and Shift+F10 open the menu; F10 alone does not', () => {
  assert.equal(mc.isContextMenuKey('ContextMenu', false), true)
  assert.equal(mc.isContextMenuKey('F10', true), true)
  assert.equal(mc.isContextMenuKey('F10', false), false)
  assert.equal(mc.isContextMenuKey('Enter', true), false)
})

test('map moves carry a cancel signal, and a new move cancels the last', () => {
  assert.match(widget, /signal: nextZoomSignal\(\)/)
  // Zoom to goes through one helper that passes opts (with the signal).
  assert.equal((widget.match(/\.goTo\([^;]*?opts\)/g) || []).length, 1)
  assert.match(widget, /goTo\(target, opts\)/)
})

test('measure components are linked to the map component with referenceElement', () => {
  assert.match(widget, /element\.referenceElement = mapComponent/)
})

test('the map opens the menu from the keyboard', () => {
  assert.match(widget, /mapView\.on\('key-down'/)
})

test('every runtime language has the measure labels and the keyboard help line', () => {
  const dir = path.join(__dirname, '..', 'src', 'runtime', 'translations')
  const missing = []
  for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8')
    for (const k of ['areaValue', 'totalValue', 'perimeterValue', 'helpKeys4']) {
      if (!new RegExp('\\n\\s*' + k + ': "').test(src)) missing.push(`${f}:${k}`)
    }
  }
  assert.deepEqual(missing, [])
})
