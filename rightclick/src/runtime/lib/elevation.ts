/**
 * Ground elevation in the right-click menu.
 *
 * With the setting on, a right click asks an elevation service (a tiled
 * elevation image service, read with ElevationLayer.queryElevation in
 * widget.tsx) for the height of the ground at the clicked spot and shows it
 * under the address, in feet, meters or both.
 *
 * Pure helpers only: no Experience Builder or Maps SDK imports, so this file is
 * unit tested with the node --test loader (tests/elevation.test.cjs).
 */

/** Saved in the widget config. Off unless `enabled` is exactly true. */
export interface ElevationConfig {
  enabled?: boolean
  /** Elevation image service (.../ImageServer). Empty means Esri's world elevation service. */
  url?: string
  /** How the height is shown. Default feet. */
  units?: ElevationUnits
  /**
   * Which rows "More elevation formats" offers: any of 'ft', 'm', 'ftin',
   * 'both', 'xyz'. Missing means all of them; an empty list hides the row.
   */
  formats?: string[]
}

/** Every format, in menu order. */
export const ELEVATION_FORMAT_KEYS = ['ft', 'm', 'ftin', 'both', 'xyz'] as const
export type ElevationFormatKey = typeof ELEVATION_FORMAT_KEYS[number]

/**
 * The formats the menu offers, in menu order. No list saved means all of
 * them, so apps saved before the setting existed are unchanged. Unknown names
 * are ignored.
 */
export function elevationFormatKeys (cfg: ElevationConfig | null | undefined): ElevationFormatKey[] {
  const saved = cfg?.formats
  if (!Array.isArray(saved) && !(saved && typeof (saved as any).indexOf === 'function')) return [...ELEVATION_FORMAT_KEYS]
  return ELEVATION_FORMAT_KEYS.filter(k => (saved as any).indexOf(k) >= 0)
}

export type ElevationUnits = 'feet' | 'meters' | 'both'

/** Esri's public world terrain service, used when no service is entered. */
export const WORLD_ELEVATION_URL = 'https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer'

export const FEET_PER_METER = 3.28084

/** The feature is off for any value but true, so apps saved before the setting existed are unchanged. */
export function elevationEnabled (cfg: ElevationConfig | null | undefined): boolean {
  return !!cfg && cfg.enabled === true
}

export function elevationUnits (cfg: ElevationConfig | null | undefined): ElevationUnits {
  const u = cfg?.units
  return u === 'meters' || u === 'both' ? u : 'feet'
}

export type ElevationUrlCheck =
  | { ok: true, url: string, world: boolean }
  | { ok: false, reason: 'notHttps' | 'notImageService' }

/**
 * Check the service address the author typed.
 * - empty: Esri's world service is used, and the settings say so;
 * - otherwise it must be an https address ending in /ImageServer (a trailing
 *   slash or ?query is allowed and dropped). Anything else is reported in the
 *   settings and the runtime shows no elevation. It never quietly falls back
 *   to the world service, which would hide a typo.
 */
