/**
 * Data actions in the right-click menu.
 *
 * Experience Builder widgets publish "data actions" (View in table, Export,
 * Generate report, Set as Near Me location and so on). With the Data actions
 * setting on, the menu asks the framework which actions accept the feature
 * under the pointer and lists them, so a new widget's action shows up with no
 * Right Click configuration.
 *
 * Pure helpers only: no Experience Builder or Maps SDK imports, so this file is
 * unit tested with the node --test loader (tests/dataActions.test.cjs).
 */

/** Saved in the widget config. Everything is off unless `enabled` is exactly true. */
export interface DataActionsConfig {
  enabled?: boolean
  /** Most rows the menu shows. Default 6, kept between 1 and 20. */
  maxRows?: number
}

export const DEFAULT_MAX_DATA_ACTION_ROWS = 6
export const DATA_ACTION_PREFIX = 'data-action:'

/** The feature is off for any value but true, so apps saved before the setting existed are unchanged. */
export function dataActionsEnabled (cfg: DataActionsConfig | null | undefined): boolean {
  return !!cfg && cfg.enabled === true
}

export function dataActionMaxRows (cfg: DataActionsConfig | null | undefined): number {
  const n = Math.round(Number(cfg?.maxRows))
  if (!isFinite(n) || n < 1) return DEFAULT_MAX_DATA_ACTION_ROWS
  return Math.min(n, 20)
}

/** The parts of a framework DataAction this file reads. */
export interface ActionLike {
  id: string
  name?: string
  label?: string
  index?: number
  widgetId?: string
}

export interface DataActionRow<A extends ActionLike = ActionLike> {
  /** Menu action string: DATA_ACTION_PREFIX + position in the list. */
  action: string
  label: string
  dataAction: A
}

/**
 * Turn the framework's answer ({ groupName: DataAction[] }) into menu rows.
 * - an action with no label is dropped (nothing to show);
 * - an action this widget provides itself is dropped;
 * - the same action id is listed once;
 * - order is the framework's own (index, then the order received), so the menu matches other widgets;
 * - the list is cut at `maxRows`, and `more` says how many were left out.
 */
export function buildDataActionRows<A extends ActionLike> (
  groups: { [key: string]: A[] } | null | undefined,
  ownWidgetId: string,
  maxRows: number
): { rows: Array<DataActionRow<A>>, more: number } {
  const flat: Array<{ a: A, order: number }> = []
  const seen = new Set<string>()
  let order = 0
  for (const key of Object.keys(groups || {})) {
    const list = (groups as any)[key]
    if (!Array.isArray(list)) continue
    for (const a of list) {
      order++
      if (!a || typeof a.id !== 'string' || seen.has(a.id)) continue
      const label = typeof a.label === 'string' ? a.label.trim() : ''
      if (!label) continue
      if (a.widgetId && a.widgetId === ownWidgetId) continue
      seen.add(a.id)
      flat.push({ a, order })
    }
  }
  flat.sort((x, y) => {
    const xi = typeof x.a.index === 'number' ? x.a.index : Number.MAX_SAFE_INTEGER
    const yi = typeof y.a.index === 'number' ? y.a.index : Number.MAX_SAFE_INTEGER
    return (xi - yi) || (x.order - y.order)
  })
  const limit = Math.max(1, Math.round(maxRows) || DEFAULT_MAX_DATA_ACTION_ROWS)
  const rows = flat.slice(0, limit).map((x, i) => ({
    action: DATA_ACTION_PREFIX + i,
    label: String(x.a.label).trim(),
    dataAction: x.a
  }))
  return { rows, more: Math.max(0, flat.length - rows.length) }
}

/** Position encoded in a menu action string, or -1 when the string is not a data action row. */
export function parseDataActionIndex (action: string): number {
  if (typeof action !== 'string' || action.indexOf(DATA_ACTION_PREFIX) !== 0) return -1
  const rest = action.slice(DATA_ACTION_PREFIX.length)
  if (!/^\d+$/.test(rest)) return -1
  return Number(rest)
}
