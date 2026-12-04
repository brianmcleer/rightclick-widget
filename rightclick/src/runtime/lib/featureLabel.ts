// Which field names a feature's short label should come from, in the order
// Esri recommends: the first column of the layer's attribute table template,
// then a field its labels use, then its displayField. (The popup title comes
// before all of these; widget.tsx fills it from the popup template.)
// No Esri imports, so it can be tested on its own.

/** First field column of the layer's attribute table template, if any. */
const tableTemplateField = (layer: any): string => {
    try {
        const els = layer?.attributeTableTemplate?.elements
        const list = Array.isArray(els) ? els : (els?.toArray ? els.toArray() : [])
        for (const el of list) {
            if (el && (el.type === 'field' || el.fieldName) && el.fieldName) return String(el.fieldName)
        }
    } catch (e) { /* none */ }
    return ''
}

/** A plain field used by the layer's first label class: $feature.NAME, $feature["NAME"] or [NAME]. */
const labelingField = (layer: any): string => {
    try {
        const info = Array.isArray(layer?.labelingInfo) ? layer.labelingInfo : (layer?.labelingInfo?.toArray ? layer.labelingInfo.toArray() : [])
        for (const lc of info) {
            const expr = String(lc?.labelExpressionInfo?.expression || '').trim()
            let m = /^\$feature\.([A-Za-z_][\w]*)$/.exec(expr) || /^\$feature\[\s*["']([^"']+)["']\s*\]$/.exec(expr)
            if (m) return m[1]
            const legacy = String(lc?.labelExpression || '').trim()
            m = /^\[([A-Za-z_][\w]*)\]$/.exec(legacy)
            if (m) return m[1]
        }
    } catch (e) { /* none */ }
    return ''
}

/**
 * Field names to try for a feature label, after the popup title, in Esri's
 * order: attribute table template, labeling, displayField. Empty and
 * duplicate names are dropped.
 */
export const labelFieldCandidates = (layer: any): string[] => {
    const out: string[] = []
    for (const f of [tableTemplateField(layer), labelingField(layer), String(layer?.displayField || '')]) {
        if (f && !out.includes(f)) out.push(f)
    }
    return out
}

/**
 * The attribute value for a field name, matched exactly first and then
 * without regard to case (services do not always keep the case of names).
 */
export const attributeValue = (attrs: { [k: string]: any }, field: string): any => {
    if (!attrs || !field) return undefined
    if (field in attrs) return attrs[field]
    const lower = field.toLowerCase()
    const key = Object.keys(attrs).find(k => k.toLowerCase() === lower)
    return key === undefined ? undefined : attrs[key]
}