export function checkElevationUrl (raw: string | null | undefined): ElevationUrlCheck {
  const text = String(raw ?? '').trim()
  if (!text) return { ok: true, url: WORLD_ELEVATION_URL, world: true }
  const base = text.split(/[?#]/)[0].replace(/\/+$/, '')
  if (!/^https:\/\/[^/\s]+\/\S+$/i.test(base)) return { ok: false, reason: 'notHttps' }
  if (!/\/ImageServer$/i.test(base)) return { ok: false, reason: 'notImageService' }
  return { ok: true, url: base, world: false }
}

/** The service to query, or null when the setting is off or the address is not valid. */
export function elevationServiceUrl (cfg: ElevationConfig | null | undefined): string | null {
  if (!elevationEnabled(cfg)) return null
  const c = checkElevationUrl(cfg?.url)
  return c.ok ? c.url : null
}

/** A real height. Zero is a real height; NaN, null and Infinity are not. */
export function hasHeight (meters: any): meters is number {
  return typeof meters === 'number' && isFinite(meters)
}

export function metersToFeet (meters: number): number {
  return meters * FEET_PER_METER
}

/** One decimal at most: the source is not survey grade. */
const round1 = (n: number): number => Math.round(n * 10) / 10

export interface UnitLabels {
  /** Short label for feet, e.g. "ft". */
  ft: string
  /** Short label for meters, e.g. "m". */
  m: string
}

/**
 * Text for the menu, in the app's locale: "4,586.2 ft", "1,397.8 m" or
 * "4,586.2 ft (1,397.8 m)". Empty when there is no height.
 */
export function formatElevation (meters: any, units: ElevationUnits, labels: UnitLabels, locale?: string): string {
  if (!hasHeight(meters)) return ''
  const fmt = (n: number): string => {
    try {
      return round1(n).toLocaleString(locale || undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
    } catch (e) {
      return round1(n).toFixed(1)
    }
  }
  const ft = `${fmt(metersToFeet(meters))} ${labels.ft}`
  const m = `${fmt(meters)} ${labels.m}`
  if (units === 'meters') return m
  if (units === 'both') return `${ft} (${m})`
  return ft
}

/**
 * Text that is copied: plain number, no thousands separator, so it pastes
 * cleanly into a spreadsheet or a form. "4586.2 ft" or "1397.8 m".
 */
export function elevationCopyText (meters: any, unit: 'feet' | 'meters', labels: UnitLabels): string {
  if (!hasHeight(meters)) return ''
  const n = unit === 'meters' ? meters : metersToFeet(meters)
  return `${round1(n).toFixed(1)} ${unit === 'meters' ? labels.m : labels.ft}`
}

/** The unit the header line and the main Copy Elevation row copy. */
export function primaryCopyUnit (units: ElevationUnits): 'feet' | 'meters' {
  return units === 'meters' ? 'meters' : 'feet'
}

/**
 * Read the height from an ElevationLayer.queryElevation result for one point:
 * the z of the returned point. Anything else is no height (NaN).
 *
 * A point outside the service's coverage comes back with z = 0, not the
 * noDataValue, and its sample info has demResolution -1 (seen on Maps SDK
 * 5.2). So the query asks for returnSampleInfo, and a sample with a negative
 * resolution is no height. That keeps "0.0 ft" from showing outside the data
 * while a real zero inside it still shows.
 */
export function heightFromQueryResult (result: any): number {
  const z = result?.geometry?.z
  if (!hasHeight(z)) return NaN
  const info = Array.isArray(result?.sampleInfo) ? result.sampleInfo[0] : undefined
  if (info && typeof info.demResolution === 'number' && info.demResolution < 0) return NaN
  return z
}

/** One row of the "More elevation formats" list. */
export interface ElevationFormat {
  /** Menu action suffix: 'ft', 'm', 'ftin', 'both' or 'xyz'. */
  key: 'ft' | 'm' | 'ftin' | 'both' | 'xyz'
  /** Text shown under the row, in the app's locale. */
  display: string
  /** Text that is copied: plain numbers. */
  copy: string
}

export interface FormatLabels extends UnitLabels {
  /** Short label for inches, e.g. "in". */
  in: string
}

/** Whole feet and whole inches. 11.6 inches rounds up to the next foot, never "12 in". */
export function feetAndInches (meters: number): { feet: number, inches: number } {
  const totalInches = Math.round(metersToFeet(meters) * 12)
  const sign = totalInches < 0 ? -1 : 1
  const abs = Math.abs(totalInches)
  return { feet: sign * Math.floor(abs / 12), inches: abs % 12 }
}

/**
 * The elevation in every format the menu offers: feet, meters, feet and
 * inches, feet with meters, and the copied coordinates with the height added.
 * `coordinates` is the text Copy Coordinates copies; with none, that row is
 * left out. Empty when there is no height.
 */
export function elevationFormats (meters: any, labels: FormatLabels, locale?: string, coordinates?: string, primary: 'feet' | 'meters' = 'feet'): ElevationFormat[] {
  if (!hasHeight(meters)) return []
  const whole = (n: number): string => {
    try { return n.toLocaleString(locale || undefined, { maximumFractionDigits: 0 }) } catch (e) { return String(n) }
  }
  const fi = feetAndInches(meters)
  const out: ElevationFormat[] = [
    { key: 'ft', display: formatElevation(meters, 'feet', labels, locale), copy: elevationCopyText(meters, 'feet', labels) },
    { key: 'm', display: formatElevation(meters, 'meters', labels, locale), copy: elevationCopyText(meters, 'meters', labels) },
    { key: 'ftin', display: `${whole(fi.feet)} ${labels.ft} ${fi.inches} ${labels.in}`, copy: `${fi.feet} ${labels.ft} ${fi.inches} ${labels.in}` },
    { key: 'both', display: formatElevation(meters, 'both', labels, locale), copy: `${elevationCopyText(meters, 'feet', labels)} (${elevationCopyText(meters, 'meters', labels)})` }
  ]
  const xy = String(coordinates ?? '').trim()
  if (xy) {
    const z = elevationCopyText(meters, primary, labels)
    out.push({ key: 'xyz', display: `${xy}, ${z}`, copy: `${xy}, ${z}` })
  }
  return out
}
