// Map helpers that go through the Experience Builder map component
// (<arcgis-map>, jimuMapView.mapComponent) first and fall back to the
// MapView only when there is no component. Maps SDK 5.2 deprecates
// view.openPopup(), view.popup and view.ui (DefaultUI) in favor of the
// component's openPopup(), popupElement and slots.
//
// No Esri imports, so the helpers can be tested on their own.

/** The map component behind a JimuMapView, or null on releases without one. */
export const mapComponentOf = (jimuMapView: any): any => {
    try { return jimuMapView?.mapComponent || null } catch (e) { return null }
}

/**
 * Opens the map popup. Uses the component's openPopup() when there is a
 * component, and the view's only when there is not. Never throws.
 */
export const openMapPopup = (jimuMapView: any, view: any, options: any): void => {
    const mc = mapComponentOf(jimuMapView)
    try {
        if (mc && typeof mc.openPopup === 'function') {
            Promise.resolve(mc.openPopup(options)).catch((): void => undefined)
            return
        }
        if (view && typeof view.openPopup === 'function') {
            Promise.resolve(view.openPopup(options)).catch((): void => undefined)
        }
    } catch (e) { /* popup is best-effort */ }
}

/**
 * True while the map popup is showing. The component's popupElement is read
 * when the app uses the popup component; otherwise the classic popup is the
 * one on screen, and its visible flag is the only way to know (on 5.x it is
 * undefined until a popup first opens, so "not created" reads as closed).
 */
export const isMapPopupOpen = (jimuMapView: any, view: any): boolean => {
    const mc = mapComponentOf(jimuMapView)
    try {
        const el = mc?.popupElement
        if (el) return el.open === true
    } catch (e) { /* fall through */ }
    try {
        const popup = mc?.popup ?? view?.popup
        return !!popup?.visible
    } catch (e) {
        return false
    }
}

/**
 * Puts an element in a corner of the map: in the map component's slot when
 * there is a component, in view.ui only when there is not. Returns a
 * function that takes it out again.
 */
export const addToMapCorner = (
    jimuMapView: any,
    view: any,
    el: HTMLElement,
    position: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left'
): (() => void) => {
    const mc = mapComponentOf(jimuMapView)
    if (mc && typeof mc.appendChild === 'function') {
        el.setAttribute('slot', position)
        mc.appendChild(el)
        return () => { try { el.remove() } catch (e) { /* ignore */ } }
    }
    try { view?.ui?.add(el, position) } catch (e) { /* ignore */ }
    return () => {
        try { view?.ui?.remove(el) } catch (e) { /* ignore */ }
        try { el.remove() } catch (e) { /* ignore */ }
    }
}

/** True when the person has asked the system for less motion. */
export const prefersReducedMotion = (): boolean => {
    try {
        return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    } catch (e) {
        return false
    }
}

/** True for the error a cancelled request rejects with. */
export const isAbortError = (e: any): boolean => e?.name === 'AbortError'

/** True for the standard keys that open a context menu: the Menu key, or Shift+F10. */
export const isContextMenuKey = (key: string, shiftKey: boolean): boolean =>
    key === 'ContextMenu' || (key === 'F10' && shiftKey)
