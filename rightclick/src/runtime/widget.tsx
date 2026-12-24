/* eslint-disable eslint-comments/no-unlimited-disable */
/* eslint-disable */
/** @jsx jsx */
import { React, ReactDOM, jsx, css, AllWidgetProps, ReactRedux, MutableStoreManager, getAppStore, appActions, DataActionManager, DataLevel } from 'jimu-core';
import { JimuMapViewComponent, JimuMapView, loadArcGISJSAPIModules } from 'jimu-arcgis';
import { CalciteIcon } from 'calcite-components';
import { useTokens } from './theme';
import { Button } from 'jimu-ui';
import { beacon } from '../shared/beacon';
import type { BeaconHandle } from '../shared/beacon';
import HelpPopup from './components/HelpPopup';
import { TextInputDialog, MailingLabelsBufferDialog } from './components/Dialogs';
import { buildHelpSections, HelpFeatures } from './helpSections';
import { collectQueryableLayers, buildPointQuery, layerSetSignature, makeSelectionFilter, itemsOf, QueryableLayerEntry, safeOrderBy } from './lib/layerWalk';
import { labelFieldCandidates, attributeValue } from './lib/featureLabel';
import { elevationEnabled, elevationServiceUrl, elevationUnits, hasHeight, heightFromQueryResult, formatElevation, elevationCopyText, primaryCopyUnit, elevationFormats, elevationFormatKeys } from './lib/elevation';
import { dataActionsEnabled, dataActionMaxRows, buildDataActionRows, parseDataActionIndex, DataActionRow } from './lib/dataActions';
import { mapComponentOf, openMapPopup, isMapPopupOpen, addToMapCorner, prefersReducedMotion, isAbortError, isContextMenuKey } from './lib/mapComponent';
import type { EsriPoint, EsriMapView, EsriGeometry, EsriPolyline, EsriSpatialReference, EsriGraphic, EsriWatchHandle } from './lib/esriTypes';
import defaultMessages from './translations/default';
// Registers the Maps SDK map components (<arcgis-distance-measurement-2d>,
// <arcgis-area-measurement-2d>) through Experience Builder's shared bundle.
// Nothing is bundled here.
import 'arcgis-map-components';

// Hoisted Esri module imports (JS API 5.x ESM pattern). Modules used on every
// right-click or routinely throughout the widget are imported statically here
// so they're tree-shaken into the bundle and don't pay a lazy-load cost on
// each invocation. Heavy / rarely-used modules (length/area math) are loaded
// lazily at their call sites via loadArcGISJSAPIModules so they don't bloat
// the initial widget bundle.
import Point from 'esri/geometry/Point';
import SpatialReference from 'esri/geometry/SpatialReference';
import * as projectOperator from 'esri/geometry/operators/projectOperator';
import * as geometryJsonUtils from 'esri/geometry/support/jsonUtils';
import * as locator from 'esri/rest/locator';
import esriRequest from 'esri/request';
import * as reactiveUtils from 'esri/core/reactiveUtils';
import Graphic from 'esri/Graphic';
import TextSymbol from 'esri/symbols/TextSymbol';
import SimpleMarkerSymbol from 'esri/symbols/SimpleMarkerSymbol';

import { IMConfig, FeatureLayerConfig, CoordinateMarker, SimpleMarker, TextGraphic, PopupOverrideConfig, ArcadeExpressionInfo, WhatsHereHighlightConfig, CustomActionConfig, ImportedCoordinateSystem, computeLayerSelectionKey, customActionMatchesLayer, parseWktInfo, normalizeWkt } from '../config';
import { __locale, __setIntl, __t, __tc } from './i18n-t'

// Ambient declarations for the `__esri` global namespace. Esri's TypeScript
// definitions normally expose this globally via @types/arcgis-js-api, but
// some Experience Builder build configurations don't have that on the
// type-resolution path. Declaring the few members we reference as `any`
// here is enough to satisfy the type checker without changing runtime
// behaviour. All values that come through these types are real Esri
// objects at runtime; we just lose IDE autocomplete inside this file.
declare global {
    // eslint-disable-next-line @typescript-eslint/no-namespace
    namespace __esri {
        // Declared as interfaces (not type aliases) so they MERGE with the
        // real @arcgis/core global __esri declarations when those are on
        // the type-resolution path (EB 1.21 / JS API 5.x), instead of
        // colliding as duplicate identifiers. On builds where the real
        // types are absent (some EB 1.20 configurations), these stand
        // alone and keep the annotations compiling. The index signature
        // makes every member access legal either way.
        /* eslint-disable @typescript-eslint/no-empty-interface */
        interface MapView { [key: string]: any }
        interface SceneView { [key: string]: any }
        interface Point { [key: string]: any }
        interface Geometry { [key: string]: any }
        interface Polyline { [key: string]: any }
        interface Polygon { [key: string]: any }
        interface Multipoint { [key: string]: any }
        interface Extent { [key: string]: any }
        interface SpatialReference { [key: string]: any }
        interface Graphic { [key: string]: any }
        interface GraphicsLayer { [key: string]: any }
        interface WatchHandle { [key: string]: any }
        interface Measurement { [key: string]: any }
        interface Popup { [key: string]: any }
        interface PopupTemplate { [key: string]: any }
        interface Symbol { [key: string]: any }
        interface SimpleMarkerSymbol { [key: string]: any }
        interface SimpleLineSymbol { [key: string]: any }
        interface SimpleFillSymbol { [key: string]: any }
        interface TextSymbol { [key: string]: any }
        interface FeatureLayer { [key: string]: any }
        interface MapImageLayer { [key: string]: any }
        interface GroupLayer { [key: string]: any }
        interface Sublayer { [key: string]: any }
        interface Layer { [key: string]: any }
        interface Field { [key: string]: any }
        /* eslint-enable @typescript-eslint/no-empty-interface */
    }
}

// Module-level cache for projectOperator.load(). The operator is a process
// singleton — once loaded, isLoaded() returns true forever. We still cache the
// in-flight promise so concurrent right-clicks don't trigger duplicate loads,
// and we null it on rejection so a transient CSP/WASM failure (common in local
// dev) doesn't permanently disable projection for the session.
// Maps SDK 5.2 renamed the operator functions (projectLoad, projectIsLoaded,
// projectExecute) and deprecated load / isLoaded / execute. Use the new
// names when the SDK has them and the old ones on earlier releases.
const projectIsLoaded = (): boolean => {
    const f = (projectOperator as any).projectIsLoaded || (projectOperator as any).isLoaded;
    return typeof f === 'function' ? !!f() : false;
};
const projectLoad = (): Promise<void> => {
    const f = (projectOperator as any).projectLoad || (projectOperator as any).load;
    return Promise.resolve(f());
};
const projectExecute = (geometry: any, outSR: any): any => {
    const f = (projectOperator as any).projectExecute || (projectOperator as any).execute;
    return f(geometry, outSR);
};
let _projectOperatorReady: Promise<void> | null = null;
const ensureProjectOperator = (): Promise<void> => {
    if (projectIsLoaded()) return Promise.resolve();
    if (!_projectOperatorReady) {
        _projectOperatorReady = projectLoad().catch((err: unknown) => {
            _projectOperatorReady = null; // allow retry on next call
            throw err;
        });
    }
    return _projectOperatorReady;
};

// Lazy-load the Arcade module. Arcade is only needed when a popup override
// with expressionInfos fires, so it doesn't belong in the initial widget
// bundle. Cached at module scope so concurrent calls share one load.
// Loaded through jimu-arcgis loadArcGISJSAPIModules, which works under both
// the AMD loader (EB 1.20 / JS API 4.x) and the ESM build (EB 1.21 /
// JS API 5.x) where window.require may not exist.
let _arcadeModulePromise: Promise<any> | null = null;
const loadArcadeModule = (): Promise<any> => {
    if (!_arcadeModulePromise) {
        _arcadeModulePromise = loadArcGISJSAPIModules(['esri/arcade'])
            .then((mods: any[]) => mods[0])
            .catch((err: any) => {
                _arcadeModulePromise = null; // allow retry next click
                throw err;
            });
    }
    return _arcadeModulePromise;
};

// Length / area math for the measurement label overlays, from the geometry
// operators. geometryEngine has been deprecated since Maps SDK 4.32, and SDK
// 5.2 renamed each operator's functions (geodeticLengthExecute and so on), so
// the new name is used when the SDK has it and the old one otherwise.
// geometryEngine is only a last resort for a build without the operators.
// Cached at module scope.
const opFn = (op: any, newName: string, oldName: string): any =>
    (op && typeof op[newName] === 'function') ? op[newName].bind(op) : (op && typeof op[oldName] === 'function' ? op[oldName].bind(op) : null);
let _lengthAreaMathPromise: Promise<any> | null = null;
const loadLengthAreaMath = (): Promise<any> => {
    if (_lengthAreaMathPromise) return _lengthAreaMathPromise;
    _lengthAreaMathPromise = (async () => {
        try {
            const [geodeticLengthOperator, lengthOperator, geodeticAreaOperator, areaOperator] =
                await loadArcGISJSAPIModules([
                    'esri/geometry/operators/geodeticLengthOperator',
                    'esri/geometry/operators/lengthOperator',
                    'esri/geometry/operators/geodeticAreaOperator',
                    'esri/geometry/operators/areaOperator'
                ]);
            // The geodetic operators need their projection engine loaded first.
            for (const [op, pre] of [[geodeticLengthOperator, 'geodeticLength'], [geodeticAreaOperator, 'geodeticArea']] as Array<[any, string]>) {
                try {
                    const isLoaded = opFn(op, `${pre}IsLoaded`, 'isLoaded');
                    const load = opFn(op, `${pre}Load`, 'load');
                    if (load && isLoaded && !isLoaded()) await load();
                } catch (e) { /* the planar fallback below still works */ }
            }
            const geodesicLength = opFn(geodeticLengthOperator, 'geodeticLengthExecute', 'execute');
            const planarLength = opFn(lengthOperator, 'lengthExecute', 'execute');
            const geodesicArea = opFn(geodeticAreaOperator, 'geodeticAreaExecute', 'execute');
            const planarArea = opFn(areaOperator, 'areaExecute', 'execute');
            if (geodesicLength && planarLength && geodesicArea && planarArea) {
                return {
                    geodesicLength: (g: any, unit: any) => geodesicLength(g, { unit }),
                    planarLength: (g: any, unit: any) => planarLength(g, { unit }),
                    geodesicArea: (g: any, unit: any) => geodesicArea(g, { unit }),
                    planarArea: (g: any, unit: any) => planarArea(g, { unit })
                };
            }
        } catch (e) {
            // Operators missing from this build. Fall through to geometryEngine.
        }
        const [ge] = await loadArcGISJSAPIModules(['esri/geometry/geometryEngine']);
        return ge;
    })().catch((err) => {
        _lengthAreaMathPromise = null; // allow retry
        throw err;
    });
    return _lengthAreaMathPromise;
};

// One feature found under the right-click point, for custom actions.
interface HitFeature {
    layerTitle: string;
    /** Ancestor titles plus the layer's own, "Group / Service / Layer", so a match on a parent's title covers its children. */
    layerPath: string;
    layerUrl: string;
    mapLayer: any;
    attributes: Record<string, any>;
    geometry: any;
    objectId: string | number | null;
}

interface State {
    contextMenu: {
        visible: boolean;
        x: number;
        y: number;
        mapPoint?: EsriPoint;
        coordinateLabel?: string;
        projectedLatLon?: { lat: number; lon: number };
        // Reverse-geocoded address for the header. undefined = not requested,
        // null = loading, '' = lookup failed, string = address.
        addressText?: string | null;
        // Ground elevation at the point, in meters. undefined = setting off,
        // null = lookup in flight, NaN = no height here (outside the
        // service's coverage, or the service did not answer), number = height.
        elevationMeters?: number | null;
        // Pre-computed alternate coordinate strings for the "More formats"
        // submenu. Computed at menu-open time so copying stays synchronous
        // (clipboard access requires an unbroken user-gesture chain).
        coordAlternates?: {
            dd?: string;
            dms?: string;
            native?: string;
            utm?: string;
            custom?: string;
            geojson?: string;
        };
        copyFormatsExpanded?: boolean;
        // The "More elevation formats" list is open.
        elevationFormatsExpanded?: boolean;
        // Coordinates in each imported coordinate system (copySettings.
        // importedSystems), keyed by system id. undefined = none configured,
        // null = projection in flight (rows show "Calculating..." so their
        // arrival never renumbers the rows below), object = resolved. A
        // system that cannot be projected (definition rejected, point
        // outside its area) has no entry and its row is dropped.
        importedCoords?: { [id: string]: string } | null;
        // Features found under the pointer for feature-scoped custom actions.
        // undefined = not requested (no feature-scoped action enabled),
        // null = query in flight, array = resolved (possibly empty).
        hitFeatures?: HitFeature[] | null;
        // Data action rows for the first feature under the pointer (Data
        // actions setting). undefined = setting off or nothing to offer.
        dataActions?: { rows: Array<{ action: string; label: string }>; more: number; hint: string };
    };
    showingContextMenu: boolean;
    isMeasuring: boolean;
    // Handle of the open measurement panel (see createMeasurePanel); null when closed.
    measurementWidget: { destroy: () => void } | null;
    isMeasuringArea: boolean;
    areaMeasurementWidget: { destroy: () => void } | null;
    layerFieldMetadata: { [layerUrl: string]: { [fieldName: string]: { alias: string; type: string } } };
    // Coordinate plotting state
    coordinateMarkers: CoordinateMarker[];
    nextMarkerNumber: number;
    plotModeActive: boolean;
    // Simple marker state
    simpleMarkers: SimpleMarker[];
    // Text graphics state
    textGraphics: TextGraphic[];
    showTextDialog: boolean;
    pendingTextLocation: EsriPoint | null;
    // Mailing Labels buffer-choice dialog state.
    // mailingLabelsBufferEnabled drives a checkbox inside the dialog — when on,
    // the user provides a distance and unit; when off, no buffer is applied.
    showMailingLabelsBufferDialog: boolean;
    pendingMailingLabelsLocation: EsriPoint | null;
    mailingLabelsBufferEnabled: boolean;
    mailingLabelsBufferDistance: string;
    mailingLabelsBufferUnit: 'feet' | 'meters' | 'kilometers' | 'miles';
    mailingLabelsBufferError: string;
    // Accessibility state
    announceMessage: string;
    focusedMenuIndex: number;
}

// ── Theme palette for UI built outside React ────────────────────────────────
// The What's Here popup and the measurement panels are plain HTML handed to
// the Maps SDK, so they cannot call the useTokens() hook. The widget copies
// the current theme tokens in here on every render (syncRcPalette) and the
// HTML and CSS builders below read them, so this UI follows the app's theme
// like the context menu does. The defaults match theme.ts and only apply
// before the first render.
const rcPalette = {
    primary: '#0079c1',
    primaryText: '#ffffff',
    surface: '#ffffff',
    background: '#f7f8fa',
    text: '#1b1f24',
    textSecondary: '#5a6572',
    divider: '#e1e5e9',
    danger: '#d64545',
    infoBg: '#f4f8fb',
    radius: '4px',
    radiusLg: '8px',
    shadowHover: '0 6px 16px rgba(0,0,0,0.14)'
};
const syncRcPalette = (tokens: { [key: string]: string }) => {
    (Object.keys(rcPalette) as Array<keyof typeof rcPalette>).forEach((k) => {
        const v = tokens[k];
        if (typeof v === 'string' && v) rcPalette[k] = v;
    });
};
// `percent` of `color` over `base`, for hover fills and focus rings.
const rcMix = (color: string, percent: number, base: string): string =>
    `color-mix(in srgb, ${color} ${percent}%, ${base})`;

// CSS for the What's Here popup content (master rows, Back / Zoom-to
// buttons, links). This is injected in TWO places:
//   1. document.head, which reaches the popup in EB 1.20 and earlier,
//      where the popup renders in the light DOM of the page.
//   2. Inside the popup root element itself, required in EB 1.21 /
//      JS API 5.x, where popup content renders inside a shadow root
//      that document-level stylesheets cannot penetrate. A <style>
//      element carried inside the content applies wherever the
//      content lands, light DOM or shadow DOM.
// Built on demand from rcPalette so it carries the current theme colors.
const rcWhContentCss = (): string => {
    const c = rcPalette;
    const ring = `box-shadow: 0 0 0 2px ${rcMix(c.primary, 35, 'transparent')};`;
    const pill = `display: inline-flex; align-items: center; gap: 4px; padding: 5px 10px; background: ${c.surface}; border: 1px solid ${c.primary}; color: ${c.primary}; border-radius: ${c.radius}; cursor: pointer; font-size: 12px; font-weight: 600; font-family: inherit; line-height: 1.2; transition: background 0.15s, color 0.15s; flex-shrink: 0;`;
    return `
.rc-wh-row { display: flex; align-items: center; gap: 8px; padding: 8px 10px; margin-bottom: 4px; border-radius: ${c.radius}; box-sizing: border-box; }
.rc-wh-row--clickable { background: ${c.infoBg}; border: 1px solid ${c.divider}; cursor: pointer; transition: background 0.15s, border-color 0.15s; }
.rc-wh-row--clickable:hover, .rc-wh-row--clickable:focus { background: ${rcMix(c.primary, 18, c.surface)}; border-color: ${c.primary}; outline: none; }
.rc-wh-row--clickable:focus-visible { ${ring} }
.rc-wh-row--disabled { background: ${c.background}; border: 1px solid ${c.divider}; color: ${c.textSecondary}; }
.rc-wh-row__label { flex: 1; color: ${c.primary}; font-weight: 500; }
.rc-wh-row--disabled .rc-wh-row__label { color: ${c.textSecondary}; font-weight: 400; }
.rc-wh-row__chevron { color: ${c.primary}; font-size: 16px; line-height: 1; font-weight: 600; }
.rc-wh-row__hint { font-size: 11px; color: ${c.textSecondary}; font-style: italic; }
.rc-wh-back { ${pill} }
.rc-wh-back:hover, .rc-wh-back:focus { background: ${c.primary}; color: ${c.primaryText}; outline: none; }
.rc-wh-back:focus-visible { ${ring} }
.rc-wh-zoom-to { ${pill} }
.rc-wh-zoom-to:hover, .rc-wh-zoom-to:focus { background: ${c.primary}; color: ${c.primaryText}; outline: none; }
.rc-wh-zoom-to:focus-visible { ${ring} }
.rc-wh-popup-root a { color: ${c.primary}; }
.rc-wh-popup-root a:hover, .rc-wh-popup-root a:focus { color: ${rcMix(c.primary, 75, c.text)}; }
.rc-wh-popup-root { box-sizing: border-box; }
@media (prefers-reduced-motion: reduce) { .rc-wh-row--clickable { transition: none; } }
`.trim();
};

// Apply the What's Here look as INLINE styles plus JS hover handlers.
// This is the belt-and-suspenders path for EB 1.21: it needs no
// stylesheet to reach the content at all, so it works even if the popup
// sanitizes or relocates our embedded <style>. Hover effects that CSS
// pseudo-classes would normally provide are wired as mouseenter/leave
// listeners. Idempotent per element via a dataset flag.
const applyRcWhInlineStyles = (root: HTMLElement) => {
    try {
        const c = rcPalette;
        const mark = (el: HTMLElement): boolean => {
            if (el.dataset.rcStyled) return false;
            el.dataset.rcStyled = '1';
            return true;
        };
        const rowHover = rcMix(c.primary, 18, c.surface);

        root.querySelectorAll<HTMLElement>('.rc-wh-row').forEach((el) => {
            if (!mark(el)) return;
            el.style.cssText += `;display:flex;align-items:center;gap:8px;padding:8px 10px;margin-bottom:4px;border-radius:${c.radius};box-sizing:border-box;`;
            if (el.classList.contains('rc-wh-row--clickable')) {
                el.style.cssText += `;background:${c.infoBg};border:1px solid ${c.divider};cursor:pointer;`;
                el.addEventListener('mouseenter', () => { el.style.background = rowHover; el.style.borderColor = c.primary; });
                el.addEventListener('mouseleave', () => { el.style.background = c.infoBg; el.style.borderColor = c.divider; });
            } else if (el.classList.contains('rc-wh-row--disabled')) {
                el.style.cssText += `;background:${c.background};border:1px solid ${c.divider};color:${c.textSecondary};`;
            }
        });

        root.querySelectorAll<HTMLElement>('.rc-wh-row__label').forEach((el) => {
            if (!mark(el)) return;
            const disabled = !!el.closest('.rc-wh-row--disabled');
            el.style.cssText += `;flex:1;color:${disabled ? c.textSecondary : c.primary};font-weight:${disabled ? '400' : '500'};`;
        });
        root.querySelectorAll<HTMLElement>('.rc-wh-row__chevron').forEach((el) => {
            if (!mark(el)) return;
            el.style.cssText += `;color:${c.primary};font-size:16px;line-height:1;font-weight:600;`;
        });
        root.querySelectorAll<HTMLElement>('.rc-wh-row__hint').forEach((el) => {
            if (!mark(el)) return;
            el.style.cssText += `;font-size:11px;color:${c.textSecondary};font-style:italic;`;
        });

        root.querySelectorAll<HTMLElement>('.rc-wh-back, .rc-wh-zoom-to').forEach((el) => {
            if (!mark(el)) return;
            el.style.cssText += `;display:inline-flex;align-items:center;gap:4px;padding:5px 10px;background:${c.surface};border:1px solid ${c.primary};color:${c.primary};border-radius:${c.radius};cursor:pointer;font-size:12px;font-weight:600;font-family:inherit;line-height:1.2;flex-shrink:0;`;
            el.addEventListener('mouseenter', () => { el.style.background = c.primary; el.style.color = c.primaryText; });
            el.addEventListener('mouseleave', () => { el.style.background = c.surface; el.style.color = c.primary; });
        });

        root.querySelectorAll<HTMLElement>('a').forEach((el) => {
            if (!mark(el)) return;
            el.style.color = c.primary;
        });
    } catch (e) { /* styling is best-effort */ }
};

// Walk to the parent element, crossing shadow DOM boundaries. In JS API
// 5.x (EB 1.21) the popup content is rendered inside a shadow root;
// parentElement returns null at the shadow boundary, so hop out to the
// shadow host and keep climbing.
const rcParentAcrossShadow = (el: HTMLElement | null): HTMLElement | null => {
    if (!el) return null;
    if (el.parentElement) return el.parentElement;
    try {
        const rn = el.getRootNode();
        if (rn && (rn as any).host && rn instanceof ShadowRoot) {
            return rn.host as HTMLElement;
        }
    } catch (e) { /* ignore */ }
    return null;
};

// Close button for the measurement panels. The panel is plain DOM around a
// Maps SDK component, not React, so a jimu-ui Button cannot be rendered into
// it; a Calcite button is
// the same design system and follows the app theme by itself. If Calcite's
// element is not registered, fall back to a plain button with theme colors.
const createMeasureCloseButton = (label: string): HTMLElement => {
    const hasCalcite = typeof customElements !== 'undefined' && !!customElements.get('calcite-button');
    if (hasCalcite) {
        const btn = document.createElement('calcite-button') as HTMLElement;
        btn.setAttribute('appearance', 'outline');
        btn.setAttribute('kind', 'neutral');
        btn.setAttribute('scale', 's');
        btn.setAttribute('width', 'full');
        btn.textContent = label;
        btn.style.cssText = 'flex:1;';
        return btn;
    }
    const c = rcPalette;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.style.cssText = `flex:1;background:${c.surface};color:${c.text};border:1px solid ${c.divider};padding:6px 14px;border-radius:${c.radius};cursor:pointer;font-size:13px;font-weight:500;font-family:inherit;`;
    btn.onmouseenter = () => { btn.style.background = c.background; };
    btn.onmouseleave = () => { btn.style.background = c.surface; };
    return btn;
};

// Panel chrome for the measurement tools: theme surface, border, radius and
// shadow, so the panel matches the context menu in light and dark themes.
const styleMeasurePanel = (panel: HTMLElement, fontFamily: string) => {
    const c = rcPalette;
    // overflow:hidden clips the component's square corners to the radius.
    panel.style.cssText += `;background:${c.surface};color:${c.text};border-radius:${c.radiusLg};box-shadow:${c.shadowHover};border:1px solid ${c.divider};min-width:260px;max-width:320px;box-sizing:border-box;font-family:${fontFamily};overflow:hidden;`;
};

// The measurement tools are the Maps SDK <arcgis-distance-measurement-2d> and
// <arcgis-area-measurement-2d> components. They replace the
// DistanceMeasurement2D / AreaMeasurement2D widget classes, which Esri
// deprecated in SDK 5.0 and scheduled for removal.
type MeasureTag = 'arcgis-distance-measurement-2d' | 'arcgis-area-measurement-2d';

// Resolves once the component's custom element is registered. Rejects after
// 15 seconds so a missing component reports "measure tool failed" instead of
// leaving a menu row that does nothing.
const whenMeasureComponent = (tag: MeasureTag): Promise<void> => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { reject(new Error(`${tag} is not registered`)); }, 15000);
    customElements.whenDefined(tag).then(
        () => { clearTimeout(timer); resolve(); },
        (e) => { clearTimeout(timer); reject(e); }
    );
});

interface MeasurePanel {
    /** Goes into mapView.ui. Holds the component and the Close button. */
    host: HTMLDivElement;
    /** The measurement component. */
    element: any;
    /** Settles when the component has loaded. Never rejects. */
    ready: Promise<void>;
    /** Puts the panel in the top-right corner of the map. */
    mount: () => void;
    /** Removes the panel from the map and destroys the component. */
    destroy: () => void;
}

const createMeasurePanel = (tag: MeasureTag, jimuMapView: any, mapView: any, unitOptions: string[], title: string): MeasurePanel => {
    const host = document.createElement('div');
    host.className = 'rc-measure-panel';
    // Title bar, so the distance and area panels can be told apart when
    // both are open.
    const header = document.createElement('div');
    header.textContent = title;
    header.style.cssText = `padding:10px 12px;font-size:14px;font-weight:600;line-height:1.3;border-bottom:1px solid ${rcPalette.divider};`;
    host.appendChild(header);
    // The component has no padding of its own; without this its unit list
    // and results sit flush against the panel border.
    const body = document.createElement('div');
    body.style.cssText = 'padding:12px 12px 0;';
    host.appendChild(body);
    const element: any = document.createElement(tag);
    // Set before the element is attached. Esri links a component to its map
    // through referenceElement (the <arcgis-map> element); the view is used
    // only on a release without a map component.
    const mapComponent = mapComponentOf(jimuMapView);
    if (mapComponent) element.referenceElement = mapComponent;
    else element.view = mapView;
    // Only these units are offered in the unit dropdown.
    element.unitOptions = unitOptions;
    // The panel gets its own Close button below, and one measurement per
    // menu pick is the widget's behavior, so "New measurement" is hidden.
    element.hideStartButton = true;
    // Fill the panel and let the panel's own themed background show through
    // (the same host styling Esri's Measurement widget applies).
    element.style.display = 'block';
    element.style.width = '100%';
    element.style.setProperty('--calcite-color-foreground-1', 'transparent');
    body.appendChild(element);
    const ready: Promise<void> = (typeof element.componentOnReady === 'function'
        ? Promise.resolve(element.componentOnReady()).then((): void => undefined)
        : Promise.resolve()
    ).catch((): void => undefined);
    let destroyed = false;
    let removeFromMap: (() => void) | null = null;
    // Top right of the map: in the map component's slot when there is one,
    // in view.ui (deprecated since Maps SDK 5.1) only when there is not.
    const mount = () => {
        if (destroyed || removeFromMap) return;
        removeFromMap = addToMapCorner(jimuMapView, mapView, host, 'top-right');
    };
    const destroy = () => {
        if (destroyed) return;
        destroyed = true;
        try { if (removeFromMap) removeFromMap(); } catch (e) { /* ignore */ }
        try { Promise.resolve(element.destroy && element.destroy()).catch((): void => undefined); } catch (e) { /* ignore */ }
        try { host.remove(); } catch (e) { /* ignore */ }
    };
    return { host, element, ready, mount, destroy };
};

/**
 * Suppress the ESRI measurement tool's built-in on-map labels.
 * Each instance is scoped to only the layers added by its specific tool.
 */
const createLabelSuppressor = (mapView: any) => {
    let layerSnapshot: Set<any> = new Set();

    // The measurement components (SDK 5.x) do not add separate text
    // graphics. Their on-map label is a text marker inside a CIM symbol:
    // the distance line carries it ($feature.lengthText) and the area tool
    // adds a label-only graphic ($feature.areaText). Take the text out so
    // only this widget's own labels show. Best-effort: if the SDK changes
    // these internals, the worst case is Esri's label showing beside ours.
    const neutralizeAnalysisLabel = (g: any): void => {
        try {
            const attrs = g?.attributes;
            const sym = g?.symbol;
            if (!attrs || !sym || sym.type !== 'cim') return;
            if ('areaText' in attrs) {
                // Label-only graphic: it draws nothing else, so hide it.
                // Do not clear its symbol: it is a polygon, and a polygon
                // with no symbol is drawn with the SDK default, a solid
                // black fill over the whole measured area.
                g.visible = false;
                return;
            }
            if ('lengthText' in attrs) {
                const data = JSON.parse(JSON.stringify(sym.data));
                const layers = data?.symbol?.symbolLayers;
                if (!Array.isArray(layers)) return;
                const kept = layers.filter((l: any) => l?.type !== 'CIMVectorMarker');
                if (kept.length === layers.length) return;
                data.symbol.symbolLayers = kept;
                delete data.primitiveOverrides;
                g.symbol = new sym.constructor({ data });
            }
        } catch (e) { /* silent */ }
    };

    const isTextGraphic = (g: any): boolean => {
        if (!g?.symbol) return false;
        const t = g.symbol.type || '';
        if (t !== 'text' && t !== 'esriTS') return false;
        // Never suppress our own custom labels - only ESRI's built-in measurement labels
        const ownTypes = [
            'segment-label', 'total-label', 'area-label', 'perimeter-label',
            'coordinate-marker', 'coordinate-text', 'coordinate-label',
            'simple-marker', 'text-graphic', 'measurement-graphic'
        ];
        const attrType = g.attributes?.type;
        const isOwn = ownTypes.includes(attrType);
        if (isOwn) return false;
        return true;
    };

    const snapshotLayers = () => {
        try {
            layerSnapshot = new Set(mapView.map?.allLayers?.items || []);
        } catch (e) { /* silent */ }
    };

    const startSuppression = (): (() => void) => {
        let active = true;
        const restorations: Array<() => void> = [];
        const patchedCollections = new WeakSet<any>();

        const patchCollection = (graphics: any) => {
            if (!graphics || patchedCollections.has(graphics)) return;
            patchedCollections.add(graphics);

            const origAdd = graphics.add?.bind(graphics);
            if (origAdd) {
                graphics.add = (item: any, ...a: any[]) => {
                    if (active && isTextGraphic(item)) return;
                    if (active) neutralizeAnalysisLabel(item);
                    return origAdd(item, ...a);
                };
                restorations.push(() => { graphics.add = origAdd; });
            }
            const origAddMany = graphics.addMany?.bind(graphics);
            if (origAddMany) {
                graphics.addMany = (items: any[], ...a: any[]) => {
                    if (!active) return origAddMany(items, ...a);
                    const f = (items || []).filter((g: any) => !isTextGraphic(g));
                    f.forEach(neutralizeAnalysisLabel);
                    return f.length ? origAddMany(f, ...a) : undefined;
                };
                restorations.push(() => { graphics.addMany = origAddMany; });
            }
            const origPush = graphics.push?.bind(graphics);
            if (origPush) {
                graphics.push = (...items: any[]) => {
                    if (!active) return origPush(...items);
                    const f = items.filter((g: any) => !isTextGraphic(g));
                    f.forEach(neutralizeAnalysisLabel);
                    return f.length ? origPush(...f) : graphics.length;
                };
                restorations.push(() => { graphics.push = origPush; });
            }
            const origSplice = graphics.splice?.bind(graphics);
            if (origSplice) {
                graphics.splice = (start: number, del: number, ...items: any[]) => {
                    if (!active) return origSplice(start, del, ...items);
                    const f = items.filter((g: any) => !isTextGraphic(g));
                    f.forEach(neutralizeAnalysisLabel);
                    return origSplice(start, del, ...f);
                };
                restorations.push(() => { graphics.splice = origSplice; });
            }

            // Scrub any text graphics already present
            try {
                const existing = (graphics.items || []).filter(isTextGraphic);
                if (existing.length > 0) {
                    graphics.removeMany?.(existing) ||
                        existing.forEach((g: any) => graphics.remove?.(g));
                }
                (graphics.items || []).forEach(neutralizeAnalysisLabel);
            } catch (e) { /* silent */ }
        };

        const patchNewLayers = () => {
            try {
                const all = mapView.map?.allLayers?.items || [];
                for (const layer of all) {
                    if (!layerSnapshot.has(layer) && layer.graphics) {
                        patchCollection(layer.graphics);
                    }
                }
            } catch (e) { /* silent */ }
        };

        let afterAddHandle: any = null;
        try {
            afterAddHandle = mapView.map?.allLayers?.on?.('after-add', (evt: any) => {
                if (active && evt.item && !layerSnapshot.has(evt.item) && evt.item.graphics) {
                    patchCollection(evt.item.graphics);
                }
            });
        } catch (e) { /* silent */ }

        patchNewLayers();
        const timers = [0, 50, 100, 200, 500, 1000, 2000].map(d =>
            setTimeout(patchNewLayers, d)
        );

        return () => {
            active = false;
            afterAddHandle?.remove?.();
            timers.forEach(t => clearTimeout(t));
            restorations.forEach(fn => { try { fn(); } catch (e) { /* silent */ } });
            restorations.length = 0;
        };
    };

    return { snapshotLayers, startSuppression };
};

// Menu label for an imported coordinate system: the builder's label, or the
// name inside the WKT when the label was left empty.
const importedSystemLabel = (sys: ImportedCoordinateSystem): string =>
    (sys.label && sys.label.trim()) || parseWktInfo(sys.wkt).name || sys.id;

const Widget = (props: AllWidgetProps<IMConfig>) => {
  __setIntl((props as any).intl)
    // Get theme from Redux store (more reliable than props.theme)
    const storeTheme = ReactRedux.useSelector((state: any) => state?.appStateInBuilder?.theme || state?.appConfig?.theme);

    // Default font stack for Experience Builder
    const DEFAULT_FONT = 'Avenir Next, Avenir, Helvetica Neue, Helvetica, Arial, sans-serif';

    // Get theme font family from Experience Builder theme - try multiple paths
    const getThemeFont = React.useCallback((): string => {
        const theme = (props.theme || storeTheme) as any;

        if (theme) {
            // ExB 1.14+ / theme2 paths (check first for newer versions)
            if (theme.sys?.typography?.body?.fontFamily) return theme.sys.typography.body.fontFamily;
            if (theme.ref?.typeface?.brand) return theme.ref.typeface.brand;

            // ExB 1.x standard paths
            if (theme.typography?.fontFamilyBase) return theme.typography.fontFamilyBase;
            if (theme.body?.fontFamily) return theme.body.fontFamily;
            if (theme.fontFamilyBase) return theme.fontFamilyBase;

            // Shared theme paths
            if (theme.sharedTheme?.body?.fontFamily) return theme.sharedTheme.body.fontFamily;
            if (theme.surfaces?.[0]?.body?.fontFamily) return theme.surfaces[0].body.fontFamily;
            if (theme.header?.fontFamily) return theme.header.fontFamily;
        }

        return DEFAULT_FONT;
    }, [props.theme, storeTheme]);

    const themeFont = getThemeFont() || DEFAULT_FONT;

    // Theme tokens for the menu (colors, radii, shadows follow the Experience's theme).
    const tokens = useTokens();
    // Share them with the HTML built outside React (What's Here popup,
    // measurement panels).
    syncRcPalette(tokens as any);

    // Help guide (handoff Section 10). Strings come from translations/default.ts;
    // {token} placeholders are filled from `values`.
    const t = React.useCallback((id: string, values?: Record<string, string>): string => {
        const __intl: any = (props as any).intl; if (__intl && typeof __intl.formatMessage === "function") { try { return __intl.formatMessage({ id, defaultMessage: (defaultMessages as any)[id] ?? id }, values) } catch (e) { } }
        let msg: string = (defaultMessages as any)[id] ?? id;
        if (values) {
            Object.keys(values).forEach((k) => { msg = msg.split(`{${k}}`).join(values[k]); });
        }
        return msg;
    }, [(props as any).intl]);
    const [helpOpen, setHelpOpen] = React.useState(false);

    const mapWidgetIds = props.config?.useMapWidgetIds || (props as any).useMapWidgetIds;

    const [state, setState] = React.useState<State>({
        contextMenu: { visible: false, x: 0, y: 0 },
        showingContextMenu: false,
        isMeasuring: false,
        measurementWidget: null,
        isMeasuringArea: false,
        areaMeasurementWidget: null,
        layerFieldMetadata: {},
        // Initialize coordinate plotting state
        coordinateMarkers: [],
        nextMarkerNumber: 1,
        plotModeActive: false,
        // Initialize simple marker state
        simpleMarkers: [],
        // Initialize text graphics state
        textGraphics: [],
        showTextDialog: false,
        pendingTextLocation: null,
        // Initialize mailing labels buffer-choice dialog state
        showMailingLabelsBufferDialog: false,
        pendingMailingLabelsLocation: null,
        mailingLabelsBufferEnabled: true,
        mailingLabelsBufferDistance: '100',
        mailingLabelsBufferUnit: 'feet',
        mailingLabelsBufferError: '',
        // Initialize accessibility state
        announceMessage: '',
        focusedMenuIndex: -1
    });

    const mapViewRef = React.useRef<EsriMapView | null>(null);
    // Ordered history of user-placed graphics (coordinate markers, simple
    // markers, text) so "Undo last graphic" can remove the most recent one
    // regardless of type. Cleared by the clear-* actions.
    const graphicHistoryRef = React.useRef<Array<{ kind: 'coord' | 'marker' | 'text'; id: string }>>([]);
    // Identifies the current menu-open so late async results (address,
    // UTM projection) from a previous right-click are discarded.
    const menuOpenTokenRef = React.useRef<number>(0);
    // Cancel searches that a newer right click or What's Here replaces, and
    // anything still running when the widget closes.
    const whatsHereAbortRef = React.useRef<AbortController | null>(null);
    const hitAbortRef = React.useRef<AbortController | null>(null);
    // Ground elevation (off unless turned on in the settings panel). The
    // layer is kept between right clicks so its tiles are reused.
    const elevationAbortRef = React.useRef<AbortController | null>(null);
    const elevationLayerRef = React.useRef<{ url: string; layer: any } | null>(null);
    const elevationUrl = elevationServiceUrl(props.config?.elevation as any);
    const elevationUnitSetting = elevationUnits(props.config?.elevation as any);
    // Which rows More elevation formats offers (all unless the settings narrow it).
    const elevationFormatSetting = elevationFormatKeys(props.config?.elevation as any);
    // Data actions setting (off unless turned on in the settings panel).
    const dataActionsOn = dataActionsEnabled(props.config?.dataActions as any);
    // The DataAction objects and data set behind the rows on the open menu.
    const dataActionRowsRef = React.useRef<{ rows: Array<DataActionRow<any>>; dataSets: any[] } | null>(null);
    // resolveDataActions is declared after the hit lookup that calls it.
    const resolveDataActionsRef = React.useRef<((feature: HitFeature, stillCurrent: () => boolean) => void) | null>(null);
    // Dialog content returned by a data action that needs one (null when none is open).
    const [dataActionElement, setDataActionElement] = React.useState<React.ReactElement | null>(null);
    const zoomAbortRef = React.useRef<AbortController | null>(null);
    // One map move at a time: a new one cancels the move still running.
    const nextZoomSignal = React.useCallback((): AbortSignal => {
        if (zoomAbortRef.current) zoomAbortRef.current.abort();
        const c = new AbortController();
        zoomAbortRef.current = c;
        return c.signal;
    }, []);
    React.useEffect(() => () => {
        try { whatsHereAbortRef.current?.abort(); } catch (_) { /* ignore */ }
        try { hitAbortRef.current?.abort(); } catch (_) { /* ignore */ }
        try { elevationAbortRef.current?.abort(); } catch (_) { /* ignore */ }
        try { zoomAbortRef.current?.abort(); } catch (_) { /* ignore */ }
    }, []);
    const menuRef = React.useRef<HTMLDivElement | null>(null);
    const previousActiveElement = React.useRef<HTMLElement | null>(null);
    const beaconRef = React.useRef<BeaconHandle | null>(null);
    React.useEffect(() => { beaconRef.current = beacon.init(props) }, []);
    // Track event handlers to prevent duplicates
    const handlersAttachedRef = React.useRef<boolean>(false);
    const lastMapViewRef = React.useRef<EsriMapView | null>(null);
    // The JimuMapView behind mapViewRef. Custom actions of type 'select' need
    // it to reach the Experience Builder data source of a map layer.
    const jimuMapViewRef = React.useRef<JimuMapView | null>(null);
    // Holds the current "What's Here" session so master/detail navigation
    // (the click handlers on the popup's clickable rows and the Back button)
    // can re-render without re-running the underlying queries.
    const whatsHereSessionRef = React.useRef<{
        mapPoint: EsriPoint;
        addressText: string;
        results: Array<{ layerName: string; features: any[]; layerUrl: string; popupEnabled: boolean; mapLayer?: any }>;
    } | null>(null);
    // Remembers the user-chosen popup size across master↔detail navigation
    // (and across subsequent right-clicks). Updated by a ResizeObserver on
    // every popup body; applied as an explicit width/height on the next
    // popup body that's built. Null means "use defaults".
    const whatsHerePopupSizeRef = React.useRef<{ width: number | null; height: number | null }>({
        width: null,
        height: null
    });
    // Live highlight graphic drawn over the feature whose detail view is
    // currently open. Set when renderFeature opens; cleared on renderMaster
    // (Back), on next renderFeature (so we don't stack highlights), and when
    // the popup closes entirely.
    const whatsHereHighlightRef = React.useRef<EsriGraphic | null>(null);
    // WatchHandle for `popup.visible` that fires when the user dismisses the
    // popup (X button, click elsewhere, right-click again). Used to clear
    // the highlight graphic so it doesn't outlive the popup. Reassigned on
    // each new What's Here session.
    const whatsHerePopupCloseHandleRef = React.useRef<{ remove: () => void } | null>(null);
    // True while the master "What's Here" list is the active popup view,
    // false once the user has drilled into a feature detail. Used by the
    // hover-to-highlight handlers on master rows: a mouseleave that fires
    // *after* a click has transitioned us to detail must NOT wipe out the
    // detail-view highlight that renderFeature just set.
    const whatsHereMasterIsActiveRef = React.useRef<boolean>(false);

    // Announce message to screen readers
    const announce = React.useCallback((message: string) => {
        setState(prev => ({ ...prev, announceMessage: '' }));
        setTimeout(() => {
            setState(prev => ({ ...prev, announceMessage: message }));
        }, 50);
    }, []);

    // Error message for the user: written to the live region for screen
    // readers and shown in a dialog. Use this instead of a bare alert().
    const notify = React.useCallback((message: string) => {
        announce(message);
        alert(message);
    }, [announce]);

    // Prevent browser context menu
    React.useEffect(() => {
        const root = document.querySelector('.widget-right-click-map');
        const handler = (e: MouseEvent) => {
            if (e.target instanceof Node && root?.contains(e.target)) {
                e.preventDefault();
                e.stopImmediatePropagation();
            }
        };

        document.addEventListener('contextmenu', handler, { capture: true, passive: false });
        return () => {
            document.removeEventListener('contextmenu', handler, { capture: true });
        };
    }, []);

    const hideContextMenu = React.useCallback(() => {
        setState(prevState => ({
            ...prevState,
            showingContextMenu: false,
            contextMenu: { ...prevState.contextMenu, visible: false },
            focusedMenuIndex: -1
        }));
    }, []);

    // Document-level click handler to dismiss context menu
    React.useEffect(() => {
        const handleDocumentClick = (e: MouseEvent) => {
            // If context menu is visible and click is outside the menu, close it
            if (state.contextMenu.visible && menuRef.current) {
                if (!menuRef.current.contains(e.target as Node)) {
                    hideContextMenu();
                }
            }
        };

        // Use mousedown for faster response
        document.addEventListener('mousedown', handleDocumentClick);
        return () => {
            document.removeEventListener('mousedown', handleDocumentClick);
        };
    }, [state.contextMenu.visible, hideContextMenu]);

    // Reset handler tracking on unmount
    React.useEffect(() => {
        return () => {
            handlersAttachedRef.current = false;
            lastMapViewRef.current = null;
        };
    }, []);

    // Load field metadata for all configured layers
    React.useEffect(() => {
        // Cancelled when the layer list changes or the widget closes.
        const controller = new AbortController();
        const loadFieldMetadata = async () => {
            if (!props.config?.featureLayers?.length) return;

            const metadata: { [layerUrl: string]: { [fieldName: string]: { alias: string; type: string } } } = {};

            for (const layer of props.config.featureLayers) {
                if (!layer.url) continue;

                try {
                    // esriRequest, not fetch: it adds the signed-in user's
                    // token for a secured service, in a header or form body.
                    const response: any = await esriRequest(layer.url, { query: { f: 'json' }, responseType: 'json', signal: controller.signal });
                    const layerInfo = response?.data || {};

                    if (layerInfo.fields) {
                        metadata[layer.url] = {};
                        layerInfo.fields.forEach((field: any) => {
                            metadata[layer.url][field.name] = {
                                alias: field.alias || field.name,
                                type: field.type
                            };
                        });
                    }
                } catch (error) {
                }
            }

            if (controller.signal.aborted) return;
            setState(prev => ({ ...prev, layerFieldMetadata: metadata }));
        };

        loadFieldMetadata();
        return () => { controller.abort(); };
    }, [props.config?.featureLayers]);

    const copyWithPrompt = React.useCallback((coords: string) => {
        try {
            const textArea = document.createElement('textarea');
            textArea.value = coords;
            textArea.style.cssText = 'position:fixed;left:-999999px;top:-999999px;';
            document.body.appendChild(textArea);
            textArea.select();

            const successful = document.execCommand('copy');
            document.body.removeChild(textArea);

            if (!successful) {
                prompt(__t("copyManually"), coords);
            }
        } catch {
            prompt(__t("copyManually"), coords);
        }
    }, []);

    const projectToLatLon = React.useCallback(async (point: EsriPoint): Promise<EsriPoint> => {
        try {
            await ensureProjectOperator();
            const wgs84SR = new SpatialReference({ wkid: 4326 });
            const sourcePoint = new Point({
                x: point.x,
                y: point.y,
                spatialReference: point.spatialReference
            });
            const projected = projectExecute(sourcePoint, wgs84SR) as EsriPoint;
            if (projected?.x !== undefined && projected?.y !== undefined &&
                Math.abs(projected.y) <= 90 && Math.abs(projected.x) <= 180) {
                return projected;
            }
        } catch {
            // Fall through to original point — manualProjectToLatLon will be used
            // by callers as the synchronous fallback.
        }
        return point;
    }, []);

    const projectToSpatialReference = React.useCallback(async (point: EsriPoint, wkid: number): Promise<EsriPoint> => {
        try {
            await ensureProjectOperator();
            const spatialRef = new SpatialReference({ wkid });
            const sourcePoint = new Point({
                x: point.x,
                y: point.y,
                spatialReference: point.spatialReference
            });
            const projected = projectExecute(sourcePoint, spatialRef) as EsriPoint;
            return projected || point;
        } catch {
            return point;
        }
    }, []);

    // Imported coordinate systems (from a .prj file or pasted WKT) that are
    // usable: enabled copy action, non-empty label, WKT that passes the
    // structural check. Computed once per config change.
    const importedSystems: ImportedCoordinateSystem[] = React.useMemo(() => {
        if (props.config?.enabledActions?.copyCoordinates === false) return [];
        const list: any = props.config?.copySettings?.importedSystems;
        if (!list || !list.length) return [];
        const out: ImportedCoordinateSystem[] = [];
        for (let i = 0; i < list.length; i++) {
            const sys = list[i];
            if (!sys || !sys.id || !sys.wkt) continue;
            if (!parseWktInfo(sys.wkt).valid) continue;
            out.push(sys);
        }
        return out;
    }, [props.config?.copySettings?.importedSystems, props.config?.enabledActions?.copyCoordinates]);

    // SpatialReference objects built from WKT, cached by the WKT text so a
    // system is parsed once, not on every right click. null = the Maps SDK
    // rejected the definition; it is not retried.
    const wktSpatialRefCacheRef = React.useRef<{ [wkt: string]: EsriSpatialReference | null }>({});

    // Project a map point into a coordinate system defined by WKT. Returns
    // null when the definition is rejected or the result is not finite, so
    // the caller can leave that row out of the menu.
    const projectToWkt = React.useCallback(async (point: EsriPoint, rawWkt: string): Promise<EsriPoint | null> => {
        try {
            const wkt = normalizeWkt(rawWkt);
            const cache = wktSpatialRefCacheRef.current;
            let spatialRef = cache[wkt];
            if (spatialRef === null) return null;
            await ensureProjectOperator();
            if (!spatialRef) {
                try {
                    // WKT 2 (PROJCRS, GEOGCRS, ...) goes in `wkt2`; classic
                    // Esri / OGC WKT 1 (PROJCS, GEOGCS) goes in `wkt`.
                    spatialRef = parseWktInfo(wkt).wkt2
                        ? new SpatialReference({ wkt2: wkt } as any)
                        : new SpatialReference({ wkt } as any);
                } catch {
                    cache[wkt] = null;
                    return null;
                }
                cache[wkt] = spatialRef;
            }
            const sourcePoint = new Point({
                x: point.x,
                y: point.y,
                spatialReference: point.spatialReference
            });
            const projected = projectExecute(sourcePoint, spatialRef) as EsriPoint;
            if (!projected || !isFinite(projected.x) || !isFinite(projected.y)) return null;
            return projected;
        } catch {
            return null;
        }
    }, []);

    const manualProjectToLatLon = React.useCallback((point: EsriPoint): { lat: number, lon: number } => {
        try {
            const wkid = point.spatialReference?.wkid;

            // Already geographic
            if (wkid === 4326 || wkid === 4269 || wkid === 4267) {
                return { lat: point.y, lon: point.x };
            }

            // Web Mercator — exact inverse Mercator formula
            if (wkid === 3857 || wkid === 102100 || wkid === 102113) {
                const lon = point.x / 20037508.342 * 180;
                const lat = (2 * Math.atan(Math.exp(point.y / 20037508.342 * Math.PI)) - Math.PI / 2) * 180 / Math.PI;
                return { lat, lon };
            }

            // UTM zones — full Transverse Mercator inverse (geodetically accurate)
            let zone: number | null = null;
            let isSouth = false;
            if (wkid >= 32601 && wkid <= 32660) { zone = wkid - 32600; isSouth = false; }
            else if (wkid >= 32701 && wkid <= 32760) { zone = wkid - 32700; isSouth = true; }
            else if (wkid >= 26901 && wkid <= 26923) { zone = wkid - 26900; isSouth = false; }

            if (zone !== null) {
                const a = 6378137.0;           // WGS84 semi-major axis
                const e2 = 0.00669437999014;    // WGS84 eccentricity squared
                const k0 = 0.9996;              // UTM scale factor
                const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));

                const x = point.x - 500000;
                const y = isSouth ? point.y - 10000000 : point.y;

                const M = y / k0;
                const mu = M / (a * (1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 * e2 * e2 / 256));

                const phi1 = mu
                    + (3 * e1 / 2 - 27 * e1 * e1 * e1 / 32) * Math.sin(2 * mu)
                    + (21 * e1 * e1 / 16 - 55 * e1 * e1 * e1 * e1 / 32) * Math.sin(4 * mu)
                    + (151 * e1 * e1 * e1 / 96) * Math.sin(6 * mu)
                    + (1097 * e1 * e1 * e1 * e1 / 512) * Math.sin(8 * mu);

                const sinPhi1 = Math.sin(phi1);
                const cosPhi1 = Math.cos(phi1);
                const tanPhi1 = Math.tan(phi1);

                const N1 = a / Math.sqrt(1 - e2 * sinPhi1 * sinPhi1);
                const T1 = tanPhi1 * tanPhi1;
                const C1 = (e2 / (1 - e2)) * cosPhi1 * cosPhi1;
                const R1 = a * (1 - e2) / Math.pow(1 - e2 * sinPhi1 * sinPhi1, 1.5);
                const D = x / (N1 * k0);
                const D2 = D * D;

                const latRad = phi1
                    - (N1 * tanPhi1 / R1) * (
                        D2 / 2
                        - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * (e2 / (1 - e2))) * D2 * D2 / 24
                        + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * (e2 / (1 - e2)) - 3 * C1 * C1) * D2 * D2 * D2 / 720
                    );

                const lonRad = (
                    D
                    - (1 + 2 * T1 + C1) * D2 * D / 6
                    + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * (e2 / (1 - e2)) + 24 * T1 * T1) * D2 * D2 * D / 120
                ) / cosPhi1;

                const centralMeridian = (zone - 1) * 6 - 180 + 3;
                return {
                    lat: Math.max(-90, Math.min(90, latRad * 180 / Math.PI)),
                    lon: Math.max(-180, Math.min(180, centralMeridian + lonRad * 180 / Math.PI))
                };
            }

            // Unknown SR — return raw values
            return { lat: point.y, lon: point.x };
        } catch {
            return { lat: point.y, lon: point.x };
        }
    }, []);

    // Convert decimal degrees to degrees, minutes, seconds
    const convertToDMS = React.useCallback((decimal: number, type: 'lat' | 'lon'): string => {
        const isNegative = decimal < 0;
        const absolute = Math.abs(decimal);
        const degrees = Math.floor(absolute);
        const minutesFloat = (absolute - degrees) * 60;
        const minutes = Math.floor(minutesFloat);
        const seconds = (minutesFloat - minutes) * 60;

        let direction = '';
        if (type === 'lat') {
            direction = isNegative ? 'S' : 'N';
        } else {
            direction = isNegative ? 'W' : 'E';
        }

        return `${degrees}° ${minutes}' ${seconds.toFixed(2)}" ${direction}`;
    }, []);

    const copyCoordinates = React.useCallback(() => {
        beaconRef.current?.action('copy-coordinates');
        const { mapPoint, projectedLatLon } = state.contextMenu;
        if (!mapViewRef.current || !mapPoint) return;

        // Must be fully synchronous — clipboard.writeText and execCommand both
        // require an unbroken user-gesture chain. Any await kills clipboard access.
        // projectedLatLon is pre-computed async on right-click (accurate Transverse
        // Mercator math), so it's ready by the time the user picks this menu item.
        try {
            const copySettings = props.config?.copySettings || {
                coordinateSystem: 'map',
                customWkid: undefined,
                coordinateFormat: 'decimal',
                decimalPlaces: 2
            };

            let coords: string;

            if (copySettings.coordinateSystem === 'webMercator') {
                const { lat, lon } = projectedLatLon ?? manualProjectToLatLon(mapPoint);
                if (copySettings.coordinateFormat === 'dms') {
                    coords = `${convertToDMS(lat, 'lat')}, ${convertToDMS(lon, 'lon')}`;
                } else {
                    coords = `${lat.toFixed(copySettings.decimalPlaces || 6)}, ${lon.toFixed(copySettings.decimalPlaces || 6)}`;
                }
            } else if (copySettings.coordinateSystem === 'custom' && copySettings.customWkid) {
                // Custom SR: use raw map coords as fallback (accurate projection was async)
                coords = `${mapPoint.x.toFixed(copySettings.decimalPlaces || 2)}, ${mapPoint.y.toFixed(copySettings.decimalPlaces || 2)}`;
            } else {
                coords = `${mapPoint.x.toFixed(copySettings.decimalPlaces || 2)}, ${mapPoint.y.toFixed(copySettings.decimalPlaces || 2)}`;
            }

            // Synchronous clipboard write — preserves user gesture
            copyWithPrompt(coords);
            announce(t('coordinatesCopiedCoords', { coords: String(coords) }));
        } catch (error) {
            announce(t('errorCopyingCoordinates'));
        }
    }, [state.contextMenu, props.config?.copySettings, manualProjectToLatLon, convertToDMS, copyWithPrompt, announce]);

    // Show text input dialog
    const showTextInputDialog = React.useCallback(() => {
        const { mapPoint } = state.contextMenu;
        if (!mapPoint) return;

        // Save current focus for restoration when dialog closes
        previousActiveElement.current = document.activeElement as HTMLElement;

        setState(prev => ({
            ...prev,
            showTextDialog: true,
            pendingTextLocation: mapPoint
        }));
    }, [state.contextMenu]);

    // Add text to map
    const addTextToMap = React.useCallback((text: string) => {
        const mapView = mapViewRef.current;
        const location = state.pendingTextLocation;

        if (!mapView || !location || !text.trim()) {
            setState(prev => ({
                ...prev,
                showTextDialog: false,
                pendingTextLocation: null
            }));
            // Restore focus to previous element
            previousActiveElement.current?.focus();
            return;
        }

        try {
            const configTextSettings = props.config?.textSettings || {};
            const textSettings = {
                fontSize: configTextSettings.fontSize || 14,
                fontColor: configTextSettings.fontColor || '#000000',
                fontFamily: configTextSettings.fontFamily || themeFont,
                fontWeight: configTextSettings.fontWeight || 'bold',
                haloColor: configTextSettings.haloColor || '#ffffff',
                haloSize: configTextSettings.haloSize ?? 2,
                backgroundColor: configTextSettings.backgroundColor || 'transparent',
                backgroundOpacity: configTextSettings.backgroundOpacity ?? 0.8
            };

            // Always use themeFont if fontFamily is 'Arial' (the old default)
            const effectiveFontFamily = textSettings.fontFamily === 'Arial' ? themeFont : textSettings.fontFamily;

            try {
                // Create text symbol
                const textSymbol = new TextSymbol({
                    text: text.trim(),
                    color: textSettings.fontColor,
                    haloColor: textSettings.haloColor,
                    haloSize: textSettings.haloSize,
                    font: {
                        size: textSettings.fontSize,
                        weight: textSettings.fontWeight,
                        family: effectiveFontFamily
                    },
                    verticalAlignment: 'middle',
                    horizontalAlignment: 'center'
                });

                // Add background if specified
                if (textSettings.backgroundColor && textSettings.backgroundColor !== 'transparent') {
                    textSymbol.backgroundColor = textSettings.backgroundColor;
                    textSymbol.borderLineColor = textSettings.haloColor;
                    textSymbol.borderLineSize = 1;
                }

                const point = new Point({
                    x: location.x,
                    y: location.y,
                    spatialReference: location.spatialReference
                });

                // Create the text graphic
                const textGraphic = new Graphic({
                    geometry: point,
                    symbol: textSymbol,
                    attributes: {
                        type: 'text-graphic',
                        text: text.trim()
                    }
                });

                mapView.graphics.add(textGraphic);

                // Create text graphic object
                const newTextGraphic: TextGraphic = {
                    id: `text-graphic-${Date.now()}`,
                    point: location.clone(),
                    graphic: textGraphic,
                    text: text.trim()
                };

                // Update state
                setState(prev => ({
                    ...prev,
                    textGraphics: [...prev.textGraphics, newTextGraphic],
                    showTextDialog: false,
                    pendingTextLocation: null
                }));
                graphicHistoryRef.current.push({ kind: 'text', id: newTextGraphic.id });

                // Announce success and restore focus
                announce(t('textTextAddedToMap', { text: text.trim() }));
                previousActiveElement.current?.focus();

            } catch (error) {
                notify(__t("errorCreatingTextGraphicValue1", { value1: error.message }));
                setState(prev => ({
                    ...prev,
                    showTextDialog: false,
                    pendingTextLocation: null
                }));
            }

        } catch (error) {
            notify(t('errorAddingTextToMapMessage', { message: String(error.message) }));
            setState(prev => ({
                ...prev,
                showTextDialog: false,
                pendingTextLocation: null
            }));
        }
    }, [state.pendingTextLocation, props.config?.textSettings, announce, themeFont]);

    // Cancel text input dialog
    const cancelTextInput = React.useCallback(() => {
        setState(prev => ({
            ...prev,
            showTextDialog: false,
            pendingTextLocation: null
        }));
        // Restore focus to previous element
        previousActiveElement.current?.focus();
        announce(t('textInputCancelled'));
    }, [announce]);

    // Open the buffer-choice dialog for Mailing Labels. Mirrors showTextInputDialog:
    // captures the right-clicked point and shows a modal asking the user whether
    // they want a buffer applied — and if so, how big and in what unit. The
    // actual widget launch happens in launchMailingLabels after the user
    // confirms. We reset the error message but keep the user's last
    // distance/unit/enabled choice as defaults across right-clicks in this
    // session (light persistence, no config plumbing needed).
    const showMailingLabelsBufferDialog = React.useCallback(() => {
        const { mapPoint } = state.contextMenu;
        if (!mapPoint) return;

        // Save current focus for restoration when dialog closes
        previousActiveElement.current = document.activeElement as HTMLElement;

        setState(prev => ({
            ...prev,
            showMailingLabelsBufferDialog: true,
            pendingMailingLabelsLocation: mapPoint,
            mailingLabelsBufferError: ''
        }));
    }, [state.contextMenu]);

    // Cancel the mailing labels buffer-choice dialog without launching the widget.
    const cancelMailingLabelsBufferDialog = React.useCallback(() => {
        setState(prev => ({
            ...prev,
            showMailingLabelsBufferDialog: false,
            pendingMailingLabelsLocation: null,
            mailingLabelsBufferError: ''
        }));
        previousActiveElement.current?.focus();
        announce(t('mailingLabelsCancelled'));
    }, [announce]);

    // Open the target widget, handling the parent-container's type correctly:
    //   • 'controller' — close any other open widgets in the controller, then
    //                    open the target (existing widget-controller flow).
    //   • 'accordion'  — open the target so Esri marks it active, then find
    //                    its accordion section header in the DOM and click
    //                    it so the section expands. The DOM-click approach is
    //                    used because Esri's AccordionLayoutViewer manages
    //                    section state internally and `expandedItems` in the
    //                    saved config is only the initial state, not a live
    //                    runtime API.
    //   • 'none'       — just open the target widget (top-level, no parent).
    //
    // Errors are swallowed silently inside try/catch so a misconfigured parent
    // never blocks the actual action from firing.
    // Open the target widget, handling the parent-container's type correctly:
    //   • 'controller'           — close any other open widgets in the
    //                              controller, then open the target (existing
    //                              widget-controller flow).
    //   • 'accordion'            — open the target so Esri marks it active,
    //                              then find its accordion section header in
    //                              the DOM and click it so the section
    //                              expands. The DOM-click approach is used
    //                              because Esri's AccordionLayoutViewer
    //                              manages section state internally and
    //                              `expandedItems` in the saved config is
    //                              only the initial state, not a live
    //                              runtime API.
    //   • 'controller+accordion' — accordion is itself inside a widget
    //                              controller. Open the controller panel
    //                              for the accordion widget first, then
    //                              expand the accordion section that owns
    //                              the target widget.
    //   • 'none'                 — just open the target widget (top-level,
    //                              no parent).
    //
    // Errors are swallowed silently inside try/catch so a misconfigured parent
    // never blocks the actual action from firing.
    const openContainerAndTarget = React.useCallback((
        targetWidgetId: string,
        containerType?: 'controller' | 'accordion' | 'controller+accordion' | 'none',
        accordionWidgetIdOverride?: string
    ) => {
        const type = containerType || 'controller';

        // Open a widget through the widget-controller panel flow: close any
        // currently-open widgets so the controller releases its existing
        // panel, then open the target. The asMutable / state-shape
        // inspection is defensive — `widgetsRuntimeInfo`'s shape varies
        // across ExB versions.
        const openInController = (widgetId: string, openDelay: number) => {
            try {
                const appState = getAppStore().getState();
                const runtimeInfo = appState?.widgetsRuntimeInfo;
                if (runtimeInfo) {
                    const ri = typeof runtimeInfo.asMutable === 'function'
                        ? runtimeInfo.asMutable({ deep: true })
                        : runtimeInfo;
                    const openIds = Object.keys(ri).filter(id => {
                        const info: any = ri[id];
                        return info?.state === 'OPENED' || info?.isOpened;
                    });
                    if (openIds.length > 0) {
                        getAppStore().dispatch(appActions.closeWidgets(openIds));
                    }
                }
            } catch { /* silent */ }

            try {
                getAppStore().dispatch((appActions as any).closeWidget(widgetId));
            } catch { /* silent */ }

            setTimeout(() => {
                try {
                    getAppStore().dispatch(appActions.openWidgets([widgetId]));
                } catch { /* silent */ }
            }, openDelay);
        };

        // Walk the accordion DOM and click the header whose section contains
        // (or whose label matches) the target widget. Returns true if a
        // header was found and clicked (or was already expanded).
        const expandAccordionSection = (accordionId: string): boolean => {
            try {
                let accordionRoot: Element | null = null;
                if (accordionId) {
                    const accordionSelectors = [
                        `[data-widgetid="${accordionId}"]`,
                        `[data-widget-id="${accordionId}"]`,
                        `[data-id="${accordionId}"]`,
                        `#${accordionId}`
                    ];
                    for (const s of accordionSelectors) {
                        try { accordionRoot = document.querySelector(s); } catch { /* ignore */ }
                        if (accordionRoot) break;
                    }
                }
                const searchRoot: Element | Document = accordionRoot || document;

                // Find the target widget's DOM. Esri may have unmounted it
                // (collapsed accordion sections detach their content), so
                // fall back to a document-wide search if needed.
                const targetSelectors = [
                    `[data-widgetid="${targetWidgetId}"]`,
                    `[data-widget-id="${targetWidgetId}"]`,
                    `[data-id="${targetWidgetId}"]`,
                    `#${targetWidgetId}`
                ];
                let widgetEl: Element | null = null;
                for (const s of targetSelectors) {
                    try { widgetEl = (searchRoot as any).querySelector(s); } catch { /* ignore */ }
                    if (widgetEl) break;
                }
                if (!widgetEl && accordionRoot) {
                    for (const s of targetSelectors) {
                        try { widgetEl = document.querySelector(s); } catch { /* ignore */ }
                        if (widgetEl) break;
                    }
                }

                // Enumerate candidate section headers via aria-expanded —
                // canonical ARIA attribute for a collapsible.
                const headerCandidates: HTMLElement[] = [];
                const queryRoot = accordionRoot || document;
                queryRoot.querySelectorAll('[aria-expanded]').forEach(el => {
                    headerCandidates.push(el as HTMLElement);
                });

                // Strategy A: target widget DOM exists — find the header
                // whose section contains it.
                if (widgetEl && headerCandidates.length > 0) {
                    for (const h of headerCandidates) {
                        let p: Element | null = h.parentElement;
                        while (p && p !== document.body) {
                            if (p.contains(widgetEl)) {
                                if (h.getAttribute('aria-expanded') === 'true') return true;
                                h.click();
                                return true;
                            }
                            p = p.parentElement;
                        }
                    }
                }

                // Strategy B: widget hasn't mounted yet (section is
                // collapsed). Match header by label text against the
                // widget's configured label.
                if (!widgetEl && accordionRoot && headerCandidates.length > 0) {
                    let targetLabel = '';
                    try {
                        const appState: any = getAppStore().getState();
                        const cfg = appState?.appStateInBuilder?.appConfig || appState?.appConfig;
                        targetLabel = String(cfg?.widgets?.[targetWidgetId]?.label || '');
                    } catch { /* ignore */ }
                    if (targetLabel) {
                        const norm = (s: string) => s.toLowerCase().trim();
                        const target = norm(targetLabel);
                        for (const h of headerCandidates) {
                            const txt = norm(h.textContent || '');
                            if (txt && (txt === target || txt.indexOf(target) >= 0 || target.indexOf(txt) >= 0)) {
                                if (h.getAttribute('aria-expanded') !== 'true') h.click();
                                return true;
                            }
                        }
                    }
                }

                return false;
            } catch {
                return false;
            }
        };

        // Retry-on-a-schedule wrapper for expandAccordionSection — Esri
        // can lazy-mount accordion sections only after they've been
        // requested, so we keep trying until the section actually exists.
        // baseDelay shifts the schedule when the accordion itself is
        // inside a controller that has to open first.
        const scheduleAccordionExpansion = (accordionId: string, baseDelay: number) => {
            setTimeout(() => {
                if (!expandAccordionSection(accordionId)) {
                    setTimeout(() => expandAccordionSection(accordionId), 400);
                }
            }, baseDelay + 150);
            setTimeout(() => expandAccordionSection(accordionId), baseDelay + 900);
            setTimeout(() => expandAccordionSection(accordionId), baseDelay + 1700);
        };

        // Resolve the accordion widget id from the override or from saved
        // settings (mirrors what the launcher passes — works for both the
        // property report and mailing labels code paths).
        const resolvedAccordionId =
            accordionWidgetIdOverride
            || (props.config?.propertyReportSettings?.targetWidgetId === targetWidgetId
                ? props.config?.propertyReportSettings?.accordionWidgetId
                : props.config?.mailingLabelsSettings?.accordionWidgetId)
            || '';

        if (type === 'controller') {
            openInController(targetWidgetId, 100);
            return;
        }

        if (type === 'accordion') {
            // No outer controller — just open the target so it's marked
            // active, then expand its accordion section.
            try {
                getAppStore().dispatch(appActions.openWidgets([targetWidgetId]));
            } catch { /* silent */ }

            // The accordion id for the plain-accordion case comes from
            // parentControllerId (kept for backwards compatibility — when
            // there's no outer controller, that field holds the accordion
            // widget id directly).
            const accordionIdForFlat =
                resolvedAccordionId
                || (props.config?.propertyReportSettings?.targetWidgetId === targetWidgetId
                    ? props.config?.propertyReportSettings?.parentControllerId
                    : props.config?.mailingLabelsSettings?.parentControllerId)
                || '';
            scheduleAccordionExpansion(accordionIdForFlat, 0);
            return;
        }

        if (type === 'controller+accordion') {
            // The accordion lives inside a widget controller. We need to:
            //   1. Open the controller's panel for the accordion widget (the
            //      controller treats the accordion as its content); this
            //      mounts the accordion's DOM.
            //   2. Mark the target widget as opened in Redux.
            //   3. Find the target's foldable-panel inside the accordion DOM
            //      and click its header so the accordion expands that
            //      section. Esri's accordion section is one <foldable-panel>
            //      element containing a "panel d-flex flex-column" wrapper,
            //      which in turn holds a "panel-header" and the body — we
            //      walk down to the header and click it.
            if (!resolvedAccordionId) {
                // Misconfigured — fall back to plain controller mode on the
                // target so something still opens.
                openInController(targetWidgetId, 100);
                return;
            }

            // Step 1: open the accordion widget through its controller.
            openInController(resolvedAccordionId, 100);

            // Step 2: dispatch openWidgets on the target so Redux marks it
            // as active — some Esri code paths rely on this for the
            // accordion's initial section selection.
            setTimeout(() => {
                try {
                    getAppStore().dispatch(appActions.openWidgets([targetWidgetId]));
                } catch { /* silent */ }
            }, 400);

            // Step 3: expand the section containing the target widget.
            const tryExpand = (): boolean => {
                try {
                    let accordionRoot: Element | null = null;
                    const accordionSelectors = [
                        `[data-widgetid="${resolvedAccordionId}"]`,
                        `[data-widget-id="${resolvedAccordionId}"]`,
                        `[data-id="${resolvedAccordionId}"]`,
                        `#${resolvedAccordionId}`
                    ];
                    for (const s of accordionSelectors) {
                        try { accordionRoot = document.querySelector(s); } catch { /* ignore */ }
                        if (accordionRoot) break;
                    }
                    if (!accordionRoot) return false;

                    let widgetEl: Element | null = null;
                    const targetSelectors = [
                        `[data-widgetid="${targetWidgetId}"]`,
                        `[data-widget-id="${targetWidgetId}"]`,
                        `[data-id="${targetWidgetId}"]`,
                        `#${targetWidgetId}`
                    ];
                    for (const s of targetSelectors) {
                        try { widgetEl = document.querySelector(s); } catch { /* ignore */ }
                        if (widgetEl) break;
                    }
                    if (!widgetEl) return false;

                    // Walk up from the widget to its containing foldable-panel.
                    let foldablePanel: Element | null = null;
                    let cur: Element | null = widgetEl;
                    let depth = 0;
                    while (cur && depth < 15) {
                        const cls = cur.getAttribute('class') || '';
                        if (cls.indexOf('foldable-panel') >= 0) {
                            foldablePanel = cur;
                            break;
                        }
                        cur = cur.parentElement;
                        depth++;
                    }
                    if (!foldablePanel) return false;

                    // Already expanded? we're done.
                    if ((foldablePanel.getAttribute('class') || '').indexOf('collapsed') < 0) {
                        return true;
                    }

                    // Recursively descend the panel looking for the FIRST
                    // descendant that does NOT contain the widget — that's
                    // the section header (typically a "panel-header" div
                    // with the section title and an expand button).
                    const findHeader = (node: Element, d: number): Element | null => {
                        if (d > 6) return null;
                        for (const c of Array.from(node.children)) {
                            if (!widgetEl || !c.contains(widgetEl)) {
                                if ((c.textContent || '').trim().length > 0) return c;
                            }
                        }
                        for (const c of Array.from(node.children)) {
                            if (widgetEl && c.contains(widgetEl)) {
                                const found = findHeader(c, d + 1);
                                if (found) return found;
                            }
                        }
                        return null;
                    };
                    const header = findHeader(foldablePanel, 0);

                    if (header) {
                        const btn = header.querySelector('button, [role="button"]') as HTMLElement | null;
                        if (btn) {
                            btn.click();
                            return true;
                        }
                        (header as HTMLElement).click();
                        return true;
                    }

                    // Last resort — click the panel itself.
                    (foldablePanel as HTMLElement).click();
                    return true;
                } catch {
                    return false;
                }
            };

            // Schedule retries: the accordion's DOM may not be mounted on
            // the first frame after the controller dispatches its open.
            setTimeout(tryExpand, 650);
            setTimeout(tryExpand, 1400);
            setTimeout(tryExpand, 2200);
            return;
        }

        // type === 'none' — just open the target. No parent container to
        // coordinate with.
        try {
            getAppStore().dispatch(appActions.openWidgets([targetWidgetId]));
        } catch { /* silent */ }
    }, [
        props.config?.propertyReportSettings?.targetWidgetId,
        props.config?.propertyReportSettings?.parentControllerId,
        props.config?.propertyReportSettings?.accordionWidgetId,
        props.config?.mailingLabelsSettings?.targetWidgetId,
        props.config?.mailingLabelsSettings?.parentControllerId,
        props.config?.mailingLabelsSettings?.accordionWidgetId
    ]);

    // Launch the Mailing Labels widget at the captured right-click location.
    // Follows the same controller-aware open/close pattern used by the Property
    // Report action: close any open widgets in the controller, open the target,
    // and push the action payload through MutableStoreManager.
    //
    // Buffer handling: the dialog has a checkbox + distance input + unit
    // dropdown. When the checkbox is on, we validate the typed distance and
    // include it in the payload as { applyBuffer: true, bufferDistance, bufferUnit }.
    // When off, we send { applyBuffer: false } and the receiving widget zeros
    // out its buffer for this selection.
    const launchMailingLabels = React.useCallback(() => {
        const pendingPoint = state.pendingMailingLabelsLocation;
        const targetWidgetId = props.config?.mailingLabelsSettings?.targetWidgetId;
        const applyBuffer = state.mailingLabelsBufferEnabled;
        const bufferUnit = state.mailingLabelsBufferUnit;

        // Resolve distance only if the user wants a buffer. Otherwise the value
        // is ignored on the receiving side, so we don't need to validate.
        let bufferDistance: number | null = null;
        if (applyBuffer) {
            const raw = state.mailingLabelsBufferDistance.trim();
            const parsed = Number(raw);
            if (raw === '' || !isFinite(parsed) || parsed <= 0) {
                // Inline validation — keep the dialog open and surface the error.
                setState(prev => ({
                    ...prev,
                    mailingLabelsBufferError: t('bufferDistanceInvalid')
                }));
                return;
            }
            bufferDistance = parsed;
        }

        // All checks passed — close the dialog before opening the widget.
        setState(prev => ({
            ...prev,
            showMailingLabelsBufferDialog: false,
            pendingMailingLabelsLocation: null,
            mailingLabelsBufferError: ''
        }));
        previousActiveElement.current?.focus();

        if (!pendingPoint || !targetWidgetId) return;

        try {
            const pointData = {
                x: pendingPoint.x,
                y: pendingPoint.y,
                spatialReference: pendingPoint.spatialReference?.toJSON?.() || pendingPoint.spatialReference || { wkid: 4326 }
            };

            // Open the target (and expand the accordion section, or open in
            // the widget controller, depending on what the dev configured).
            const containerType = props.config?.mailingLabelsSettings?.parentContainerType;
            openContainerAndTarget(targetWidgetId, containerType);

            // Push the action payload through MutableStoreManager with the
            // same staggered retries the property-report path uses, so we
            // catch cases where the target widget is still mid-mount when
            // the first message goes out.
            const sendPoint = (delay: number) => {
                setTimeout(() => {
                    try {
                        MutableStoreManager.getInstance().updateStateValue(targetWidgetId, 'actionPoint', {
                            point: pointData,
                            address: null,
                            autoOpenSection: null,
                            applyBuffer,
                            bufferDistance,
                            bufferUnit,
                            timestamp: Date.now()
                        });
                        getAppStore().dispatch(
                            appActions.widgetStatePropChange(targetWidgetId, 'actionTriggered', true)
                        );
                    } catch { /* silent */ }
                }, delay);
            };

            // First send goes a bit after the open is dispatched (the helper
            // already waits ~100ms for controllers); subsequent sends are
            // belt-and-suspenders against slow mounts.
            sendPoint(350);
            sendPoint(1000);
            sendPoint(1800);
        } catch (err) {
            console.error('Right-Click: Error triggering Mailing Labels widget', err);
        }
    }, [
        state.pendingMailingLabelsLocation,
        state.mailingLabelsBufferEnabled,
        state.mailingLabelsBufferDistance,
        state.mailingLabelsBufferUnit,
        props.config?.mailingLabelsSettings?.targetWidgetId,
        props.config?.mailingLabelsSettings?.parentContainerType,
        openContainerAndTarget
    ]);

    // Clear all text graphics
    const clearTextGraphics = React.useCallback(() => {
        const mapView = mapViewRef.current;
        if (!mapView) return;

        // Remove all text graphics from map
        const textGraphics = mapView.graphics.filter((graphic: any) => {
            return graphic.attributes?.type === 'text-graphic';
        });

        const count = textGraphics.length;
        mapView.graphics.removeMany(textGraphics.toArray());

        // Reset state
        setState(prev => ({
            ...prev,
            textGraphics: []
        }));

        graphicHistoryRef.current = graphicHistoryRef.current.filter(h => h.kind !== 'text');
        announce(t('countTextGraphicsCleared', { count: String(count) }));
    }, [announce]);

    // Plot coordinate marker function
    const plotCoordinate = React.useCallback(() => {
        const { mapPoint, projectedLatLon } = state.contextMenu;
        const mapView = mapViewRef.current;
        if (!mapView || !mapPoint) return;

        try {
            const plotSettings = props.config?.plotSettings || {
                markerSize: 12,
                markerColor: '#ff6b6b',
                markerStyle: 'circle',
                markerOutlineColor: '#ffffff',
                markerOutlineWidth: 1,
                markerOpacity: 1,
                markerAngle: 0,
                markerXOffset: 0,
                markerYOffset: 0,
                textColor: '#ffffff',
                textSize: 10,
                showCoordinateText: true,
                showCoordinateLabels: true,
                coordinateSystem: 'map',
                customWkid: undefined,
                coordinateFormat: 'decimal',
                decimalPlaces: 6,
                labelOffset: 20,
                labelTextSize: 10,
                labelTextColor: '#000000'
            };

            let coordinateText: string;
            let coordinateLabel: string;

            // Use pre-computed projectedLatLon from state (set async on right-click)
            // for webMercator mode. Falls back to accurate Transverse Mercator math.
            if (plotSettings.coordinateSystem === 'webMercator') {
                const { lat, lon } = projectedLatLon ?? manualProjectToLatLon(mapPoint);
                if (plotSettings.coordinateFormat === 'dms') {
                    coordinateText = `${convertToDMS(lat, 'lat')}\n${convertToDMS(lon, 'lon')}`;
                    coordinateLabel = coordinateText;
                } else {
                    const latDir = lat >= 0 ? 'N' : 'S';
                    const lonDir = lon >= 0 ? 'E' : 'W';
                    coordinateText = `Lat: ${Math.abs(lat).toFixed(plotSettings.decimalPlaces || 6)}° ${latDir}\nLon: ${Math.abs(lon).toFixed(plotSettings.decimalPlaces || 6)}° ${lonDir}`;
                    coordinateLabel = `${Math.abs(lat).toFixed(plotSettings.decimalPlaces || 6)}° ${latDir}\n${Math.abs(lon).toFixed(plotSettings.decimalPlaces || 6)}° ${lonDir}`;
                }
            } else if (plotSettings.coordinateSystem === 'custom' && plotSettings.customWkid) {
                coordinateText = `X: ${mapPoint.x.toFixed(plotSettings.decimalPlaces || 2)}\nY: ${mapPoint.y.toFixed(plotSettings.decimalPlaces || 2)}\nWKID: ${plotSettings.customWkid}`;
                coordinateLabel = `${mapPoint.x.toFixed(plotSettings.decimalPlaces || 2)}, ${mapPoint.y.toFixed(plotSettings.decimalPlaces || 2)}`;
            } else {
                // Use map's native coordinate system
                coordinateText = `X: ${mapPoint.x.toFixed(plotSettings.decimalPlaces || 2)}\nY: ${mapPoint.y.toFixed(plotSettings.decimalPlaces || 2)}\nWKID: ${mapPoint.spatialReference?.wkid || 'Unknown'}`;
                coordinateLabel = `${mapPoint.x.toFixed(plotSettings.decimalPlaces || 2)}, ${mapPoint.y.toFixed(plotSettings.decimalPlaces || 2)}`;
            }

            try {
                const markerNumber = state.nextMarkerNumber;

                // NEW: Create enhanced marker symbol with all style options
                const markerSymbol = new SimpleMarkerSymbol({
                    color: plotSettings.markerColor,
                    outline: {
                        color: plotSettings.markerOutlineColor || '#ffffff',
                        width: plotSettings.markerOutlineWidth || 1
                    },
                    size: plotSettings.markerSize,
                    style: (plotSettings.markerStyle || 'circle') as any,
                    // Add rotation, offsets, and opacity
                    angle: plotSettings.markerAngle || 0,
                    xoffset: plotSettings.markerXOffset || 0,
                    yoffset: plotSettings.markerYOffset || 0
                });

                // Apply opacity if supported
                if (plotSettings.markerOpacity !== undefined && plotSettings.markerOpacity !== 1) {
                    markerSymbol.color = [
                        ...markerSymbol.color.toRgb(),
                        plotSettings.markerOpacity
                    ] as any;
                }

                // Create the number text symbol
                const numberSymbol = new TextSymbol({
                    text: markerNumber.toString(),
                    color: plotSettings.textColor,
                    font: {
                        size: plotSettings.textSize,
                        weight: 'bold',
                        family: themeFont
                    },
                    verticalAlignment: 'middle',
                    horizontalAlignment: 'center',
                    // Apply same offsets to text as marker
                    xoffset: plotSettings.markerXOffset || 0,
                    yoffset: plotSettings.markerYOffset || 0
                });

                const point = new Point({
                    x: mapPoint.x,
                    y: mapPoint.y,
                    spatialReference: mapPoint.spatialReference
                });

                // Create popup content
                let popupContent = `<div style="font-family: ${themeFont}; font-size: 12px; line-height: 1.6; padding: 8px;">`;
                popupContent += `<div style="font-weight: bold; margin-bottom: 8px;">${__t("markerNumber", { number: String(markerNumber) })}</div>`;

                if (plotSettings.showCoordinateText) {
                    popupContent += `<div style="background-color: ${rcPalette.background}; padding: 6px; border-radius: 3px; white-space: pre-line;">${coordinateText}</div>`;
                }

                popupContent += `</div>`;

                // Create the marker graphic
                const markerGraphic = new Graphic({
                    geometry: point,
                    symbol: markerSymbol,
                    attributes: {
                        type: 'coordinate-marker',
                        number: markerNumber,
                        coordinates: coordinateText,
                        originalX: mapPoint.x,
                        originalY: mapPoint.y,
                        wkid: mapPoint.spatialReference?.wkid
                    },
                    popupTemplate: {
                        title: __t("coordinateMarkerNumber", { number: String(markerNumber) }),
                        content: popupContent
                    } as any
                });

                // Create the number text graphic
                const textGraphic = new Graphic({
                    geometry: point,
                    symbol: numberSymbol,
                    attributes: {
                        type: 'coordinate-text',
                        parentMarker: markerNumber
                    }
                });

                // Add the main graphics first
                mapView.graphics.addMany([markerGraphic, textGraphic]);

                // Create coordinate label graphic (if enabled)
                if (plotSettings.showCoordinateLabels !== false) { // Default to true if undefined

                    // Calculate offset position for label - use a simple pixel-based offset
                    const offsetPixels = plotSettings.labelOffset || 20;
                    const currentScale = mapView.scale;
                    const mapUnitsPerPixel = currentScale / 96 / 39.37; // Convert to map units
                    const offsetMapUnits = offsetPixels * mapUnitsPerPixel;

                    const labelPoint = new Point({
                        x: mapPoint.x + offsetMapUnits,
                        y: mapPoint.y - offsetMapUnits, // Offset down and right
                        spatialReference: mapPoint.spatialReference
                    });

                    // Create label symbol
                    const labelSymbol = new TextSymbol({
                        text: coordinateLabel,
                        color: plotSettings.labelTextColor || '#000000',
                        haloColor: '#ffffff',
                        haloSize: 2,
                        font: {
                            size: plotSettings.labelTextSize || 10,
                            weight: 'normal',
                            family: themeFont
                        },
                        verticalAlignment: 'top',
                        horizontalAlignment: 'left'
                    });

                    const labelGraphic = new Graphic({
                        geometry: labelPoint,
                        symbol: labelSymbol,
                        attributes: {
                            type: 'coordinate-label',
                            parentMarker: markerNumber
                        }
                    });

                    mapView.graphics.add(labelGraphic);
                }

                // Create coordinate marker object
                const newMarker: CoordinateMarker = {
                    id: `marker-${markerNumber}`,
                    number: markerNumber,
                    point: mapPoint.clone(),
                    graphic: markerGraphic,
                    coordinateText: coordinateText
                };

                // Update state
                setState(prev => ({
                    ...prev,
                    coordinateMarkers: [...prev.coordinateMarkers, newMarker],
                    nextMarkerNumber: prev.nextMarkerNumber + 1
                }));
                graphicHistoryRef.current.push({ kind: 'coord', id: newMarker.id });

                // Announce success
                announce(t('coordinateMarkerMarkerNumberPlacedOnMap', { markerNumber: String(markerNumber) }));

            } catch (error) {
                notify(__t("errorCreatingCoordinateMarkerValue1", { value1: error.message }));
            }

        } catch (error) {
            notify(t('errorPlottingCoordinateMessage', { message: String(error.message) }));
        }
    }, [state.contextMenu, state.nextMarkerNumber, props.config?.plotSettings, manualProjectToLatLon, convertToDMS, announce, themeFont]);

    // Plot simple marker function
    const plotSimpleMarker = React.useCallback(() => {
        const { mapPoint } = state.contextMenu;
        const mapView = mapViewRef.current;
        if (!mapView || !mapPoint) return;

        try {
            const markerSettings = props.config?.markerSettings || {
                markerSize: 8,
                markerColor: '#0078ff',
                markerStyle: 'circle',
                markerOutlineColor: '#ffffff',
                markerOutlineWidth: 1,
                markerOpacity: 1,
                markerAngle: 0,
                markerXOffset: 0,
                markerYOffset: 0
            };

            try {
                // NEW: Create enhanced simple marker symbol with all style options
                const markerSymbol = new SimpleMarkerSymbol({
                    color: markerSettings.markerColor,
                    outline: {
                        color: markerSettings.markerOutlineColor || '#ffffff',
                        width: markerSettings.markerOutlineWidth || 1
                    },
                    size: markerSettings.markerSize,
                    style: (markerSettings.markerStyle || 'circle') as any,
                    // Add rotation, offsets
                    angle: markerSettings.markerAngle || 0,
                    xoffset: markerSettings.markerXOffset || 0,
                    yoffset: markerSettings.markerYOffset || 0
                });

                // Apply opacity if supported
                if (markerSettings.markerOpacity !== undefined && markerSettings.markerOpacity !== 1) {
                    markerSymbol.color = [
                        ...markerSymbol.color.toRgb(),
                        markerSettings.markerOpacity
                    ] as any;
                }

                const point = new Point({
                    x: mapPoint.x,
                    y: mapPoint.y,
                    spatialReference: mapPoint.spatialReference
                });

                // Create the marker graphic
                const markerGraphic = new Graphic({
                    geometry: point,
                    symbol: markerSymbol,
                    attributes: {
                        type: 'simple-marker'
                    }
                    // No popup template - just a simple marker
                });

                mapView.graphics.add(markerGraphic);

                // Create simple marker object
                const newMarker: SimpleMarker = {
                    id: `simple-marker-${Date.now()}`,
                    point: mapPoint.clone(),
                    graphic: markerGraphic
                };

                // Update state
                setState(prev => ({
                    ...prev,
                    simpleMarkers: [...prev.simpleMarkers, newMarker]
                }));
                graphicHistoryRef.current.push({ kind: 'marker', id: newMarker.id });

                // Announce success
                announce(t('markerPlacedOnMap'));

            } catch (error) {
                notify(__t("errorCreatingSimpleMarkerValue1", { value1: error.message }));
            }

        } catch (error) {
            notify(t('errorPlottingSimpleMarkerMessage', { message: String(error.message) }));
        }
    }, [state.contextMenu, props.config?.markerSettings, announce]);

    // Clear all coordinate markers
    const clearCoordinateMarkers = React.useCallback(() => {
        const mapView = mapViewRef.current;
        if (!mapView) return;

        // Remove all coordinate graphics from map
        const coordinateGraphics = mapView.graphics.filter((graphic: any) => {
            return graphic.attributes?.type === 'coordinate-marker' ||
                graphic.attributes?.type === 'coordinate-text' ||
                graphic.attributes?.type === 'coordinate-label';
        });

        const count = coordinateGraphics.length;
        mapView.graphics.removeMany(coordinateGraphics.toArray());

        // Reset state
        setState(prev => ({
            ...prev,
            coordinateMarkers: [],
            nextMarkerNumber: 1
        }));

        graphicHistoryRef.current = graphicHistoryRef.current.filter(h => h.kind !== 'coord');
        announce(t('countCoordinateMarkersCleared', { count: String(count) }));
    }, [announce]);

    // Clear all simple markers
    const clearSimpleMarkers = React.useCallback(() => {
        const mapView = mapViewRef.current;
        if (!mapView) return;

        // Remove all simple marker graphics from map
        const simpleMarkerGraphics = mapView.graphics.filter((graphic: any) => {
            return graphic.attributes?.type === 'simple-marker';
        });

        const count = simpleMarkerGraphics.length;
        mapView.graphics.removeMany(simpleMarkerGraphics.toArray());

        // Reset state
        setState(prev => ({
            ...prev,
            simpleMarkers: []
        }));

        graphicHistoryRef.current = graphicHistoryRef.current.filter(h => h.kind !== 'marker');
        announce(t('countMarkersCleared', { count: String(count) }));
    }, [announce]);

    // Clear all graphics
    const clearAllGraphics = React.useCallback(() => {
        const mapView = mapViewRef.current;
        if (!mapView) return;

        // Remove ALL graphics from map (markers + text + measurement labels)
        const allGraphics = mapView.graphics.filter((graphic: any) => {
            return graphic.attributes?.type === 'coordinate-marker' ||
                graphic.attributes?.type === 'coordinate-text' ||
                graphic.attributes?.type === 'coordinate-label' ||
                graphic.attributes?.type === 'simple-marker' ||
                graphic.attributes?.type === 'text-graphic' ||
                graphic.attributes?.type === 'segment-label' ||
                graphic.attributes?.type === 'total-label' ||
                graphic.attributes?.type === 'area-label' ||
                graphic.attributes?.type === 'perimeter-label' ||
                graphic.attributes?.type === 'measurement-graphic';
        });

        const count = allGraphics.length;
        mapView.graphics.removeMany(allGraphics.toArray());

        // Reset all states
        setState(prev => ({
            ...prev,
            coordinateMarkers: [],
            nextMarkerNumber: 1,
            simpleMarkers: [],
            textGraphics: []
        }));
        graphicHistoryRef.current = [];

        announce(t('countGraphicsClearedFromMap', { count: String(count) }));
    }, [announce]);

    // Undo the most recently placed graphic (coordinate marker, simple
    // marker, or text), whichever type it was. Coordinate markers carry
    // companion graphics (number text and coordinate label) tagged with
    // parentMarker, so those are removed with the marker.
    const undoLastGraphic = React.useCallback(() => {
        const mapView = mapViewRef.current;
        if (!mapView) return;
        const last = graphicHistoryRef.current.pop();
        if (!last) { announce(t('nothingToUndo')); return; }

        setState(prev => {
            const next = { ...prev };
            try {
                if (last.kind === 'text') {
                    const item = prev.textGraphics.find(t => t.id === last.id);
                    if (item) {
                        try { mapView.graphics.remove(item.graphic); } catch (e) { /* ignore */ }
                        next.textGraphics = prev.textGraphics.filter(t => t.id !== last.id);
                    }
                } else if (last.kind === 'marker') {
                    const item = prev.simpleMarkers.find(m => m.id === last.id);
                    if (item) {
                        try { mapView.graphics.remove(item.graphic); } catch (e) { /* ignore */ }
                        next.simpleMarkers = prev.simpleMarkers.filter(m => m.id !== last.id);
                    }
                } else if (last.kind === 'coord') {
                    const item = prev.coordinateMarkers.find(m => m.id === last.id);
                    if (item) {
                        const related = mapView.graphics.filter((g: any) =>
                            g === item.graphic || g.attributes?.parentMarker === item.number
                        );
                        try { mapView.graphics.removeMany(related.toArray()); } catch (e) { /* ignore */ }
                        next.coordinateMarkers = prev.coordinateMarkers.filter(m => m.id !== last.id);
                        // If the undone marker was the highest-numbered one, give the
                        // number back so the sequence stays contiguous.
                        if (item.number === prev.nextMarkerNumber - 1) {
                            next.nextMarkerNumber = item.number;
                        }
                    }
                }
            } catch (e) { /* ignore */ }
            return next;
        });
        announce(t('lastGraphicRemoved'));
    }, [announce]);

    // Open the right-click location in Google Maps (satellite context, pin
    // at the point). Uses the same accurate lat/lon that Street View uses.
    const openGoogleMaps = React.useCallback(() => {
        const { mapPoint, projectedLatLon } = state.contextMenu;
        if (!mapViewRef.current || !mapPoint) return;
        const { lat, lon } = projectedLatLon ?? manualProjectToLatLon(mapPoint);
        if (Math.abs(lat) > 90 || Math.abs(lon) > 180) {
            announce(t('unableToOpenGoogleMapsFor'));
            return;
        }
        const url = `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(7)},${lon.toFixed(7)}`;
        window.open(url, '_blank', 'noopener,noreferrer');
        announce(t('openedLocationInGoogleMaps'));
    }, [state.contextMenu, manualProjectToLatLon, announce]);

    const openStreetView = React.useCallback(() => {
        const { mapPoint, projectedLatLon } = state.contextMenu;
        if (!mapViewRef.current || !mapPoint) return;

        // Use pre-computed projectedLatLon (set async on right-click, accurate by the time
        // user clicks the menu item). Fall back to manual math if not yet available.
        const { lat, lon } = projectedLatLon ?? manualProjectToLatLon(mapPoint);

        if (Math.abs(lat) > 90 || Math.abs(lon) > 180) {
            notify(t('invalidCoordinatesCannotOpenStreetView'));
            return;
        }

        const streetViewUrl = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lon}`;
        window.open(streetViewUrl, '_blank');
    }, [state.contextMenu, manualProjectToLatLon]);

    const openPictometryView = React.useCallback(() => {
        const { mapPoint, projectedLatLon } = state.contextMenu;
        if (!mapViewRef.current || !mapPoint || !props.config?.pictometryUrl) return;

        // Use pre-computed projectedLatLon (set async on right-click, accurate by the time
        // user clicks the menu item). Fall back to manual math if not yet available.
        const { lat, lon } = projectedLatLon ?? manualProjectToLatLon(mapPoint);

        if (Math.abs(lat) > 90 || Math.abs(lon) > 180) {
            notify(t('invalidCoordinatesCannotOpenPictometry'));
            return;
        }

        const pictometryUrl = `${props.config.pictometryUrl}?x=${lon.toFixed(14)}&y=${lat.toFixed(14)}`;
        window.open(pictometryUrl, '_blank');
    }, [state.contextMenu, manualProjectToLatLon, props.config?.pictometryUrl]);

    const startMeasurement = React.useCallback(async () => {
        beaconRef.current?.action('measure');
        const mapView = mapViewRef.current;
        if (!mapView) return;

        try {
            if (state.measurementWidget) {
                state.measurementWidget.destroy();
            }

            // Only remove DISTANCE measurement labels, preserve area labels
            const measurementGraphics = mapView.graphics.filter((graphic: any) => {
                return graphic.attributes?.type === 'segment-label' ||
                    graphic.attributes?.type === 'total-label' ||
                    graphic.attributes?.type === 'measurement-graphic';
            });
            mapView.graphics.removeMany(measurementGraphics.toArray());

            const validUnits = ['feet', 'yards', 'miles', 'meters', 'kilometers'];
            const measurementSettings = props.config?.measurementSettings || {
                defaultUnits: 'feet',
                unitDisplay: 'single'
            };

            // Snapshot layers BEFORE the measurement tool is created
            const labelSuppressor = createLabelSuppressor(mapView);
            labelSuppressor.snapshotLayers();

            Promise.all([
                loadArcGISJSAPIModules([
                    'esri/Graphic',
                    'esri/symbols/TextSymbol',
                    'esri/geometry/Point',
                    'esri/geometry/Polyline'
                ]),
                loadLengthAreaMath(),
                whenMeasureComponent('arcgis-distance-measurement-2d')
            ]).then(([[Graphic, TextSymbol, Point, Polyline], geometryEngine]: [any[], any, any]) => {
                try {
                    // <arcgis-distance-measurement-2d> in place of the
                    // DistanceMeasurement2D widget class (deprecated in SDK 5.0).
                    const panel = createMeasurePanel('arcgis-distance-measurement-2d', jimuMapViewRef.current, mapView, validUnits, t('measureDistance'));
                    const distanceMeasurement2D = panel.element;
                    // Set by cleanup(); stops late callbacks from touching a closed tool.
                    let closed = false;

                    // Suppress ESRI's built-in on-map text labels
                    const cancelLabelSuppression = labelSuppressor.startSuppression();

                    let primaryUnit: string = 'feet';
                    let secondaryUnit: string | null = null;

                    if (validUnits.includes(measurementSettings.defaultUnits)) {
                        primaryUnit = measurementSettings.defaultUnits;
                    }

                    if (measurementSettings.unitDisplay === 'both') {
                        switch (primaryUnit) {
                            case 'feet': secondaryUnit = 'meters'; break;
                            case 'meters': secondaryUnit = 'feet'; break;
                            case 'miles': secondaryUnit = 'kilometers'; break;
                            case 'kilometers': secondaryUnit = 'miles'; break;
                            case 'yards': secondaryUnit = 'meters'; break;
                        }
                    }

                    const initializeDistanceUnit = () => {
                        if (closed) return;
                        try {
                            distanceMeasurement2D.unit = primaryUnit;
                        } catch (e) {
                        }
                    };

                    panel.mount();
                    initializeDistanceUnit();

                    // Start drawing as soon as the component has loaded.
                    panel.ready.then(() => {
                        if (closed) return;
                        initializeDistanceUnit();
                        try {
                            Promise.resolve(distanceMeasurement2D.start()).catch((): void => undefined);
                        } catch (e) { /* silent */ }
                    });

                    const formatDistance = (distance: number, unit: string): string => {
                        const num = (n: number) => n.toLocaleString(__locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                        let formatted = `${num(distance)} ${__t(unit)}`;
                        if (secondaryUnit && measurementSettings.unitDisplay === 'both') {
                            const conversions: Record<string, number> = {
                                'feet->meters': 0.3048, 'meters->feet': 3.28084,
                                'miles->kilometers': 1.60934, 'kilometers->miles': 0.621371,
                                'yards->meters': 0.9144, 'meters->yards': 1.09361
                            };
                            const key = `${unit}->${secondaryUnit}`;
                            const factor = conversions[key] ?? 1;
                            const converted = distance * factor;
                            formatted += ` (${num(converted)} ${__t(secondaryUnit)})`;
                        }
                        return formatted;
                    };

                    const createLabel = (pt: EsriPoint, text: string, attrType: string) => {
                        const label = new Graphic({
                            geometry: pt,
                            symbol: new TextSymbol({
                                text,
                                color: [255, 255, 255],
                                haloColor: [0, 0, 0],
                                haloSize: 2,
                                font: { size: 12, family: themeFont, weight: 'bold' },
                                verticalAlignment: 'middle',
                                horizontalAlignment: 'center'
                            }),
                            attributes: { type: attrType }
                        });
                        mapView.graphics.add(label);
                    };

                    const drawLabels = (geometry: EsriGeometry, unit: string) => {
                        const polyline = geometry as EsriPolyline;
                        const path = polyline.paths?.[0];
                        if (!path) return;

                        // The double-click that ends the line adds a second
                        // vertex a pixel or two from the last one. Drop
                        // vertices closer than 3 screen pixels to the one
                        // before, so no "1.96 feet" label lands on the total.
                        const minGap = (Number(mapView.resolution) || 0) * 3;
                        const distinct = path.filter((v: number[], i: number) => {
                            if (i === 0) return true;
                            const prev = path[i - 1];
                            return Math.hypot(v[0] - prev[0], v[1] - prev[1]) > minGap;
                        });

                        const points = distinct.map(([x, y]) => new Point({
                            x, y,
                            spatialReference: polyline.spatialReference || mapView.spatialReference
                        }));

                        let total = 0;

                        // Synchronous distance calculation — no nested require needed.
                        // geometryEngine and Polyline are already loaded from the outer require.
                        // Strategy: geodesicLength (needs WASM, works on Portal) →
                        //           planarLength (no WASM, handles any projected SR) →
                        //           Euclidean math fallback.
                        const calculateAccurateDistance = (point1: any, point2: any, unit: string): number => {
                            try {
                                const line = new Polyline({
                                    paths: [[[point1.x, point1.y], [point2.x, point2.y]]],
                                    spatialReference: point1.spatialReference
                                });

                                // Primary: geodesic (correct for any SR, needs WASM - works on Portal)
                                try {
                                    const geodesic = geometryEngine.geodesicLength(line, unit);
                                    if (geodesic > 0) {
                                        return geodesic;
                                    }
                                } catch (e) {
                                }

                                // Fallback: planar (no WASM, converts units via JSAPI, any projected SR)
                                try {
                                    const planar = geometryEngine.planarLength(line, unit);
                                    if (planar > 0) {
                                        return planar;
                                    }
                                } catch (e) {
                                }

                                // Last resort: Euclidean math
                                const dx = point2.x - point1.x;
                                const dy = point2.y - point1.y;
                                const rawDist = Math.sqrt(dx * dx + dy * dy);
                                const unitConversions: Record<string, number> = {
                                    'feet': 3.28084, 'yards': 1.09361, 'miles': 0.000621371,
                                    'kilometers': 0.001, 'meters': 1
                                };
                                const euclidean = rawDist * (unitConversions[unit] ?? 1);
                                return euclidean;
                            } catch (e) {
                                return 0;
                            }
                        };

                        // Calculate distances for each segment (sync - no await needed)
                        for (let i = 0; i < points.length - 1; i++) {
                            const seg = calculateAccurateDistance(points[i], points[i + 1], unit);
                            total += seg;

                            const mid = new Point({
                                x: (points[i].x + points[i + 1].x) / 2,
                                y: (points[i].y + points[i + 1].y) / 2,
                                spatialReference: mapView.spatialReference
                            });
                            createLabel(mid, formatDistance(seg, unit), 'segment-label');
                        }

                        if (points.length > 1) {
                            const lastPoint = points[points.length - 1];
                            const offset = new Point({
                                x: lastPoint.x,
                                y: lastPoint.y + (mapView.extent.height * 0.01),
                                spatialReference: mapView.spatialReference
                            });
                            createLabel(offset, __t('totalValue', { value: formatDistance(total, unit) }), 'total-label');
                        }
                    };

                    const clearLabels = () => {
                        const labels = mapView.graphics.filter((g: any) =>
                            ['segment-label', 'total-label'].includes(g.attributes?.type)
                        );
                        mapView.graphics.removeMany(labels.toArray());
                    };

                    const watchHandles: EsriWatchHandle[] = [];

                    // The measured line is the component's analysis geometry.
                    // It is replaced on every vertex while drawing and while
                    // the finished line is reshaped.
                    const currentLine = (): any => {
                        try { return distanceMeasurement2D.analysis?.geometry || null; } catch (e) { return null; }
                    };

                    const redrawLabels = () => {
                        if (closed) return;
                        const line = currentLine();
                        clearLabels();
                        if (line) drawLabels(line, distanceMeasurement2D.unit);
                    };

                    // 'ready' = nothing measured, 'measuring' = drawing, 'measured' = done.
                    const onPropertyChange = (evt: any) => {
                        if (closed) return;
                        const name = evt?.detail?.name;
                        if (name === 'state') {
                            const s = distanceMeasurement2D.state;
                            if (s === 'ready') clearLabels();
                            else if (s === 'measured') redrawLabels();
                        } else if (name === 'analysis') {
                            redrawLabels();
                        }
                    };
                    distanceMeasurement2D.addEventListener('arcgisPropertyChange', onPropertyChange);

                    // The analysis only exists once the component has loaded,
                    // so the watches are attached then.
                    panel.ready.then(() => {
                        if (closed) return;
                        watchHandles.push(reactiveUtils.watch(() => currentLine(), (line: any) => {
                            if (!line) return;
                            clearLabels();
                            drawLabels(line, distanceMeasurement2D.unit);
                        }));

                        // A unit picked in the panel lands on the analysis.
                        watchHandles.push(reactiveUtils.watch(() => distanceMeasurement2D.analysis?.unit, () => {
                            const newUnit = distanceMeasurement2D.unit;
                            if (!validUnits.includes(newUnit)) {
                                setTimeout(() => {
                                    if (!closed) distanceMeasurement2D.unit = primaryUnit;
                                }, 50);
                                return;
                            }
                            const line = currentLine();
                            if (!line) return;
                            clearLabels();
                            drawLabels(line, newUnit);
                        }));
                    });

                    const cleanup = () => {
                        closed = true;
                        clearLabels();
                        cancelLabelSuppression();
                        watchHandles.forEach(h => h.remove());
                        try { distanceMeasurement2D.removeEventListener('arcgisPropertyChange', onPropertyChange); } catch (e) { /* ignore */ }
                        panel.destroy();
                        setState(prev => ({ ...prev, isMeasuring: false, measurementWidget: null }));
                    };

                    const handleKey = (e: KeyboardEvent) => {
                        if (e.key === 'Escape') {
                            cleanup();
                            document.removeEventListener('keydown', handleKey);
                        }
                    };
                    document.addEventListener('keydown', handleKey);

                    // Close button under the component, inside the same panel.
                    {
                        const container = document.createElement('div');
                        container.style.cssText = 'display:flex;justify-content:center;gap:8px;margin-top:12px;padding:0 12px 12px;';

                        const closeBtn = createMeasureCloseButton(t('close'));
                        closeBtn.onclick = (e) => {
                            e.preventDefault(); e.stopPropagation();
                            cleanup();
                            document.removeEventListener('keydown', handleKey);
                        };

                        container.appendChild(closeBtn);
                        panel.host.appendChild(container);

                        styleMeasurePanel(panel.host, themeFont);
                    }

                    setState(prev => ({
                        ...prev,
                        isMeasuring: true,
                        measurementWidget: panel as any
                    }));
                } catch (err: any) {
                    // Setting the tool up failed after the modules loaded.
                    beaconRef.current?.error(err, 'measure');
                    announce(t('measureToolFailed'));
                }
            }).catch((err: any) => {
                // The modules did not load. Tell the user; a silent failure
                // here looks like a menu row that does nothing.
                console.warn('[rightclick] Failed to load distance measurement modules:', err);
                beaconRef.current?.error(err, 'measure');
                notify(t('measureToolFailed'));
            });
        } catch (err: any) {
            beaconRef.current?.error(err, 'measure');
        }
    }, [state.measurementWidget, props.config?.measurementSettings]);

    const startAreaMeasurement = React.useCallback(async () => {
        beaconRef.current?.action('measure-area');
        const mapView = mapViewRef.current;
        if (!mapView) return;

        try {
            if (state.areaMeasurementWidget) {
                state.areaMeasurementWidget.destroy();
            }

            // Only remove AREA measurement labels, preserve distance labels
            const areaGraphics = mapView.graphics.filter((graphic: any) => {
                return graphic.attributes?.type === 'area-label' ||
                    graphic.attributes?.type === 'perimeter-label';
            });
            mapView.graphics.removeMany(areaGraphics.toArray());

            const measurementSettings = props.config?.measurementSettings || {
                defaultUnits: 'feet',
                unitDisplay: 'single'
            };

            // Snapshot layers BEFORE the measurement tool is created
            const labelSuppressor = createLabelSuppressor(mapView);
            labelSuppressor.snapshotLayers();

            Promise.all([
                loadArcGISJSAPIModules([
                    'esri/Graphic',
                    'esri/symbols/TextSymbol',
                    'esri/geometry/Point'
                ]),
                loadLengthAreaMath(),
                whenMeasureComponent('arcgis-area-measurement-2d')
            ]).then(([[Graphic, TextSymbol, Point], geometryEngine]: [any[], any, any]) => {
                try {
                    const validAreaUnits = ['square-feet', 'square-yards', 'square-miles', 'square-meters', 'square-kilometers', 'acres'];
                    // <arcgis-area-measurement-2d> in place of the
                    // AreaMeasurement2D widget class (deprecated in SDK 5.0).
                    const panel = createMeasurePanel('arcgis-area-measurement-2d', jimuMapViewRef.current, mapView, validAreaUnits, t('measureArea'));
                    const measurement = panel.element;
                    // Set by cleanup(); stops late callbacks from touching a closed tool.
                    let closed = false;

                    // Suppress ESRI's built-in on-map text labels
                    const cancelLabelSuppression = labelSuppressor.startSuppression();

                    let primaryUnit: string;
                    let secondaryUnit: string | null = null;

                    switch (measurementSettings.defaultUnits) {
                        case 'feet': primaryUnit = 'square-feet'; break;
                        case 'meters': primaryUnit = 'square-meters'; break;
                        case 'miles': primaryUnit = 'square-miles'; break;
                        case 'kilometers': primaryUnit = 'square-kilometers'; break;
                        case 'yards': primaryUnit = 'square-yards'; break;
                        default: primaryUnit = 'square-feet';
                    }

                    if (measurementSettings.unitDisplay === 'both') {
                        switch (measurementSettings.defaultUnits) {
                            case 'feet': secondaryUnit = 'square-meters'; break;
                            case 'meters': secondaryUnit = 'square-feet'; break;
                            case 'miles': secondaryUnit = 'square-kilometers'; break;
                            case 'kilometers': secondaryUnit = 'square-miles'; break;
                            case 'yards': secondaryUnit = 'square-meters'; break;
                        }
                    }

                    const initializeUnit = () => {
                        if (closed) return;
                        try {
                            measurement.unit = primaryUnit;
                        } catch (e) {
                        }
                    };

                    // --- Custom area label helpers ---
                    const unitDisplayNames: Record<string, string> = {
                        'square-feet': __t("unitSqFt"), 'square-meters': __t("unitSqM"),
                        'square-miles': __t("unitSqMi"), 'square-kilometers': __t("unitSqKm"),
                        'square-yards': __t("unitSqYd"), 'acres': __t("unitAcres")
                    };

                    const areaConversions: Record<string, number> = {
                        'square-feet->square-meters': 0.092903,
                        'square-meters->square-feet': 10.7639,
                        'square-miles->square-kilometers': 2.58999,
                        'square-kilometers->square-miles': 0.386102,
                        'square-yards->square-meters': 0.836127,
                        'square-meters->square-yards': 1.19599
                    };

                    const formatArea = (area: number, unit: string): string => {
                        const displayUnit = unitDisplayNames[unit] || unit;
                        let formatted = `${area.toLocaleString(__locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${displayUnit}`;
                        if (secondaryUnit && measurementSettings.unitDisplay === 'both') {
                            const key = `${unit}->${secondaryUnit}`;
                            const factor = areaConversions[key] ?? 1;
                            const converted = area * factor;
                            const secDisplay = unitDisplayNames[secondaryUnit] || secondaryUnit;
                            formatted += ` (${converted.toLocaleString(__locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${secDisplay})`;
                        }
                        return formatted;
                    };

                    const formatPerimeter = (perim: number, unit: string): string => {
                        const linearUnitMap: Record<string, string> = {
                            'square-feet': 'feet', 'square-meters': 'meters',
                            'square-miles': 'miles', 'square-kilometers': 'kilometers',
                            'square-yards': 'yards', 'acres': 'feet'
                        };
                        const linearUnit = linearUnitMap[unit] || 'feet';
                        return __t("perimeterValue", { value: perim.toLocaleString(__locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }), unit: __t(linearUnit) });
                    };

                    const createAreaLabel = (pt: EsriPoint, text: string, attrType: string) => {
                        const label = new Graphic({
                            geometry: pt,
                            symbol: new TextSymbol({
                                text,
                                color: [255, 255, 255],
                                haloColor: [0, 0, 0],
                                haloSize: 2,
                                font: { size: 12, family: themeFont, weight: 'bold' },
                                verticalAlignment: 'middle',
                                horizontalAlignment: 'center'
                            }),
                            attributes: { type: attrType }
                        });
                        mapView.graphics.add(label);
                    };

                    const clearAreaLabels = () => {
                        const labels = mapView.graphics.filter((g: any) =>
                            ['area-label', 'perimeter-label'].includes(g.attributes?.type)
                        );
                        mapView.graphics.removeMany(labels.toArray());
                    };

                    const drawAreaLabels = (m: any, unit: string) => {
                        clearAreaLabels();
                        try {
                            const geometry = m?.geometry;
                            if (!geometry) return;

                            // Compute area directly from geometry using geometryEngine
                            // so we get the correct value in the requested unit.
                            // m.area is in the map's native SR units (sq meters for UTM)
                            // regardless of the widget's unit setting.
                            // Strategy: geodesicArea (needs WASM, works on Portal) →
                            //           planarArea (no WASM, any projected SR)
                            let area = 0;
                            try {
                                area = Math.abs(geometryEngine.geodesicArea(geometry, unit as any));
                            } catch (_) { /* WASM not available in local dev */ }
                            if (!area) {
                                try {
                                    area = Math.abs(geometryEngine.planarArea(geometry, unit as any));
                                } catch (_) { /* silent */ }
                            }
                            if (!area) return;

                            // Perimeter: use planarLength on the polygon's rings as a polyline
                            let perimeterLength = 0;
                            try {
                                const linearUnitMap: Record<string, string> = {
                                    'square-feet': 'feet', 'square-meters': 'meters',
                                    'square-miles': 'miles', 'square-kilometers': 'kilometers',
                                    'square-yards': 'yards', 'acres': 'feet'
                                };
                                const linearUnit = linearUnitMap[unit] || 'feet';
                                try {
                                    perimeterLength = geometryEngine.geodesicLength(geometry, linearUnit as any);
                                } catch (_) {
                                    perimeterLength = geometryEngine.planarLength(geometry, linearUnit as any);
                                }
                            } catch (_) { /* silent */ }

                            let centroid: EsriPoint | null = null;
                            if (geometry.centroid) {
                                centroid = geometry.centroid;
                            } else if (geometry.extent) {
                                centroid = geometry.extent.center;
                            }
                            if (!centroid) return;

                            createAreaLabel(centroid, __t('areaValue', { value: formatArea(area, unit) }), 'area-label');

                            if (perimeterLength > 0) {
                                const offset = new Point({
                                    x: centroid.x,
                                    y: centroid.y - (mapView.extent.height * 0.02),
                                    spatialReference: mapView.spatialReference
                                });
                                createAreaLabel(offset, formatPerimeter(perimeterLength, unit), 'perimeter-label');
                            }
                        } catch (e) {
                        }
                    };
                    // --- End custom area label helpers ---

                    panel.mount();
                    initializeUnit();

                    // Close button under the component, inside the same panel.
                    {
                        const container = document.createElement('div');
                        container.style.cssText = 'display:flex;justify-content:center;gap:8px;margin-top:12px;padding:0 12px 12px;';

                        const closeBtn = createMeasureCloseButton(t('close'));
                        closeBtn.onclick = (e) => {
                            e.preventDefault(); e.stopPropagation();
                            cleanup();
                            document.removeEventListener('keydown', handleKeyPress);
                        };

                        container.appendChild(closeBtn);
                        panel.host.appendChild(container);

                        styleMeasurePanel(panel.host, themeFont);
                    }

                    // Watch for measurement updates to draw custom labels
                    const areaWatchHandles: EsriWatchHandle[] = [];

                    // The measured polygon is the component's analysis geometry.
                    // It is replaced on every vertex while drawing and while
                    // the finished polygon is reshaped.
                    const currentPolygon = (): any => {
                        try { return measurement.analysis?.geometry || null; } catch (e) { return null; }
                    };

                    const redrawAreaLabels = () => {
                        if (closed) return;
                        const polygon = currentPolygon();
                        if (polygon) drawAreaLabels({ geometry: polygon }, measurement.unit);
                        else clearAreaLabels();
                    };

                    // 'ready' = nothing measured, 'measuring' = drawing, 'measured' = done.
                    const onPropertyChange = (evt: any) => {
                        if (closed) return;
                        const name = evt?.detail?.name;
                        if (name === 'state') {
                            const s = measurement.state;
                            if (s === 'ready') clearAreaLabels();
                            else if (s === 'measured') redrawAreaLabels();
                        } else if (name === 'analysis') {
                            redrawAreaLabels();
                        }
                    };
                    measurement.addEventListener('arcgisPropertyChange', onPropertyChange);

                    // The analysis only exists once the component has loaded,
                    // so drawing starts and the watches are attached then.
                    panel.ready.then(() => {
                        if (closed) return;
                        initializeUnit();
                        try {
                            Promise.resolve(measurement.start()).catch((): void => undefined);
                        } catch (e) { /* silent */ }

                        areaWatchHandles.push(reactiveUtils.watch(() => currentPolygon(), (polygon: any) => {
                            if (!polygon) return;
                            drawAreaLabels({ geometry: polygon }, measurement.unit);
                        }));

                        // A unit picked in the panel lands on the analysis.
                        areaWatchHandles.push(reactiveUtils.watch(() => measurement.analysis?.unit, () => {
                            const newUnit = measurement.unit;
                            if (!validAreaUnits.includes(newUnit)) {
                                setTimeout(() => {
                                    if (!closed) measurement.unit = primaryUnit;
                                }, 50);
                                return;
                            }
                            const polygon = currentPolygon();
                            if (polygon) drawAreaLabels({ geometry: polygon }, newUnit);
                        }));
                    });

                    setState(prevState => ({
                        ...prevState,
                        isMeasuringArea: true,
                        areaMeasurementWidget: panel as any
                    }));

                    const cleanup = () => {
                        closed = true;
                        clearAreaLabels();
                        cancelLabelSuppression();
                        areaWatchHandles.forEach(h => h.remove());
                        try { measurement.removeEventListener('arcgisPropertyChange', onPropertyChange); } catch (e) { /* ignore */ }
                        panel.destroy();
                        setState(prevState => ({
                            ...prevState,
                            isMeasuringArea: false,
                            areaMeasurementWidget: null
                        }));
                    };

                    const handleKeyPress = (event: KeyboardEvent) => {
                        if (event.key === 'Escape') {
                            cleanup();
                            document.removeEventListener('keydown', handleKeyPress);
                        }
                    };
                    document.addEventListener('keydown', handleKeyPress);

                } catch (error) {
                    beaconRef.current?.error(error, 'measure-area');
                    announce(t('measureToolFailed'));
                }
            }).catch((error: any) => {
                console.warn('[rightclick] Failed to load area measurement modules:', error);
                beaconRef.current?.error(error, 'measure-area');
                notify(t('measureToolFailed'));
            });

        } catch (error) {
            beaconRef.current?.error(error, 'measure-area');
        }
    }, [state.areaMeasurementWidget, props.config?.measurementSettings]);

    const queryFeatureLayer = React.useCallback(async (
        layer: FeatureLayerConfig,
        mapPoint: EsriPoint,
        signal?: AbortSignal
    ): Promise<{ layerName: string; features: any[]; layerUrl: string }> => {
        try {
            const whatsHereSettings = props.config?.whatsHereSettings || {};

            // Use the original map point coordinate system for the query
            let queryPoint = mapPoint;

            // Only project if a specific target WKID is configured
            if (props.config?.reverseGeocodeWkid && props.config.reverseGeocodeWkid !== mapPoint.spatialReference?.wkid) {
                try {
                    queryPoint = await projectToSpatialReference(mapPoint, props.config.reverseGeocodeWkid);
                } catch (projectionError) {
                    queryPoint = mapPoint;
                }
            }

            const queryUrl = `${layer.url}/query`;

            // Create geometry object properly
            const geometryObj = {
                x: queryPoint.x,
                y: queryPoint.y,
                spatialReference: {
                    wkid: queryPoint.spatialReference?.wkid || 4326
                }
            };

            // Ensure proper spatial relationship values
            const defaultSpatialRel = whatsHereSettings.spatialRelationship || 'esriSpatialRelIntersects';

            // Validate and fix spatial relationship values
            const validSpatialRel = defaultSpatialRel.startsWith('esriSpatialRel')
                ? defaultSpatialRel
                : `esriSpatialRel${defaultSpatialRel.charAt(0).toUpperCase()}${defaultSpatialRel.slice(1)}`;

            const spatialRelationships = [
                validSpatialRel,
                'esriSpatialRelIntersects',
                'esriSpatialRelContains',
                'esriSpatialRelWithin'
            ];

            // Try without distance first, then with distance, then with simplified parameters
            const queryAttempts = [];

            // Attempt 1: Basic query
            queryAttempts.push({
                geometry: JSON.stringify(geometryObj),
                geometryType: 'esriGeometryPoint',
                spatialRel: spatialRelationships[0],
                outFields: (layer.fields && layer.fields.length > 0) ? layer.fields.join(',') : '*',
                // Always return geometry — needed for highlight + Zoom-to.
                // The whatsHereSettings.includeGeometry flag is now ignored
                // for these queries (it predates those features).
                returnGeometry: 'true',
                resultRecordCount: (whatsHereSettings.maxResults || 10).toString(),
                f: 'json'
            });

            // Attempt 2: With buffer if configured
            if (whatsHereSettings.searchRadius && whatsHereSettings.searchRadius > 0) {
                queryAttempts.push({
                    geometry: JSON.stringify(geometryObj),
                    geometryType: 'esriGeometryPoint',
                    spatialRel: spatialRelationships[0],
                    outFields: (layer.fields && layer.fields.length > 0) ? layer.fields.join(',') : '*',
                    returnGeometry: 'true',
                    resultRecordCount: (whatsHereSettings.maxResults || 10).toString(),
                    distance: whatsHereSettings.searchRadius.toString(),
                    units: 'esriSRUnit_Meter',
                    f: 'json'
                });
            }

            // Attempt 3: Simplified query with just coordinates
            queryAttempts.push({
                geometry: `${queryPoint.x},${queryPoint.y}`,
                geometryType: 'esriGeometryPoint',
                spatialRel: 'esriSpatialRelIntersects',
                outFields: '*',
                returnGeometry: 'false',
                f: 'json'
            });

            // Attempt 4: Using envelope instead of point
            const tolerance = 1; // 1 meter tolerance
            const envelope = {
                xmin: queryPoint.x - tolerance,
                ymin: queryPoint.y - tolerance,
                xmax: queryPoint.x + tolerance,
                ymax: queryPoint.y + tolerance,
                spatialReference: { wkid: queryPoint.spatialReference?.wkid || 4326 }
            };

            queryAttempts.push({
                geometry: JSON.stringify(envelope),
                geometryType: 'esriGeometryEnvelope',
                spatialRel: 'esriSpatialRelIntersects',
                outFields: (layer.fields && layer.fields.length > 0) ? layer.fields.join(',') : '*',
                returnGeometry: 'false',
                f: 'json'
            });

            let lastError = null;

            for (let attemptIndex = 0; attemptIndex < queryAttempts.length; attemptIndex++) {
                const queryParams = queryAttempts[attemptIndex];
                const params: Record<string, string> = { ...queryParams };
                // Add ordering if specified
                const orderBy = safeOrderBy(whatsHereSettings.orderBy);
                if (orderBy) {
                    params.orderByFields = orderBy;
                }
                try {
                    // esriRequest, not fetch: the query runs as the signed-in
                    // user (token added for a secured service, never in the
                    // address) and stops when a newer search replaces it.
                    const response: any = await esriRequest(queryUrl, { query: params, responseType: 'json', signal });
                    const json = response?.data || {};
                    if (json.error) {
                        lastError = new Error(`[${json.error.code || 'Unknown'}] ${json.error.message || `Query failed for layer ${layer.name}`}`);
                        continue; // Try next attempt
                    }
                    return {
                        layerName: layer.name,
                        features: (json.features || []).map((f: any) => {
                            // REST responses give plain JSON for geometry —
                            // hydrate to a real Esri Geometry instance so
                            // highlight + zoom-to can use it directly. The
                            // top-level json.spatialReference is the shared
                            // SR for the response when individual features
                            // omit it (very common).
                            let geom: any = null;
                            if (f?.geometry) {
                                try {
                                    const withSr = (f.geometry.spatialReference || json.spatialReference)
                                        ? { ...f.geometry, spatialReference: f.geometry.spatialReference || json.spatialReference }
                                        : f.geometry;
                                    geom = (geometryJsonUtils as any).fromJSON(withSr);
                                } catch (_) { geom = null; }
                            }
                            return {
                                attributes: f.attributes || {},
                                geometry: geom
                            };
                        }),
                        layerUrl: layer.url
                    };
                } catch (error) {
                    if (isAbortError(error)) throw error;
                    lastError = error;
                }
            }

            // If we get here, all attempts failed
            throw lastError || new Error(`All query attempts failed for layer ${layer.name}`);

        } catch (error) {
            // A cancelled search is not a failed layer; let the caller drop it.
            if (isAbortError(error)) throw error;
            // Return empty result instead of throwing to prevent breaking other layers
            return { layerName: layer.name, features: [], layerUrl: layer.url };
        }
    }, [projectToSpatialReference, props.config]);

    const generatePopupContent = React.useCallback((results: Array<{ layerName: string; features: any[]; layerUrl: string }>): string => {
        const uiSettings = props.config?.uiSettings || {};
        const showLayerNames = uiSettings.showLayerNames !== false;
        const groupByLayer = uiSettings.groupByLayer !== false;
        const showFieldAliases = uiSettings.showFieldAliases !== false;

        let content = '';

        results.forEach(({ layerName, features, layerUrl }, layerIndex) => {
            if (features.length === 0) return;

            if (showLayerNames && groupByLayer) {
                content += `
                    <div style="
                        font-weight: 600; 
                        color: ${rcPalette.text}; 
                        margin: ${layerIndex > 0 ? '20px' : '0px'} 0 12px 0; 
                        padding-bottom: 6px;
                        border-bottom: 2px solid ${rcPalette.primary};
                        font-size: 15px;
                        text-transform: uppercase;
                        letter-spacing: 0.5px;
                    ">
                        ${layerName}
                    </div>
                `;
            }

            features.forEach((feature, featureIndex) => {
                const attributes = feature.attributes;

                if (!groupByLayer && showLayerNames) {
                    content += `
                        <div style="
                            display: flex;
                            align-items: flex-start;
                            margin-bottom: 8px;
                            padding: 6px 0;
                            border-bottom: 1px solid ${rcPalette.divider};
                        ">
                            <div style="
                                font-weight: 600;
                                color: ${rcPalette.primary};
                                white-space: nowrap;
                                flex-shrink: 0;
                                min-width: 60px;
                                font-size: 13px;
                            ">
                                Layer:
                            </div>
                            <div style="
                                color: ${rcPalette.text};
                                word-wrap: break-word;
                                flex: 1;
                                margin-left: 8px;
                                font-size: 13px;
                            ">
                                ${layerName}
                            </div>
                        </div>
                    `;
                }

                const filteredAttributes = Object.entries(attributes).filter(([fieldName, value]) => {
                    if (['OBJECTID', 'FID', 'SHAPE', 'Shape', 'GlobalID', 'GLOBALID'].includes(fieldName)) {
                        return false;
                    }
                    return value !== null && value !== undefined && value !== '';
                });

                filteredAttributes.forEach(([fieldName, value]) => {
                    const displayName = getFieldDisplayName(fieldName, layerUrl, showFieldAliases);
                    const formattedValue = formatFieldValue(value, fieldName);

                    content += `
                        <div style="
                            display: flex;
                            align-items: flex-start;
                            margin-bottom: 6px;
                            padding: 2px 0;
                            min-height: 20px;
                        ">
                            <div style="
                                font-weight: 600;
                                color: ${rcPalette.primary};
                                white-space: nowrap;
                                flex-shrink: 0;
                                min-width: 120px;
                                font-size: 13px;
                                line-height: 1.4;
                            ">
                                ${displayName}:
                            </div>
                            <div style="
                                color: ${rcPalette.text};
                                word-wrap: break-word;
                                flex: 1;
                                margin-left: 8px;
                                font-size: 13px;
                                line-height: 1.4;
                            ">
                                ${formattedValue}
                            </div>
                        </div>
                    `;
                });

                if (featureIndex < features.length - 1) {
                    content += `<div style="margin: 16px 0; border-bottom: 1px solid ${rcPalette.divider};"></div>`;
                }
            });
        });

        return content || `<div style="color: ${rcPalette.textSecondary}; font-style: italic; text-align: center; padding: 20px;">${escapePopupHtml(__t("whNoFeatures"))}</div>`;
    }, [props.config?.uiSettings, state.layerFieldMetadata]);

    const getFieldDisplayName = React.useCallback((fieldName: string, layerUrl: string, useAliases: boolean): string => {
        if (!useAliases) return fieldName;

        const fieldMetadata = state.layerFieldMetadata[layerUrl]?.[fieldName];
        if (fieldMetadata?.alias && fieldMetadata.alias !== fieldName) {
            return fieldMetadata.alias;
        }

        const layer = props.config?.featureLayers?.find(l => l.url === layerUrl);
        if (layer?.aliasFields?.[fieldName]) {
            return layer.aliasFields[fieldName];
        }

        // Fallback display names for common system fields, used only when the
        // layer itself gives the field no alias. Values are translation keys.
        const commonAliases: Record<string, string> = {
            'OBJECTID': 'aliasObjectId',
            'ObjectID': 'aliasObjectId',
            'FID': 'aliasFeatureId',
            'SHAPE': 'aliasGeometry',
            'Shape': 'aliasGeometry',
            'SHAPE_Area': 'aliasArea',
            'SHAPE_Length': 'aliasLength',
            'Shape_Area': 'aliasArea',
            'Shape_Length': 'aliasLength',
            'CREATED_DATE': 'aliasCreatedDate',
            'LAST_EDITED_DATE': 'aliasLastModified',
            'CreationDate': 'aliasCreatedDate',
            'EditDate': 'aliasLastModified',
            'GlobalID': 'aliasGlobalId',
            'GLOBALID': 'aliasGlobalId',
            'NAME': 'aliasName',
            'Name': 'aliasName',
            'TYPE': 'aliasType',
            'Type': 'aliasType',
            'STATUS': 'aliasStatus',
            'Status': 'aliasStatus',
            'DESCRIPTION': 'aliasDescription',
            'Description': 'aliasDescription',
            'ADDRESS': 'aliasAddress',
            'Address': 'aliasAddress',
            'CITY': 'aliasCity',
            'City': 'aliasCity',
            'STATE': 'aliasState',
            'State': 'aliasState',
            'ZIP': 'aliasZipCode',
            'ZIPCODE': 'aliasZipCode',
            'ZIP_CODE': 'aliasZipCode',
            'PHONE': 'aliasPhone',
            'Phone': 'aliasPhone',
            'EMAIL': 'aliasEmail',
            'Email': 'aliasEmail',
            'URL': 'aliasWebsite',
            'WEBSITE': 'aliasWebsite',
            'Website': 'aliasWebsite',
            'TRACTCE20': 'aliasCensusTract',
            'NAMELSAD20': 'aliasCensusTractName',
            'TOTALPOP': 'aliasTotalPopulation',
            'GEOID20': 'aliasGeographicId'
        };

        if (commonAliases[fieldName]) {
            return __t(commonAliases[fieldName]);
        }

        const lowerFieldName = fieldName.toLowerCase();
        const matchingKey = Object.keys(commonAliases).find(key => key.toLowerCase() === lowerFieldName);
        if (matchingKey) {
            return __t(commonAliases[matchingKey]);
        }

        return fieldName
            .replace(/_/g, ' ')
            .replace(/([A-Z])/g, ' $1')
            .replace(/\s+/g, ' ')
            .trim()
            .replace(/\b\w/g, l => l.toUpperCase());
    }, [props.config?.featureLayers, state.layerFieldMetadata]);

    const formatFieldValue = React.useCallback((value: any, fieldName: string): string => {
        if (value === null || value === undefined) return '';

        if (fieldName.toLowerCase().includes('date') || fieldName.toLowerCase().includes('time')) {
            try {
                const date = new Date(value);
                if (!isNaN(date.getTime())) {
                    return date.toLocaleDateString(__locale()) + ' ' + date.toLocaleTimeString(__locale());
                }
            } catch (e) {
                // Fall through to default formatting
            }
        }

        if (typeof value === 'number') {
            if (fieldName.toLowerCase().includes('area')) {
                return __t("valueSqUnits", { value: value.toLocaleString(__locale()) });
            } else if (fieldName.toLowerCase().includes('length') || fieldName.toLowerCase().includes('distance')) {
                return __t("valueUnits", { value: value.toLocaleString(__locale()) });
            } else if (value % 1 !== 0) {
                return value.toFixed(2);
            } else {
                return value.toLocaleString(__locale());
            }
        }

        return String(value);
    }, []);

    // ─── What's Here: the layers that are on right now ──────────────────────
    // Every layer that is switched on (in Esri's Map Layers widget, the GIS
    // Division's Map Layers Custom, or anything else that sets layer.visible),
    // drawn at the current scale, and queryable: FeatureLayers, map service
    // sublayers at any depth, GroupLayer members, subtype group layers,
    // GeoJSON / CSV / OGC / WFS layers. The walk lives in lib/layerWalk.ts and
    // reads the live map on every call, so nothing goes stale. The What's
    // Here layer selection is read through latestConfigRef for the same
    // reason: this function is stable, and a closure would freeze the first
    // render's config.
    const latestConfigRef = React.useRef(props.config);
    latestConfigRef.current = props.config;

    const layerViewLookup = (mv: any): ((layer: any) => any) => {
        const byLayer = new Map<any, any>();
        for (const lv of itemsOf(mv?.allLayerViews)) if (lv?.layer) byLayer.set(lv.layer, lv);
        return (layer: any) => byLayer.get(layer) || null;
    };

    const entryName = (e: QueryableLayerEntry): string =>
        e.name || (e.mapLayer?.id !== undefined && e.mapLayer?.id !== null
            ? __t("sublayerValue", { value: e.mapLayer.id })
            : __t("layerFallbackName"));

    const collectQueryableLayersFromMap = React.useCallback((): QueryableLayerEntry[] => {
        const mv: any = mapViewRef.current;
        if (!mv?.map) return [];
        const sel = (latestConfigRef.current as any)?.whatsHereLayerSelection;
        return collectQueryableLayers(mv.map, {
            scale: mv.scale || 0,
            layerViewFor: layerViewLookup(mv),
            include: makeSelectionFilter(mv.map, sel)
        }).map(e => ({ ...e, name: entryName(e) }));
    }, []);

    // Query a single discovered layer entry at the click point using the
    // layer's native queryFeatures() — works uniformly across FeatureLayer,
    // MapImageLayer sublayer, GeoJSONLayer, CSVLayer, WFSLayer, etc., and
    // automatically reprojects geometry as needed.
    const queryLayerEntryAtPoint = React.useCallback(async (
        entry: { name: string; mapLayer: any; layerUrl: string; popupEnabled: boolean; extraWhere?: string },
        mapPoint: EsriPoint,
        signal?: AbortSignal
    ): Promise<{ layerName: string; features: any[]; layerUrl: string; popupEnabled: boolean; mapLayer: any }> => {
        const whatsHereSettings = (latestConfigRef.current as any)?.whatsHereSettings || {};
        const maxResults = whatsHereSettings.maxResults || 10;

        const result = {
            layerName: entry.name,
            features: [] as any[],
            layerUrl: entry.layerUrl,
            popupEnabled: entry.popupEnabled,
            mapLayer: entry.mapLayer
        };

        try {
            // Some layers need to be "loaded" before queryFeatures will work
            // (especially sublayers fetched on-demand from a MapServer).
            if (typeof entry.mapLayer.load === 'function' && entry.mapLayer.loadStatus !== 'loaded') {
                try { await entry.mapLayer.load(); } catch (_) { /* keep going */ }
            }

            // Click tolerance. A configured search radius always wins.
            // Otherwise polygons need none (a click inside intersects), and
            // points and lines get about 12 screen pixels, converted to map
            // units at the current zoom, so a near miss still hits.
            const mv: any = mapViewRef.current;
            const POINT_LINE_PIXEL_TOLERANCE = 12;
            const FALLBACK_TOLERANCE_METERS = 10;
            const layerGeomType = String(entry.mapLayer?.geometryType || '').toLowerCase();
            const needsDefaultTolerance = layerGeomType.indexOf('point') >= 0 || layerGeomType.indexOf('line') >= 0;
            let distanceMeters = 0;
            if (whatsHereSettings.searchRadius && whatsHereSettings.searchRadius > 0) {
                distanceMeters = whatsHereSettings.searchRadius;
            } else if (needsDefaultTolerance) {
                const resolution = mv?.resolution || 0;
                distanceMeters = resolution > 0 ? resolution * POINT_LINE_PIXEL_TOLERANCE : FALLBACK_TOLERANCE_METERS;
            }

            // The query carries what shapes the layer on screen: its
            // definition expression, a filter set by another widget, the
            // subtypes switched on, and the time slider.
            const q = buildPointQuery(entry.mapLayer, {
                point: mapPoint,
                distanceMeters,
                maxResults,
                orderBy: whatsHereSettings.orderBy,
                layerView: mv ? layerViewLookup(mv)(entry.mapLayer) : null,
                viewTimeExtent: mv?.timeExtent,
                extraWhere: entry.extraWhere
            });

            const fs = await entry.mapLayer.queryFeatures(q, { signal });
            result.features = (fs?.features || []).map((g: any) => ({
                // Plain attributes plus the real Geometry, which the highlight
                // and Zoom to pass straight to the Maps SDK.
                attributes: g?.attributes || {},
                geometry: g?.geometry || null
            }));
        } catch (_e) {
            // A cancelled search is not a failed layer; let the caller drop it.
            if (isAbortError(_e)) throw _e;
            // Some sublayers (raster, etc.) advertise queryFeatures but fail
            // when actually called; leave features empty.
        }

        return result;
    }, []);

    // ─── What's Here: master/detail popup helpers ───────────────────────────
    // The original implementation rendered every queried feature inline in a
    // single popup. This enhancement instead shows a clickable list of features
    // grouped by layer; clicking a feature opens a detail view (only if the
    // underlying map layer has popups enabled) with a "Back" button that
    // returns to the master list.

    // Escape values for safe interpolation into popup HTML.
    const escapePopupHtml = React.useCallback((s: any): string => {
        return String(s ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }, []);

    // Find the live map layer that corresponds to a configured FeatureLayerConfig
    // URL. Handles both standalone FeatureLayers and sublayers inside a
    // MapImageLayer. Returns null when no match is found.
    const findMapLayerByUrl = React.useCallback((layerUrl: string): any | null => {
        const mv = mapViewRef.current;
        if (!mv?.map || !layerUrl) return null;
        const normalize = (u: string) => (u || '').replace(/\/+$/, '').toLowerCase();
        const target = normalize(layerUrl);
        const all = (mv.map as any).allLayers?.items || [];

        for (const layer of all) {
            if (layer?.url && normalize(layer.url) === target) return layer;
            // MapImageLayer / TiledLayer with sublayers: each sublayer is a service layer (.../MapServer/<id>)
            const sublayers = (layer as any)?.sublayers?.items || (layer as any)?.allSublayers?.items || [];
            for (const sub of sublayers) {
                const subUrl = sub?.url ? sub.url : (layer?.url && sub?.id !== undefined ? `${layer.url.replace(/\/+$/, '')}/${sub.id}` : null);
                if (subUrl && normalize(subUrl) === target) return sub;
            }
        }
        return null;
    }, []);

    // Whether the live map layer corresponding to a configured URL has popups
    // enabled. When the layer cannot be found (e.g. it's not in the current
    // webmap) we default to true since the layer was deliberately configured
    // for "What's Here" — the user clearly wants its features inspectable.
    const isPopupEnabledForLayerUrl = React.useCallback((layerUrl: string): boolean => {
        const mapLayer = findMapLayerByUrl(layerUrl);
        if (!mapLayer) return true;
        // popupEnabled is the canonical flag. Some layer types (e.g. sublayers)
        // use the same name; both honored.
        if (mapLayer.popupEnabled === false) return false;
        return true;
    }, [findMapLayerByUrl]);

    // Pick a short, human-readable label for a feature row in the master list.
    // Esri's order: the popupTemplate.title (with {field} substitution), the
    // first column of the attribute table template, a field the labels use,
    // then displayField (lib/featureLabel.ts). After that, well-known name
    // fields, then the first non-system value, then the object id.
    const getFeatureRowLabel = React.useCallback((feature: any, layerUrl: string, mapLayerOverride?: any): string => {
        const attrs = feature?.attributes || {};
        const mapLayer = mapLayerOverride || findMapLayerByUrl(layerUrl);

        // popupTemplate.title with {field} substitution
        const tpl = mapLayer?.popupTemplate?.title;
        if (tpl && typeof tpl === 'string' && tpl.indexOf('{') !== -1) {
            const filled = tpl.replace(/\{([^}]+)\}/g, (_match: string, name: string) => {
                const key = name.trim();
                const v = attrs[key];
                return (v !== undefined && v !== null && v !== '') ? String(v) : '';
            }).trim();
            // Reject if substitution left nothing meaningful behind (e.g. just punctuation)
            if (filled && /[A-Za-z0-9]/.test(filled)) return filled;
        }

        // Attribute table template, labeling field, displayField.
        for (const field of labelFieldCandidates(mapLayer)) {
            const v = attributeValue(attrs, field);
            if (v !== undefined && v !== null && String(v).trim() !== '') return String(v);
        }

        // Preferred display field names
        const preferredKeys = [
            'NAME', 'Name', 'name',
            'FULLNAME', 'FullName', 'Fullname',
            'LABEL', 'Label',
            'TITLE', 'Title',
            'PARCEL', 'PARCEL_NUM', 'PARCEL_NO', 'PARCELNO', 'PARCEL_ID', 'PARCELID',
            'ADDRESS', 'Address', 'FULL_ADDRESS', 'SITE_ADDRESS',
            'BUSINESS_NAME', 'OWNER', 'OWNER_NAME',
            'DESCRIPTION', 'Description', 'DESC',
            'STREET', 'STREET_NAME'
        ];
        for (const k of preferredKeys) {
            const v = attrs[k];
            if (v !== undefined && v !== null && String(v).trim() !== '') return String(v);
        }

        // First non-system string value
        const systemFields = new Set(['OBJECTID', 'ObjectID', 'FID', 'SHAPE', 'Shape', 'GlobalID', 'GLOBALID']);
        for (const [k, v] of Object.entries(attrs)) {
            if (systemFields.has(k)) continue;
            if (typeof v === 'string' && v.trim() !== '') return v;
            if (typeof v === 'number' && !isNaN(v)) return String(v);
        }

        const oidField = mapLayer?.objectIdField;
        const oid = (oidField ? attributeValue(attrs, oidField) : undefined) ?? attrs.OBJECTID ?? attrs.ObjectID ?? attrs.FID;
        return oid !== undefined && oid !== null ? __t("featureNumber", { id: String(oid) }) : __t("featureFallbackName");
    }, [findMapLayerByUrl]);

    // Build the master ("What's Here?" landing) popup HTML: address banner plus
    // a clickable list grouped by layer. Features on layers with popupEnabled === false
    // render as non-clickable rows with a small "popups disabled" hint.
    const generateMasterWhatsHereContent = React.useCallback((
        addressText: string,
        results: Array<{ layerName: string; features: any[]; layerUrl: string; popupEnabled: boolean; mapLayer?: any }>
    ): string => {
        const uiSettings = props.config?.uiSettings || {};
        const showLayerNames = uiSettings.showLayerNames !== false;

        let content = `<div style="font-family: ${themeFont}; color: ${rcPalette.text}; line-height: 1.4; font-size: 13px; padding: 4px 0;">`;

        if (addressText) {
            content += `
                <div style="display:flex;align-items:flex-start;margin-bottom:12px;padding:8px 0;border-bottom:2px solid ${rcPalette.primary};">
                    <div style="font-weight:600;color:${rcPalette.primary};white-space:nowrap;flex-shrink:0;min-width:90px;font-size:13px;">${escapePopupHtml(__t("whLocationLabel"))}</div>
                    <div style="color:${rcPalette.text};word-wrap:break-word;flex:1;margin-left:8px;font-size:13px;font-weight:500;">${escapePopupHtml(addressText)}</div>
                </div>
            `;
        }

        const populatedResults = results.filter(r => r.features.length > 0);
        const totalFeatures = populatedResults.reduce((acc, r) => acc + r.features.length, 0);

        if (totalFeatures === 0) {
            if (!addressText) {
                content += `<div style="color:${rcPalette.textSecondary};font-style:italic;text-align:center;padding:20px;background-color:${rcPalette.background};border-radius:4px;margin:10px 0;">${escapePopupHtml(__t("whNoInformation"))}</div>`;
            } else {
                content += `<div style="color:${rcPalette.textSecondary};font-style:italic;padding:10px 0;font-size:12px;">${escapePopupHtml(__t("whNoFeatures"))}</div>`;
            }
        } else {
            content += `<div style="font-size:12px;color:${rcPalette.textSecondary};margin-bottom:10px;">${escapePopupHtml(__t("whFoundSummary", { features: String(totalFeatures), layers: String(populatedResults.length) }))}</div>`;

            populatedResults.forEach(({ layerName, features, layerUrl, popupEnabled, mapLayer }, layerIndex) => {
                // Resolve the original result index so click handlers can look up
                // the right entry (populatedResults may be shorter than results).
                const originalIndex = results.indexOf(populatedResults[layerIndex]);

                if (showLayerNames) {
                    content += `
                        <div style="font-weight:600;color:${rcPalette.text};margin:${layerIndex > 0 ? '14px' : '0px'} 0 6px 0;padding-bottom:4px;border-bottom:2px solid ${rcPalette.primary};font-size:14px;text-transform:uppercase;letter-spacing:0.5px;">
                            ${escapePopupHtml(layerName)} <span style="font-weight:400;text-transform:none;letter-spacing:0;color:${rcPalette.textSecondary};font-size:12px;">(${features.length})</span>
                        </div>
                    `;
                }

                features.forEach((feature, featureIndex) => {
                    const label = getFeatureRowLabel(feature, layerUrl, mapLayer);
                    const safeLabel = escapePopupHtml(label);

                    if (popupEnabled) {
                        // Inline event handlers (onclick, etc.) are stripped by
                        // Esri's popup HTML sanitizer. Instead we mark each row
                        // with data-* attributes and CSS classes; openWhatsHerePopup
                        // attaches real DOM listeners after parsing this HTML.
                        content += `
                            <div class="rc-wh-row rc-wh-row--clickable"
                                 role="button" tabindex="0"
                                 data-rc-action="show-feature"
                                 data-rc-layer-idx="${originalIndex}"
                                 data-rc-feature-idx="${featureIndex}"
                                 title="${escapePopupHtml(__t("whViewDetails"))}">
                                <span class="rc-wh-row__label">${safeLabel}</span>
                                <span class="rc-wh-row__chevron">›</span>
                            </div>
                        `;
                    } else {
                        content += `
                            <div class="rc-wh-row rc-wh-row--disabled" title="${escapePopupHtml(__t("whPopupsDisabledTitle"))}">
                                <span class="rc-wh-row__label">${safeLabel}</span>
                                <span class="rc-wh-row__hint">${escapePopupHtml(__t("whPopupsDisabled"))}</span>
                            </div>
                        `;
                    }
                });
            });
        }

        content += '</div>';
        return content;
    }, [props.config?.uiSettings, themeFont, escapePopupHtml, getFeatureRowLabel]);

    // Build the detail view: Back button + layer header + attribute list for
    // one feature. Reuses the existing getFieldDisplayName / formatFieldValue
    // helpers so formatting matches the rest of the widget.
    const generateFeatureDetailContent = React.useCallback((
        layerName: string,
        layerUrl: string,
        feature: any,
        mapLayerOverride?: any,
        overrideBodyHtml?: string,
        overrideHeaderText?: string
    ): string => {
        const uiSettings = props.config?.uiSettings || {};
        const showFieldAliases = uiSettings.showFieldAliases !== false;
        const attributes = feature?.attributes || {};
        const mapLayer = mapLayerOverride || findMapLayerByUrl(layerUrl);

        let content = `<div style="font-family: ${themeFont}; color: ${rcPalette.text}; line-height: 1.4; font-size: 13px; padding: 4px 0;">`;

        // Back button + layer name header + Zoom-to button. Inline event
        // handlers are stripped by Esri's popup sanitizer; wireDetailActions
        // attaches the listeners after parsing this HTML.
        const headerText = (overrideHeaderText && overrideHeaderText.trim()) || layerName;
        content += `
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:12px;padding-bottom:10px;border-bottom:2px solid ${rcPalette.primary};">
                <button type="button" class="rc-wh-back" data-rc-action="show-master" title="${escapePopupHtml(__t("whBackTitle"))}">
                    <span style="font-size:14px;line-height:1;" aria-hidden="true">‹</span> ${escapePopupHtml(__t("whBack"))}
                </button>
                <div style="flex:1;min-width:0;font-weight:600;color:${rcPalette.text};font-size:14px;text-transform:uppercase;letter-spacing:0.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapePopupHtml(headerText)}">${escapePopupHtml(headerText)}</div>
                <button type="button" class="rc-wh-zoom-to" data-rc-action="zoom-to-feature" title="${escapePopupHtml(__t("whZoomToTitle"))}">
                    <span style="font-size:13px;line-height:1;" aria-hidden="true">⊕</span> ${escapePopupHtml(__t("whZoomTo"))}
                </button>
            </div>
        `;

        // When a dev-override body has been pre-rendered (Arcade evaluated and
        // placeholders substituted), use it verbatim instead of trying to
        // render the layer's own popupTemplate. The body is trusted HTML
        // authored by the developer in widget settings, so we don't escape it.
        if (typeof overrideBodyHtml === 'string') {
            content += `<div class="rc-wh-override-body">${overrideBodyHtml}</div>`;
            content += '</div>';
            return content;
        }

        const systemFields = new Set(['OBJECTID', 'ObjectID', 'FID', 'SHAPE', 'Shape', 'GlobalID', 'GLOBALID']);

        // Build a lowercased index over the attribute keys so {field} lookups
        // in popup templates work case-insensitively (Esri service-author casing
        // often differs from popupTemplate-author casing).
        const attrKeyByLower: Record<string, string> = {};
        for (const k of Object.keys(attributes)) attrKeyByLower[k.toLowerCase()] = k;

        const getAttr = (name: string): any => {
            if (name in attributes) return attributes[name];
            const lo = name.toLowerCase();
            const realKey = attrKeyByLower[lo];
            return realKey !== undefined ? attributes[realKey] : undefined;
        };

        // Resolve an alias for a given field name, preferring (in order):
        //   1. an explicit popupTemplate fieldInfo.label
        //   2. the live layer's fields[].alias
        //   3. the cached state.layerFieldMetadata (for configured layers)
        //   4. common-aliases fallback via getFieldDisplayName
        const resolveAlias = (fieldName: string, explicitLabel?: string): string => {
            if (explicitLabel && explicitLabel !== fieldName) return explicitLabel;
            if (showFieldAliases && mapLayer?.fields) {
                const f = (mapLayer.fields as any[]).find?.((x: any) => x?.name?.toLowerCase() === fieldName.toLowerCase());
                if (f?.alias && f.alias !== fieldName) return f.alias;
            }
            return getFieldDisplayName(fieldName, layerUrl, showFieldAliases);
        };

        // Substitute {field} placeholders in popup-template strings. Field
        // values are HTML-escaped (matches Esri's standard convention).
        // {expression/...} placeholders are emptied here — webmap-authored
        // Arcade isn't evaluated by this widget; devs can configure
        // expressionInfos via the Popup Overrides (Arcade) settings instead.
        const substituteTemplateString = (tpl: string): string => {
            if (!tpl) return '';
            return tpl.replace(/\{([^{}]+)\}/g, (_full, raw: string) => {
                const ph = raw.trim();
                if (/^expression\//i.test(ph)) return '';
                const fieldName = ph.split(':')[0].trim();
                const v = getAttr(fieldName);
                if (v === null || v === undefined) return '';
                return escapePopupHtml(String(v));
            });
        };

        // Render one fields-content row table from a fieldInfos array.
        const renderFieldRows = (fieldInfos: any[]): string => {
            const rows = fieldInfos
                .filter((fi: any) => fi && fi.fieldName && fi.visible !== false && !systemFields.has(fi.fieldName))
                .map((fi: any) => {
                    const value = getAttr(fi.fieldName);
                    if (value === null || value === undefined || value === '') return null;
                    const label = resolveAlias(fi.fieldName, fi.label);
                    const formatted = formatFieldValue(value, fi.fieldName);
                    return `
                        <div style="display:flex;align-items:flex-start;margin-bottom:6px;padding:2px 0;min-height:20px;">
                            <div style="font-weight:600;color:${rcPalette.primary};white-space:nowrap;flex-shrink:0;min-width:120px;font-size:13px;line-height:1.4;">${escapePopupHtml(label)}:</div>
                            <div style="color:${rcPalette.text};word-wrap:break-word;flex:1;margin-left:8px;font-size:13px;line-height:1.4;">${escapePopupHtml(formatted)}</div>
                        </div>
                    `;
                })
                .filter((r): r is string => r !== null);
            return rows.join('');
        };

        // Render every non-system attribute as a label/value row — used as
        // the ultimate fallback when neither popupTemplate.content nor
        // popupTemplate.fieldInfos yields anything.
        const renderAllAttributes = (): string => {
            const entries = Object.entries(attributes).filter(([name, v]) => {
                if (systemFields.has(name)) return false;
                return v !== null && v !== undefined && v !== '';
            });
            if (entries.length === 0) return '';
            return entries.map(([name, value]) => {
                const label = resolveAlias(name);
                const formatted = formatFieldValue(value, name);
                return `
                    <div style="display:flex;align-items:flex-start;margin-bottom:6px;padding:2px 0;min-height:20px;">
                        <div style="font-weight:600;color:${rcPalette.primary};white-space:nowrap;flex-shrink:0;min-width:120px;font-size:13px;line-height:1.4;">${escapePopupHtml(label)}:</div>
                        <div style="color:${rcPalette.text};word-wrap:break-word;flex:1;margin-left:8px;font-size:13px;line-height:1.4;">${escapePopupHtml(formatted)}</div>
                    </div>
                `;
            }).join('');
        };

        // Render the layer's own popupTemplate.content if it's a shape we
        // understand. Returns '' if nothing renderable was found so we can
        // fall through to the final all-attributes fallback.
        const renderPopupTemplateBody = (): string => {
            const tpl = mapLayer?.popupTemplate;
            if (!tpl) return '';

            const tplContent = tpl.content;
            // String content — substitute {field} placeholders and render
            // as HTML.
            if (typeof tplContent === 'string') {
                const filled = substituteTemplateString(tplContent);
                return filled.trim() ? filled : '';
            }

            // Array content — webmap-authored popups commonly use an array of
            // content elements (TextContent with `text`, FieldsContent with
            // `fieldInfos`, etc.). Render each known type.
            if (Array.isArray(tplContent)) {
                const parts: string[] = [];
                for (const el of tplContent) {
                    if (!el) continue;
                    const elType = String(el.type || '').toLowerCase();
                    if (elType === 'text' && typeof el.text === 'string') {
                        const filled = substituteTemplateString(el.text);
                        if (filled.trim()) parts.push(`<div class="rc-wh-text">${filled}</div>`);
                    } else if (elType === 'fields' && Array.isArray(el.fieldInfos) && el.fieldInfos.length > 0) {
                        const rows = renderFieldRows(el.fieldInfos);
                        if (rows.trim()) parts.push(rows);
                    } else if (elType === 'media') {
                        // Lightweight support: list out media titles only —
                        // chart/image rendering is beyond this widget's scope.
                        const items: any[] = Array.isArray(el.mediaInfos) ? el.mediaInfos : [];
                        for (const mi of items) {
                            if (mi?.title) parts.push(`<div style="font-style:italic;color:${rcPalette.textSecondary};font-size:12px;">${escapePopupHtml(mi.title)}</div>`);
                        }
                    }
                    // Unsupported types (attachments, custom) are skipped
                    // silently — the all-attributes fallback below will fire
                    // if nothing else rendered.
                }
                return parts.join('');
            }

            // Function content (sync/async) — we'd need to await it; skipped
            // here in favor of fieldInfos / all-attributes fallback.
            return '';
        };

        // Render order:
        //   1. popupTemplate.content (string/array) — what the webmap author
        //      actually configured for clicks
        //   2. popupTemplate.fieldInfos at top level (older popup style)
        //   3. Every non-system attribute (last-resort fallback)
        let body = renderPopupTemplateBody();

        if (!body.trim()) {
            const topFieldInfos: any[] = mapLayer?.popupTemplate?.fieldInfos || [];
            if (Array.isArray(topFieldInfos) && topFieldInfos.length > 0) {
                body = renderFieldRows(topFieldInfos);
            }
        }

        if (!body.trim()) {
            body = renderAllAttributes();
        }

        if (!body.trim()) {
            content += `<div style="color:${rcPalette.textSecondary};font-style:italic;text-align:center;padding:20px;">${escapePopupHtml(__t("whNoAttributes"))}</div>`;
        } else {
            content += body;
        }

        content += '</div>';
        return content;
    }, [props.config?.uiSettings, themeFont, escapePopupHtml, findMapLayerByUrl, getFieldDisplayName, formatFieldValue]);

    // ─── Popup override (Arcade) helpers ────────────────────────────────────
    // A developer-supplied override is a {matchUrl, matchTitle, content,
    // expressionInfos} record in config.popupOverrides. At click time we
    // pick the first enabled override whose match fields are substrings of
    // the live layer's URL/title, evaluate its Arcade expressions, then
    // substitute placeholders in the content template.

    // Find the first enabled override whose match fields are substrings of
    // the layer being inspected. If both matchUrl and matchTitle are set,
    // both must match; if only one is set, only that one must match.
    const findMatchingPopupOverride = React.useCallback((
        layerName: string,
        layerUrl: string
    ): PopupOverrideConfig | null => {
        const overrides = props.config?.popupOverrides;
        if (!overrides || overrides.length === 0) return null;
        const urlLower = (layerUrl || '').toLowerCase();
        const titleLower = (layerName || '').toLowerCase();

        // Sort by specificity so more-specific overrides win over global
        // ones. Specificity = number of non-empty matchers (0–2). Stable
        // within the same score so the developer's authored order still
        // breaks ties. Both matchers empty means "apply to every layer" —
        // a useful default but it has to lose to any override that names
        // a URL or title.
        const scored = overrides
            .map((o, i) => {
                const u = (o?.matchUrl || '').trim();
                const t = (o?.matchTitle || '').trim();
                let score = 0;
                if (u) score++;
                if (t) score++;
                return { o, i, score, u: u.toLowerCase(), t: t.toLowerCase() };
            })
            .sort((a, b) => (b.score - a.score) || (a.i - b.i));

        for (const { o, u, t } of scored) {
            if (!o || o.enabled === false) continue;
            if (u && !urlLower.includes(u)) continue;
            if (t && !titleLower.includes(t)) continue;
            return o as PopupOverrideConfig;
        }
        return null;
    }, [props.config?.popupOverrides]);

    // Evaluate each Arcade expressionInfo against the feature, returning a
    // map of name → string value. Errors are caught per-expression and
    // surfaced as "[Arcade error: …]" so the developer can see what failed.
    const evaluateOverrideExpressions = React.useCallback(async (
        expressionInfos: ArcadeExpressionInfo[] | undefined,
        feature: any,
        mapLayer: any
    ): Promise<Record<string, string>> => {
        const out: Record<string, string> = {};
        if (!Array.isArray(expressionInfos) || expressionInfos.length === 0) return out;

        let arcade: any;
        try {
            arcade = await loadArcadeModule();
        } catch (err) {
            for (const e of expressionInfos) {
                if (e?.name) out[e.name] = '[Arcade module unavailable]';
            }
            return out;
        }

        // Build a feature-graphic-like context. Arcade's executor accepts
        // plain objects with `attributes` and (optionally) `geometry`.
        const featureCtx = {
            attributes: feature?.attributes || {},
            geometry: feature?.geometry || null,
            layer: mapLayer || null
        };

        const profile = {
            variables: [
                { name: '$feature', type: 'feature' as const }
            ]
        };

        // Coerce an Arcade return value to a string suitable for substitution
        // into the {expression/<name>} placeholder. Arcade authors commonly
        // return one of several shapes — handle each rather than blindly
        // String()-ing everything (which produces "[object Object]" for any
        // dictionary return).
        const coerceArcadeResult = (value: any): string => {
            if (value === null || value === undefined) return '';
            if (typeof value === 'string') return value;
            if (typeof value === 'number' || typeof value === 'boolean') return String(value);
            if (value instanceof Date) return value.toLocaleString(__locale());
            if (Array.isArray(value)) {
                // Arrays of content elements — render each child recursively
                // and concatenate. Useful when an Arcade author returns
                // multiple TextContent blocks.
                return value.map(v => coerceArcadeResult(v)).filter(Boolean).join('');
            }
            if (typeof value === 'object') {
                // Esri popup content-element shapes returned by Arcade. The
                // most common is TextContent: { type: 'text', text: '<html>' }
                // — which is what devs return when they're building up HTML
                // string content inside the Arcade expression itself.
                const t = String(value.type || '').toLowerCase();
                if (t === 'text' && typeof value.text === 'string') {
                    return value.text;
                }
                // FieldsContent — without the live feature attrs here we
                // can't substitute values, but we can list the field names
                // so the dev at least sees something useful.
                if (t === 'fields' && Array.isArray(value.fieldInfos)) {
                    return value.fieldInfos
                        .map((fi: any) => fi?.fieldName)
                        .filter(Boolean)
                        .join(', ');
                }
                // Last-resort: stringify so the dev can see the structure
                // and fix their expression, rather than the opaque
                // "[object Object]".
                try { return JSON.stringify(value); } catch (_) { return '[unsupported Arcade return type]'; }
            }
            return String(value);
        };

        for (const info of expressionInfos) {
            if (!info?.name || !info?.expression) continue;
            try {
                const executor = await arcade.createArcadeExecutor(info.expression, profile);
                const value = await executor.executeAsync({ $feature: featureCtx });
                out[info.name] = coerceArcadeResult(value);
            } catch (err) {
                const msg = (err && (err as any).message) ? (err as any).message : 'unknown';
                out[info.name] = `[Arcade error: ${msg}]`;
            }
        }
        return out;
    }, []);

    // Substitute {field} and {expression/<name>} placeholders in the content
    // template. Field values are HTML-escaped; Arcade results are inserted
    // verbatim (so devs can return HTML when they want to). This mirrors
    // Esri's standard popup-content behavior.
    const substituteOverrideTemplate = React.useCallback((
        template: string,
        attributes: Record<string, any>,
        expressionResults: Record<string, string>
    ): string => {
        if (!template) return '';

        // Pre-build lower-cased lookups for case-insensitive matching.
        const attrKeyByLower: Record<string, string> = {};
        for (const k of Object.keys(attributes || {})) attrKeyByLower[k.toLowerCase()] = k;
        const exprKeyByLower: Record<string, string> = {};
        for (const k of Object.keys(expressionResults || {})) exprKeyByLower[k.toLowerCase()] = k;

        return template.replace(/\{([^{}]+)\}/g, (_full, raw: string) => {
            const placeholder = raw.trim();
            const exprMatch = /^expression\/(.+)$/i.exec(placeholder);
            if (exprMatch) {
                const exprName = exprMatch[1].trim().toLowerCase();
                const realKey = exprKeyByLower[exprName];
                return realKey ? expressionResults[realKey] : '';
            }
            // Strip optional format spec like {field:DateString} — we don't
            // implement format options here, just take the field name.
            const fieldName = placeholder.split(':')[0].trim().toLowerCase();
            const realKey = attrKeyByLower[fieldName];
            if (!realKey) return '';
            const val = attributes[realKey];
            if (val === null || val === undefined) return '';
            return escapePopupHtml(String(val));
        });
    }, [escapePopupHtml]);

    // What's Here search at a point: every layer that is on (auto-discovery)
    // plus any feature services added in widget settings, de-duplicated by
    // URL. Used for the first search and again whenever the layers that are
    // on change while the list is open.
    type WhatsHereRow = { layerName: string; features: any[]; layerUrl: string; popupEnabled?: boolean; mapLayer?: any };
    const runWhatsHereQuery = React.useCallback(async (mapPoint: EsriPoint, signal?: AbortSignal): Promise<WhatsHereRow[]> => {
        const out: WhatsHereRow[] = [];
        const normalizeUrl = (u: string) => (u || '').replace(/\/+$/, '').toLowerCase();
        const seenUrls = new Set<string>();
        const keep = (row: WhatsHereRow) => {
            if (!row.features.length) return;
            const key = normalizeUrl(row.layerUrl);
            if (key) {
                if (seenUrls.has(key)) return;
                seenUrls.add(key);
            }
            out.push(row);
        };

        // 1) Layers that are on in the map, topmost first.
        const discovered = collectQueryableLayersFromMap();
        if (discovered.length > 0) {
            const settled = await Promise.allSettled(discovered.map(entry => queryLayerEntryAtPoint(entry, mapPoint, signal)));
            for (const r of settled) if (r.status === 'fulfilled') keep(r.value);
        }

        // 2) Feature services added in widget settings, queried over REST.
        const configured: any[] = (latestConfigRef.current as any)?.featureLayers || [];
        const toQuery = configured.filter((l: any) => {
            const key = normalizeUrl(l.url || '');
            return key ? !seenUrls.has(key) : true;
        });
        if (toQuery.length > 0) {
            const settled = await Promise.allSettled(toQuery.map(async (layer: any) => {
                try { return await queryFeatureLayer(layer, mapPoint, signal); }
                catch { return { layerName: layer.name, features: [], layerUrl: layer.url }; }
            }));
            for (const r of settled) if (r.status === 'fulfilled') keep(r.value as WhatsHereRow);
        }
        // A cancelled search reports itself as cancelled, never as "nothing here".
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        return out;
    }, [collectQueryableLayersFromMap, queryLayerEntryAtPoint, queryFeatureLayer]);
    const runWhatsHereQueryRef = React.useRef(runWhatsHereQuery);
    runWhatsHereQueryRef.current = runWhatsHereQuery;

    // Live refresh of an open What's Here list. Removed when the popup
    // closes, when a new search starts, and on unmount.
    const whatsHereLiveHandleRef = React.useRef<{ remove: () => void } | null>(null);
    const stopWhatsHereLive = React.useCallback(() => {
        const h = whatsHereLiveHandleRef.current;
        whatsHereLiveHandleRef.current = null;
        if (h) { try { h.remove(); } catch (_) { /* ignore */ } }
    }, []);
    React.useEffect(() => () => stopWhatsHereLive(), [stopWhatsHereLive]);

    // Orchestrator: opens the "What's Here" popup, wires the master/detail
    // navigation handlers onto window so onclick attributes in the popup HTML
    // can call back into React-managed state.
    const openWhatsHerePopup = React.useCallback((
        mapPoint: EsriPoint,
        addressText: string,
        rawResults: Array<{ layerName: string; features: any[]; layerUrl: string; popupEnabled?: boolean; mapLayer?: any }>
    ) => {
        const mapView = mapViewRef.current;
        if (!mapView) return;

        // Each result already carries popupEnabled when it came from
        // auto-discovery. For results coming from the legacy URL-based path
        // (no mapLayer), fall back to looking up the live layer by URL.
        const results = rawResults.map(r => ({
            ...r,
            popupEnabled: typeof r.popupEnabled === 'boolean'
                ? r.popupEnabled
                : isPopupEnabledForLayerUrl(r.layerUrl)
        }));

        whatsHereSessionRef.current = { mapPoint, addressText, results };
        // A new search replaces any live refresh left from the last one.
        stopWhatsHereLive();

        const popupMaxHeight = props.config?.uiSettings?.popupMaxHeight || 400;

        // ─── Feature highlight & zoom helpers ──────────────────────────────
        // These live inside openWhatsHerePopup so they close over the current
        // mapView reference. They use a component-level ref so renderMaster /
        // renderFeature / the popup-close watcher can share the same handle.

        const clearHighlight = () => {
            const g = whatsHereHighlightRef.current;
            if (!g) return;
            try { (mapView as any).graphics.remove(g); } catch (err) {
                console.warn('[rightclick] Could not remove highlight graphic:', err);
            }
            whatsHereHighlightRef.current = null;
        };

        const highlightFeature = (feature: any) => {
            clearHighlight();
            const geom = feature?.geometry;
            if (!geom || !geom.type) {
                console.warn('[rightclick] No geometry available on feature — highlight skipped. Check that returnGeometry is enabled in the query.');
                return;
            }

            // Read developer-configurable highlight style from settings.
            // Defaults: 2px cyan outline, no fill — Esri's standard
            // selection-symbol colour.
            const hi: WhatsHereHighlightConfig = (props.config?.whatsHereHighlight as any) || {};
            const hexToRgb = (hex: string): [number, number, number] => {
                const m = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || '').trim());
                if (!m) return [0, 255, 255]; // fallback: Esri default cyan
                const v = parseInt(m[1], 16);
                return [(v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
            };
            const fillEnabled = hi.fillEnabled === true;
            const fillRgb = hexToRgb(hi.fillColor || '#00FFFF');
            const outlineRgb = hexToRgb(hi.outlineColor || '#00FFFF');
            const outlineWidth = typeof hi.outlineWidth === 'number' && hi.outlineWidth > 0
                ? hi.outlineWidth
                : 2;
            // [0,0,0,0] is fully transparent; Esri renders it as no fill but
            // still requires a `color` property on simple-fill / simple-marker.
            const transparent: [number, number, number, number] = [0, 0, 0, 0];

            let symbol: any = null;
            const t = String(geom.type).toLowerCase();
            if (t === 'polygon' || t === 'extent') {
                symbol = {
                    type: 'simple-fill',
                    color: fillEnabled ? [...fillRgb, 0.35] : transparent,
                    outline: { color: [...outlineRgb, 1], width: outlineWidth }
                };
            } else if (t === 'polyline') {
                // Polylines have no fill — the outline color/width drive the
                // entire stroke. Bump the min width to 2 so the line is
                // visible regardless of configured outline width.
                symbol = {
                    type: 'simple-line',
                    color: [...outlineRgb, 1],
                    width: Math.max(outlineWidth, 2)
                };
            } else if (t === 'point' || t === 'multipoint') {
                symbol = {
                    type: 'simple-marker',
                    style: 'circle',
                    color: fillEnabled ? [...fillRgb, 0.85] : transparent,
                    outline: { color: [...outlineRgb, 1], width: Math.max(outlineWidth, 1.5) },
                    size: 14
                };
            }
            if (!symbol) {
                console.warn('[rightclick] Unsupported geometry type for highlight:', geom.type);
                return;
            }
            try {
                const g = new Graphic({ geometry: geom, symbol });
                (mapView as any).graphics.add(g);
                whatsHereHighlightRef.current = g;
            } catch (err) {
                console.warn('[rightclick] Could not add highlight graphic:', err);
            }
        };

        const zoomToFeature = (feature: any) => {
            const geom = feature?.geometry;
            if (!geom) {
                console.warn('[rightclick] No geometry available on feature — zoom-to skipped. Check that returnGeometry is enabled in the query.');
                return;
            }
            const t = String(geom.type || '').toLowerCase();
            // A second Zoom to cancels the one still moving (Esri: pass an
            // AbortSignal, cancel old work before starting new work).
            const opts = { animate: !prefersReducedMotion(), duration: 500, signal: nextZoomSignal() };
            // A cancelled or interrupted move is expected, not a failure.
            const go = (target: any): void => {
                Promise.resolve((mapView as any).goTo(target, opts)).catch((e: any) => {
                    if (isAbortError(e) || String(e?.name || '').indexOf('interrupted') >= 0) return;
                    console.warn('[rightclick] view.goTo failed:', e);
                });
            };
            try {
                if (t === 'point') {
                    // A point has no extent — use it directly as the target,
                    // with a sensible zoom. Don't pull the user back out if
                    // they were already deeper than 18.
                    const targetZoom = Math.max((mapView as any).zoom || 0, 18);
                    go({ target: geom, zoom: targetZoom });
                    return;
                }

                const ext: any = (geom as any).extent;
                if (!ext || !ext.center) {
                    // No extent (unusual for a non-point) — let Esri figure
                    // it out from the geometry as a last resort.
                    go(geom);
                    return;
                }

                // We need BOTH: pin the camera to the geometry's centre AND
                // zoom to fit the extent. Passing `target: geom` together
                // with `center: ext.center` to goTo gives centring but
                // *preserves the current scale* — so the camera just pans.
                // Compute the target scale ourselves and feed
                // {center, scale} explicitly so the single animation does
                // both jobs.
                //
                // Algorithm (mirrors what goTo(extent) does internally,
                // minus the view-padding offset that was breaking centring):
                //   1. Pad the extent ~10% for visual breathing room.
                //   2. Convert padded extent dimensions → map units per
                //      pixel (resolution) using the view's pixel width/height.
                //   3. Use the view's current scale/resolution ratio to
                //      convert that target resolution into a scale value
                //      in the same units the view uses.
                const padFactor = 1.1;
                const effWidth = Math.max((ext.width || 0) * padFactor, 0);
                const effHeight = Math.max((ext.height || 0) * padFactor, 0);

                const viewWidth = (mapView as any).width || 1;
                const viewHeight = (mapView as any).height || 1;
                const currentScale = (mapView as any).scale || 0;
                const currentResolution = (mapView as any).resolution || 0;

                if (effWidth <= 0 || effHeight <= 0) {
                    // Degenerate extent (collapsed to a point) — treat the
                    // extent's centre like a point and zoom in.
                    const z = Math.max((mapView as any).zoom || 0, 18);
                    go({ target: ext.center, zoom: z });
                    return;
                }

                let targetScale = currentScale;
                if (currentResolution > 0 && currentScale > 0) {
                    const targetResolution = Math.max(
                        effWidth / viewWidth,
                        effHeight / viewHeight
                    );
                    targetScale = currentScale * (targetResolution / currentResolution);
                }

                go({ center: ext.center, scale: targetScale });
            } catch (err) {
                console.warn('[rightclick] view.goTo failed:', err);
            }
        };

        // Watch popup visibility so we clear the highlight when the user
        // dismisses the popup (X, click elsewhere, right-click again). Tear
        // down any previous watcher first so each session has exactly one.
        if (whatsHerePopupCloseHandleRef.current) {
            try { whatsHerePopupCloseHandleRef.current.remove(); } catch (_) { /* ignore */ }
            whatsHerePopupCloseHandleRef.current = null;
        }
        try {
            // reactiveUtils works on every JS API version EB ships (4.2x and
            // 5.x) and tolerates the popup being created lazily: the getter
            // re-reads mapView.popup on each evaluation.
            whatsHerePopupCloseHandleRef.current = reactiveUtils.watch(
                () => isMapPopupOpen(jimuMapViewRef.current, mapView),
                (visible: boolean) => {
                    if (!visible) {
                        clearHighlight();
                        stopWhatsHereLive();
                        if (whatsHerePopupCloseHandleRef.current) {
                            try { whatsHerePopupCloseHandleRef.current.remove(); } catch (_) { /* ignore */ }
                            whatsHerePopupCloseHandleRef.current = null;
                        }
                    }
                }
            );
        } catch (_) { /* watcher is best-effort; highlight clears on next open */ }

        // Build the scrolling container as a real DOM element. We pass an
        // HTMLElement (not a string) to popup.content because Esri's popup
        // sanitizes string content and strips inline event handlers — passing
        // a DOM node lets us attach real listeners that survive.
        //
        // The container is user-resizable via the native CSS `resize` corner
        // handle (bottom-right). A ResizeObserver captures the chosen size
        // into whatsHerePopupSizeRef so the size persists across master↔
        // detail navigation and across subsequent right-clicks.
        const buildPopupRoot = (innerHtml: string): HTMLDivElement => {
            const root = document.createElement('div');
            // Marker class so the injected stylesheet can target the
            // surrounding `.esri-popup__main-container` via `:has()`.
            root.className = 'rc-wh-popup-root';
            const saved = whatsHerePopupSizeRef.current;
            const hasSaved = saved.width != null && saved.height != null && saved.width > 0 && saved.height > 0;

            // The inner wrapper just fills its parent slot inside the popup's
            // `.esri-popup__content` flex cell and scrolls if its content
            // overflows. The *popup main container* is what's actually
            // resizable now — see setupChromeResize below. This is the only
            // way to grow the popup horizontally on top of Esri's flex
            // layout: the inner wrapper having `resize: both` only changes
            // its own width and the parent content area clips it.
            root.style.cssText = [
                'width:100%',
                'height:100%',
                'overflow:auto',
                'padding:4px',
                'box-sizing:border-box',
                'min-width:280px'
            ].join(';');
            root.innerHTML = innerHtml;

            // Carry the What's Here content styles WITH the content. In
            // EB 1.21 / JS API 5.x the popup renders content inside a
            // shadow root, where the document.head stylesheet (injected
            // on mount for EB 1.20 and earlier) cannot reach. A <style>
            // element inside the root applies in either world.
            const embeddedStyle = document.createElement('style');
            embeddedStyle.textContent = rcWhContentCss();
            root.appendChild(embeddedStyle);

            // Belt and suspenders for EB 1.21: also apply the same look as
            // inline styles with JS hover handlers, so the content is
            // styled even if no stylesheet (document-level or embedded)
            // reaches it in the popup's shadow DOM.
            applyRcWhInlineStyles(root);

            // Wire up the popup chrome (the `.esri-popup__main-container`
            // ancestor) as the resizable element. Has to run after Esri has
            // inserted our wrapper into the DOM, which happens during
            // openPopup — a small timeout is enough.
            const setupChromeResize = () => {
                // Find the popup main container ancestor. Use the
                // shadow-crossing walker: in EB 1.21 the content sits in
                // a shadow root and parentElement dead-ends at the
                // boundary before reaching the popup chrome.
                let mainContainer: HTMLElement | null = null;
                let node: HTMLElement | null = rcParentAcrossShadow(root);
                let hops = 0;
                while (node && hops < 15) {
                    if (node.classList.contains('esri-popup__main-container')) {
                        mainContainer = node;
                        break;
                    }
                    node = rcParentAcrossShadow(node);
                    hops++;
                }

                if (mainContainer) {
                    // resize: both requires a non-visible overflow value on
                    // the resizable element; the popup main container is
                    // already overflow:hidden by default (for rounded corner
                    // clipping), but set it explicitly for safety.
                    mainContainer.style.setProperty('resize', 'both', 'important');
                    mainContainer.style.setProperty('overflow', 'hidden', 'important');
                    mainContainer.style.setProperty('min-width', '320px', 'important');
                    mainContainer.style.setProperty('min-height', '200px', 'important');
                    mainContainer.style.setProperty('max-width', '92vw', 'important');
                    mainContainer.style.setProperty('max-height', '88vh', 'important');
                    // Esri's stylesheet sets `width: 100%` on the main
                    // container so it fills its position-container parent
                    // (which has the 350px max-width cap). Switching to
                    // explicit pixel width lets the user grow it freely.
                    if (hasSaved) {
                        mainContainer.style.setProperty('width', `${saved.width}px`, 'important');
                        mainContainer.style.setProperty('height', `${saved.height}px`, 'important');
                    } else {
                        // First-open default: roughly the previous popup size.
                        mainContainer.style.setProperty('width', '460px', 'important');
                        mainContainer.style.setProperty('height', `${popupMaxHeight + 40}px`, 'important');
                    }

                    // Observe the chrome for resize → persist the new size
                    // into whatsHerePopupSizeRef. Skip the first fire (initial
                    // layout) so we don't pin to the default 460×N before the
                    // user has touched anything.
                    if (typeof ResizeObserver !== 'undefined' && !(mainContainer as any).__rcResizeObserver) {
                        let firstFire = true;
                        const ro = new ResizeObserver(() => {
                            if (firstFire) { firstFire = false; return; }
                            const w = (mainContainer as HTMLElement).offsetWidth;
                            const h = (mainContainer as HTMLElement).offsetHeight;
                            if (w > 0 && h > 0) {
                                whatsHerePopupSizeRef.current = { width: w, height: h };
                            }
                        });
                        try { ro.observe(mainContainer); } catch (_) { /* ignore */ }
                        (mainContainer as any).__rcResizeObserver = ro;
                    }
                }

                // Independent of the main-container resize, also lift the
                // size caps on every popup-chrome ancestor inline — covers
                // browsers without :has() support and cases where Esri sets
                // inline styles that beat stylesheet rules.
                let n2: HTMLElement | null = rcParentAcrossShadow(root);
                let h2 = 0;
                while (n2 && h2 < 15) {
                    const cls = n2.classList;
                    if (
                        cls.contains('esri-popup') ||
                        cls.contains('esri-popup__position-container')
                    ) {
                        n2.style.setProperty('max-width', '92vw', 'important');
                        n2.style.setProperty('max-height', '88vh', 'important');
                    }
                    if (cls.contains('esri-popup__content')) {
                        // Remove the content area's own height & width caps
                        // so it expands to fill its (now-resized) parent.
                        n2.style.setProperty('max-height', 'none', 'important');
                        n2.style.setProperty('max-width', 'none', 'important');
                    }
                    if (cls.contains('esri-popup')) break;
                    n2 = rcParentAcrossShadow(n2);
                    h2++;
                }
            };
            // Run twice — Esri sometimes resets inline styles on its own
            // first layout pass; a second tick after that wins.
            setTimeout(setupChromeResize, 0);
            setTimeout(setupChromeResize, 60);

            return root;
        };

        const renderMaster = () => {
            const session = whatsHereSessionRef.current;
            if (!session) return;
            // Returning to the master list clears the feature highlight —
            // the user is no longer looking at any one feature.
            clearHighlight();
            whatsHereMasterIsActiveRef.current = true;
            const root = buildPopupRoot(generateMasterWhatsHereContent(session.addressText, session.results));

            // Helper to resolve the feature for a given row's li/fi pair from
            // the current session. Returns null if the session has been torn
            // down or the indices no longer point at anything.
            const featureForRow = (li: number, fi: number): any | null => {
                const sess = whatsHereSessionRef.current;
                if (!sess) return null;
                const layerResult = sess.results[li];
                if (!layerResult) return null;
                return layerResult.features[fi] || null;
            };

            // Wire up click + keyboard listeners + hover-to-highlight on every
            // clickable row. Hover and focus produce the same map highlight
            // the detail view will use — same configured colour, same
            // Graphic — so the user can preview features by mousing over
            // the list before committing.
            const rows = root.querySelectorAll<HTMLElement>('[data-rc-action="show-feature"]');
            rows.forEach(el => {
                const li = parseInt(el.getAttribute('data-rc-layer-idx') || '-1', 10);
                const fi = parseInt(el.getAttribute('data-rc-feature-idx') || '-1', 10);
                if (li < 0 || fi < 0) return;

                el.addEventListener('click', (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    renderFeature(li, fi);
                });
                el.addEventListener('keydown', (ev: KeyboardEvent) => {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                        ev.preventDefault();
                        ev.stopPropagation();
                        renderFeature(li, fi);
                    }
                });

                // Hover: highlight the feature on the map. The map graphic
                // uses the same configured highlight style as the detail
                // view, so the user gets a consistent visual.
                el.addEventListener('mouseenter', () => {
                    const f = featureForRow(li, fi);
                    if (f) highlightFeature(f);
                });
                el.addEventListener('mouseleave', () => {
                    // Critical guard: a click on this row will fire its click
                    // handler BEFORE mouseleave does, transitioning to the
                    // detail view which calls highlightFeature(f) itself.
                    // If we cleared unconditionally here, that detail-view
                    // highlight would be wiped a moment later. Only clear
                    // when we're still showing the master list.
                    if (whatsHereMasterIsActiveRef.current) clearHighlight();
                });

                // Keyboard parity: tabbing onto a row should produce the
                // same preview highlight a hover would.
                el.addEventListener('focus', () => {
                    const f = featureForRow(li, fi);
                    if (f) highlightFeature(f);
                });
                el.addEventListener('blur', () => {
                    if (whatsHereMasterIsActiveRef.current) clearHighlight();
                });
            });

            openMapPopup(jimuMapViewRef.current, mapView, {
                title: __t("whatSHere"),
                content: root,
                location: session.mapPoint
            });
        };

        // Helper to wire up the Back button AND the Zoom-to button on a
        // freshly-built detail-view popup root. The Zoom-to handler needs a
        // reference to the current feature, which is why this can't live in
        // buildPopupRoot itself.
        const wireDetailActions = (root: HTMLElement, feature: any) => {
            const backBtns = root.querySelectorAll<HTMLElement>('[data-rc-action="show-master"]');
            backBtns.forEach(el => {
                el.addEventListener('click', (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    renderMaster();
                });
                el.addEventListener('keydown', (ev: KeyboardEvent) => {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                        ev.preventDefault();
                        ev.stopPropagation();
                        renderMaster();
                    }
                });
            });

            const zoomBtns = root.querySelectorAll<HTMLElement>('[data-rc-action="zoom-to-feature"]');
            zoomBtns.forEach(el => {
                el.addEventListener('click', (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    zoomToFeature(feature);
                });
                el.addEventListener('keydown', (ev: KeyboardEvent) => {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                        ev.preventDefault();
                        ev.stopPropagation();
                        zoomToFeature(feature);
                    }
                });
            });
        };

        // Token guarding against stale async renders. If the user clicks
        // another feature (or right-clicks again) before our Arcade promise
        // resolves, we don't want the old click's content to land on top.
        let featureRenderToken = 0;

        const renderFeature = (layerIndex: number, featureIndex: number) => {
            const session = whatsHereSessionRef.current;
            if (!session) return;
            const layerResult = session.results[layerIndex];
            if (!layerResult) return;
            const feature = layerResult.features[featureIndex];
            if (!feature) return;

            // Leaving the master list. Flip the flag so any pending
            // mouseleave/blur events from master rows don't wipe the
            // detail-view highlight we're about to set.
            whatsHereMasterIsActiveRef.current = false;

            // Highlight on the map as soon as the user picks a feature. This
            // also clears any previous highlight in case the user is hopping
            // between features without going through the master view.
            highlightFeature(feature);

            const myToken = ++featureRenderToken;
            const override = findMatchingPopupOverride(layerResult.layerName, layerResult.layerUrl);

            // Synchronous fast path: no override → just render the standard
            // attribute list immediately. (Most layers will hit this.)
            if (!override) {
                const root = buildPopupRoot(generateFeatureDetailContent(
                    layerResult.layerName,
                    layerResult.layerUrl,
                    feature,
                    layerResult.mapLayer
                ));
                wireDetailActions(root, feature);
                openMapPopup(jimuMapViewRef.current, mapView, {
                    title: __t("whatSHere"),
                    content: root,
                    location: session.mapPoint
                });
                return;
            }

            // Override path: evaluate Arcade asynchronously, then render.
            // We open a transitional "Loading…" popup first so the user gets
            // immediate feedback that their click registered. The Back button
            // works in this transitional state too.
            const loadingRoot = buildPopupRoot(generateFeatureDetailContent(
                layerResult.layerName,
                layerResult.layerUrl,
                feature,
                layerResult.mapLayer,
                `<div style="color:${rcPalette.textSecondary};padding:20px;text-align:center;font-style:italic;">${escapePopupHtml(__t("whLoading"))}</div>`,
                override.title || undefined
            ));
            wireDetailActions(loadingRoot, feature);
            openMapPopup(jimuMapViewRef.current, mapView, {
                title: __t("whatSHere"),
                content: loadingRoot,
                location: session.mapPoint
            });

            (async () => {
                let body: string;
                try {
                    const exprResults = await evaluateOverrideExpressions(
                        override.expressionInfos,
                        feature,
                        layerResult.mapLayer
                    );
                    body = substituteOverrideTemplate(
                        override.content || '',
                        feature.attributes || {},
                        exprResults
                    );
                } catch (err) {
                    const msg = (err && (err as any).message) ? (err as any).message : 'unknown';
                    body = `<div style="color:${rcPalette.danger};padding:12px;"><strong>${escapePopupHtml(__t("whPopupRenderError"))}</strong> ${escapePopupHtml(msg)}</div>`;
                }

                // Bail out if a newer renderFeature call has already started.
                if (myToken !== featureRenderToken) return;
                const session2 = whatsHereSessionRef.current;
                if (!session2) return;

                const finalRoot = buildPopupRoot(generateFeatureDetailContent(
                    layerResult.layerName,
                    layerResult.layerUrl,
                    feature,
                    layerResult.mapLayer,
                    body,
                    override.title || undefined
                ));
                wireDetailActions(finalRoot, feature);
                openMapPopup(jimuMapViewRef.current, mapView, {
                    title: __t("whatSHere"),
                    content: finalRoot,
                    location: session2.mapPoint
                });
            })();
        };

        renderMaster();

        // ─── Follow the layer list while the popup is open ──────────────────
        // Watch the set of layers that are on. When someone switches a layer
        // on or off in any layer list, adds a layer, or zooms a layer into or
        // out of range, search the same spot again and refresh the list. The
        // watcher only fires when the set actually changes, and the search
        // waits for a short pause so a burst of toggles costs one search.
        // In the detail view the fresh results are kept for Back; the feature
        // on screen is left alone.
        try {
            const sessionPoint = mapPoint;
            let lastSignature = layerSetSignature(collectQueryableLayersFromMap());
            let pending: number | null = null;
            let runToken = 0;
            let liveController: AbortController | null = null;
            const handle = reactiveUtils.watch(
                () => layerSetSignature(collectQueryableLayersFromMap()),
                (signature: string) => {
                    if (signature === lastSignature) return;
                    lastSignature = signature;
                    if (pending !== null) window.clearTimeout(pending);
                    pending = window.setTimeout(async () => {
                        pending = null;
                        const myToken = ++runToken;
                        // A newer toggle cancels the search still running.
                        if (liveController) liveController.abort();
                        const controller = new AbortController();
                        liveController = controller;
                        let fresh: WhatsHereRow[] = [];
                        try { fresh = await runWhatsHereQueryRef.current(sessionPoint, controller.signal); } catch (_) { return; }
                        const session = whatsHereSessionRef.current;
                        if (myToken !== runToken || !session || session.mapPoint !== sessionPoint) return;
                        if (!isMapPopupOpen(jimuMapViewRef.current, mapView)) return;
                        session.results = fresh.map(r => ({
                            ...r,
                            popupEnabled: typeof r.popupEnabled === 'boolean' ? r.popupEnabled : isPopupEnabledForLayerUrl(r.layerUrl)
                        }));
                        if (whatsHereMasterIsActiveRef.current) renderMaster();
                        announce(__t("whUpdated"));
                    }, 350);
                }
            );
            whatsHereLiveHandleRef.current = {
                remove: () => {
                    if (pending !== null) window.clearTimeout(pending);
                    pending = null;
                    runToken++;
                    if (liveController) { liveController.abort(); liveController = null; }
                    try { handle.remove(); } catch (_) { /* ignore */ }
                }
            };
        } catch (_) { /* live refresh is best-effort; a new right click always searches fresh */ }
    }, [isPopupEnabledForLayerUrl, generateMasterWhatsHereContent, generateFeatureDetailContent, findMatchingPopupOverride, evaluateOverrideExpressions, substituteOverrideTemplate, escapePopupHtml, props.config?.uiSettings?.popupMaxHeight, stopWhatsHereLive, collectQueryableLayersFromMap, announce]);

    // Inject a stylesheet for the What's Here popup rows once on mount.
    // This document.head copy styles the popup in EB 1.20 and earlier
    // (light-DOM popup). In EB 1.21 / JS API 5.x the popup content sits in
    // a shadow root this stylesheet cannot reach, so buildPopupRoot also
    // embeds rcWhContentCss() inside the content element itself. The
    // chrome rules (:has() on .esri-popup*) stay document-level only:
    // the popup chrome remains in the light DOM.
    React.useEffect(() => {
        const STYLE_ID = 'rc-whats-here-styles';
        if (document.getElementById(STYLE_ID)) return;
        const styleEl = document.createElement('style');
        styleEl.id = STYLE_ID;
        styleEl.textContent = rcWhContentCss() + `

/* Make the host popup chrome itself the resizable element when our
 * What's Here wrapper is mounted inside it. The CSS resize property needs
 * a non-visible overflow value to render the corner grip — the popup
 * main container already has overflow:hidden by default for rounded-corner
 * clipping, so this works in concert. Putting the resize affordance here
 * (instead of on the inner wrapper) is the only reliable way to grow the
 * popup horizontally on top of Esri's flex layout: the wrapper-resize
 * approach only changed the wrapper's own width and the parent content
 * area clipped it. */
.esri-popup__main-container:has(.rc-wh-popup-root) {
    resize: both !important;
    overflow: hidden !important;
    min-width: 320px !important;
    min-height: 200px !important;
    max-width: 92vw !important;
    max-height: 88vh !important;
}
.esri-popup:has(.rc-wh-popup-root),
.esri-popup__position-container:has(.rc-wh-popup-root) {
    max-width: 92vw !important;
    max-height: 88vh !important;
}
.esri-popup__content:has(.rc-wh-popup-root) {
    max-height: none !important;
    max-width: none !important;
}
        `.replace(/\s+$/, '');
        document.head.appendChild(styleEl);
        // Don't remove on unmount — the stylesheet is idempotent and inexpensive,
        // and another widget instance may still be using it.
    }, []);

    // ─── Custom actions (context menu engine) ───────────────────────────────
    // App-author rows from config.customActions. See CustomActionConfig in
    // config.ts for the shape and the template tokens.

    const enabledCustomActions = React.useMemo((): CustomActionConfig[] => {
        const list: any = props.config?.customActions;
        const arr: CustomActionConfig[] = list && typeof list.asMutable === 'function' ? list.asMutable({ deep: true }) : (list || []);
        return (arr || []).filter(a => a && a.enabled !== false && (a.label || '').trim());
    }, [props.config?.customActions]);

    const featureScopedActions = React.useMemo(
        () => enabledCustomActions.filter(a => a.scope === 'feature'),
        [enabledCustomActions]
    );

    // Feature tokens in a row label: {layer}, {objectid}, {FIELDNAME}.
    const fillCustomLabel = (label: string, f: HitFeature | null): string => {
        if (!f) return label;
        const keys = Object.keys(f.attributes || {});
        return String(label || '').replace(/\{([^{}]+)\}/g, (whole: string, raw: string) => {
            const k = raw.trim().toLowerCase();
            if (k === 'layer') return f.layerTitle;
            if (k === 'objectid') return f.objectId == null ? '' : String(f.objectId);
            const ak = keys.find(x => x.toLowerCase() === k);
            if (ak === undefined) return whole;
            const v = f.attributes[ak];
            return v == null ? '' : String(v);
        });
    };

    // Every layer that is switched on, drawn at this zoom, and queryable
    // (same walk as What's Here, lib/layerWalk.ts), topmost first. Unlike
    // What's Here this ignores the What's Here layer selection: custom
    // actions choose their own layers by title / URL.
    const collectLayersForCustomActions = React.useCallback((): QueryableLayerEntry[] => {
        const mv: any = mapViewRef.current;
        if (!mv?.map) return [];
        return collectQueryableLayers(mv.map, { scale: mv.scale || 0, layerViewFor: layerViewLookup(mv) })
            .map(e => ({ ...e, name: entryName(e) }));
    }, []);

    // Query every layer matched by a feature-scoped action at the click point
    // and store the results on the open menu. Token-guarded so a fast second
    // right click never shows the first click's features.
    const resolveHitFeatures = React.useCallback(async (mapPoint: EsriPoint, stillCurrent: () => boolean, signal?: AbortSignal) => {
        const found: HitFeature[] = [];
        try {
            const layers = collectLayersForCustomActions().filter(e => dataActionsOn ||
                featureScopedActions.some(a => customActionMatchesLayer(a, e.titlePath, e.layerUrl)));
            if (layers.length) {
                const settled = await Promise.allSettled(layers.map(e => queryLayerEntryAtPoint(e, mapPoint, signal).then(res => ({ res, titlePath: e.titlePath }))));
                for (const s of settled) {
                    if (s.status !== 'fulfilled' || !s.value.res.features.length) continue;
                    const r = { value: s.value.res };
                    const lyr = r.value.mapLayer;
                    const oidField = lyr?.objectIdField || 'OBJECTID';
                    for (const f of r.value.features) {
                        const attrs = f?.attributes || {};
                        const oidKey = Object.keys(attrs).find(k => k.toLowerCase() === String(oidField).toLowerCase());
                        found.push({
                            layerTitle: r.value.layerName,
                            layerPath: s.value.titlePath,
                            layerUrl: r.value.layerUrl,
                            mapLayer: lyr,
                            attributes: attrs,
                            geometry: f?.geometry || null,
                            objectId: oidKey ? attrs[oidKey] : null
                        });
                    }
                }
            }
        } catch (err) {
            beaconRef.current?.error(err, 'custom-hit');
        }
        // Smallest targets first (points, then lines, then polygons); within a
        // type keep the layer order, which is topmost first.
        const rank = (f: HitFeature): number => {
            const t = String(f.geometry?.type || f.mapLayer?.geometryType || '').toLowerCase();
            if (t.indexOf('point') >= 0) return 0;
            if (t.indexOf('line') >= 0) return 1;
            return 2;
        };
        const indexed = found.map((f, i) => ({ f, i }));
        indexed.sort((x, y) => (rank(x.f) - rank(y.f)) || (x.i - y.i));
        found.splice(0, found.length, ...indexed.map(x => x.f));
        if (!stillCurrent()) return;
        setState(prev => prev.contextMenu.visible
            ? { ...prev, contextMenu: { ...prev.contextMenu, hitFeatures: found } }
            : prev);
        if (dataActionsOn && found.length) resolveDataActionsRef.current?.(found[0], stillCurrent);
    }, [collectLayersForCustomActions, featureScopedActions, queryLayerEntryAtPoint, dataActionsOn]);

    // Features under the pointer that the action's layer match accepts, one
    // per layer found (every layer that is on). The menu scrolls when long.
    const featuresForCustomAction = React.useCallback((a: CustomActionConfig, hits?: HitFeature[] | null): HitFeature[] => {
        if (!hits || !hits.length) return [];
        const out: HitFeature[] = [];
        const seenLayers = new Set<any>();
        for (const h of hits) {
            if (!customActionMatchesLayer(a, h.layerPath, h.layerUrl)) continue;
            if (seenLayers.has(h.mapLayer)) continue;
            seenLayers.add(h.mapLayer);
            out.push(h);
        }
        return out;
    }, []);

    // Fill template tokens. `encode` wraps each value for use inside a URL.
    const fillCustomTemplate = React.useCallback((template: string, feature: HitFeature | null, encode: boolean): string => {
        const cm = state.contextMenu;
        const mv = mapViewRef.current;
        const mp = cm.mapPoint;
        const ll = cm.projectedLatLon || (mp ? manualProjectToLatLon(mp) : { lat: NaN, lon: NaN });
        const base: Record<string, any> = {
            lat: isFinite(ll.lat) ? ll.lat.toFixed(7) : '',
            lon: isFinite(ll.lon) ? ll.lon.toFixed(7) : '',
            x: mp ? mp.x : '',
            y: mp ? mp.y : '',
            wkid: mp?.spatialReference?.wkid ?? '',
            address: typeof cm.addressText === 'string' ? cm.addressText : '',
            scale: mv?.scale != null ? Math.round(mv.scale) : '',
            zoom: mv?.zoom != null ? mv.zoom : '',
            layer: feature?.layerTitle ?? '',
            layerurl: feature?.layerUrl ?? '',
            objectid: feature?.objectId ?? ''
        };
        const attrs = feature?.attributes || {};
        const attrKeys = Object.keys(attrs);
        return String(template || '').replace(/\{([^{}]+)\}/g, (whole: string, rawKey: string) => {
            const key = rawKey.trim();
            const lower = key.toLowerCase();
            let v: any;
            if (Object.prototype.hasOwnProperty.call(base, lower)) v = base[lower];
            else {
                const ak = attrKeys.find(k => k.toLowerCase() === lower);
                if (ak === undefined) return whole; // unknown token: leave as typed
                v = attrs[ak];
            }
            const s = v == null ? '' : String(v);
            return encode ? encodeURIComponent(s) : s;
        });
    }, [state.contextMenu, manualProjectToLatLon]);

    // Select the feature in the Experience Builder data source that backs its
    // map layer, so Table / List / Chart widgets on that data source follow.
    // The Experience Builder data source and record behind a feature found on
    // the map. Shared by the 'select' custom action and the data action rows.
    const recordForFeature = React.useCallback(async (feature: HitFeature): Promise<{ ds: any; record: any; id: string } | null> => {
        const jmv: any = jimuMapViewRef.current;
        if (!jmv || !feature?.mapLayer) return null;
        const views: any = jmv.jimuLayerViews || {};
        let jlv: any = null;
        for (const id of Object.keys(views)) {
            const v = views[id];
            if (v?.layer === feature.mapLayer) { jlv = v; break; }
        }
        if (!jlv) return null;
        let ds: any = null;
        try { ds = typeof jlv.getLayerDataSource === 'function' ? jlv.getLayerDataSource() : null; } catch { ds = null; }
        if (!ds && typeof jlv.createLayerDataSource === 'function') {
            try { ds = await jlv.createLayerDataSource(); } catch { ds = null; }
        }
        if (!ds) return null;
        const idField: string = ds.getIdField?.() || feature.mapLayer?.objectIdField || 'OBJECTID';
        const idKey = Object.keys(feature.attributes).find(k => k.toLowerCase() === String(idField).toLowerCase());
        const id = idKey ? feature.attributes[idKey] : feature.objectId;
        if (id == null) return null;
        let record: any = null;
        try {
            if (typeof ds.buildRecord === 'function') {
                record = ds.buildRecord(new Graphic({ attributes: feature.attributes, geometry: feature.geometry || undefined }));
            }
        } catch { record = null; }
        return { ds, record, id: String(id) };
    }, []);

    const selectFeatureInDataSource = React.useCallback(async (feature: HitFeature): Promise<boolean> => {
        const found = await recordForFeature(feature);
        if (!found || typeof found.ds.selectRecordsByIds !== 'function') return false;
        try {
            await found.ds.selectRecordsByIds([found.id], found.record ? [found.record] : undefined);
            return true;
        } catch { return false; }
    }, [recordForFeature]);

    // Data actions (Data actions setting): ask the framework which actions
    // accept the feature and put them on the open menu. The DataAction objects
    // and the data set stay in a ref; the menu state only holds their labels.
    const resolveDataActions = React.useCallback(async (feature: HitFeature, stillCurrent: () => boolean) => {
        dataActionRowsRef.current = null;
        try {
            const found = await recordForFeature(feature);
            if (!found || !found.record || !stillCurrent()) return;
            const dataSets = [{
                dataSource: found.ds,
                records: [found.record],
                name: typeof found.ds.getLabel === 'function' ? found.ds.getLabel() : feature.layerTitle,
                type: 'selected' as 'selected' | 'loaded' | 'current'
            }];
            const groups = await DataActionManager.getInstance().getSupportedActions(props.id, dataSets as any, DataLevel.Records);
            if (!stillCurrent()) return;
            const built = buildDataActionRows(groups as any, props.id, dataActionMaxRows(props.config?.dataActions as any));
            if (!built.rows.length) return;
            dataActionRowsRef.current = { rows: built.rows as any, dataSets };
            const hint = feature.objectId != null ? `${feature.layerTitle} (ID ${feature.objectId})` : feature.layerTitle;
            setState(prev => prev.contextMenu.visible
                ? { ...prev, contextMenu: { ...prev.contextMenu, dataActions: { rows: built.rows.map(r => ({ action: r.action, label: r.label })), more: built.more, hint } } }
                : prev);
        } catch (err) {
            beaconRef.current?.error(err, 'data-actions');
        }
    }, [recordForFeature, props.id, props.config?.dataActions]);
    resolveDataActionsRef.current = resolveDataActions;

    // Run the data action behind a menu row. An action that needs a dialog
    // returns its content; it is shown until closed or confirmed, the way the
    // framework's own action lists do it.
    const runDataAction = React.useCallback(async (index: number) => {
        const held = dataActionRowsRef.current;
        const row = held?.rows[index];
        if (!held || !row) return;
        beaconRef.current?.action('data-action', String(row.dataAction?.name || ''));
        try {
            const result: any = await DataActionManager.getInstance().executeDataAction(row.dataAction as any, held.dataSets as any, DataLevel.Records, props.id);
            if (result !== null && typeof result !== 'boolean' && React.isValidElement(result)) {
                const el: any = result;
                setDataActionElement(React.cloneElement(el, {
                    onClose: () => { setDataActionElement(null); },
                    onConfirm: (...args: any[]) => {
                        if (!el.props.keepOpenAfterConfirm) setDataActionElement(null);
                        return typeof el.props.onConfirm === 'function' ? el.props.onConfirm(...args) : undefined;
                    }
                } as any));
            } else if (result === false) {
                announce(t('dataActionFailed', { label: row.label }));
            } else {
                announce(t('dataActionDone', { label: row.label }));
            }
        } catch (err) {
            beaconRef.current?.error(err, 'data-action');
            announce(t('dataActionFailed', { label: row.label }));
        }
    }, [props.id, announce, t]);

    // Open a target widget and hand it the point plus the matched feature.
    const launchCustomWidget = React.useCallback((a: CustomActionConfig, feature: HitFeature | null) => {
        const cm = state.contextMenu;
        const mp = cm.mapPoint;
        if (!a.targetWidgetId || !mp) return;
        const ll = cm.projectedLatLon || manualProjectToLatLon(mp);
        const payload = {
            point: {
                x: mp.x,
                y: mp.y,
                spatialReference: mp.spatialReference?.toJSON?.() || mp.spatialReference || { wkid: 4326 }
            },
            latLon: { lat: ll.lat, lon: ll.lon },
            address: typeof cm.addressText === 'string' ? cm.addressText : null,
            feature: feature ? {
                layerTitle: feature.layerTitle,
                layerUrl: feature.layerUrl,
                objectId: feature.objectId,
                attributes: feature.attributes,
                geometry: feature.geometry?.toJSON?.() || feature.geometry || null
            } : null,
            actionId: a.id,
            actionLabel: a.label,
            autoOpenSection: null,
            timestamp: Date.now()
        };
        try { window.dispatchEvent(new CustomEvent('rightclick-action', { detail: { targetWidgetId: a.targetWidgetId, ...payload } })); } catch { /* ignore */ }
        openContainerAndTarget(a.targetWidgetId, a.parentContainerType, a.accordionWidgetId);
        const storeKey = (a.storeKey || '').trim() || 'actionPoint';
        const send = (delay: number) => {
            setTimeout(() => {
                try {
                    MutableStoreManager.getInstance().updateStateValue(a.targetWidgetId!, storeKey, payload);
                    getAppStore().dispatch(appActions.widgetStatePropChange(a.targetWidgetId!, 'actionTriggered', true));
                } catch { /* silent */ }
            }, delay);
        };
        send(350); send(1000); send(1800);
    }, [state.contextMenu, manualProjectToLatLon, openContainerAndTarget]);

    const runCustomAction = React.useCallback((a: CustomActionConfig, featureIndex: number = 0) => {
        const feature = a.scope === 'feature' ? (featuresForCustomAction(a, state.contextMenu.hitFeatures)[featureIndex] || null) : null;
        if (a.scope === 'feature' && !feature) return;
        beaconRef.current?.action('custom', a.type);
        try {
            switch (a.type) {
                case 'url': {
                    const url = fillCustomTemplate(a.template || '', feature, true).trim();
                    if (!/^(https?:|mailto:|tel:)/i.test(url)) { announce(t('customActionBadUrl')); return; }
                    if (a.openIn === 'sameTab') window.location.href = url;
                    else window.open(url, '_blank', 'noopener');
                    break;
                }
                case 'copy': {
                    const text = fillCustomTemplate(a.template || '', feature, false);
                    copyWithPrompt(text);
                    announce(t('copiedValue', { value: text }));
                    break;
                }
                case 'widget':
                    launchCustomWidget(a, feature);
                    break;
                case 'select':
                    if (feature) {
                        selectFeatureInDataSource(feature).then(ok => {
                            announce(ok ? t('customActionSelected', { layer: feature.layerTitle }) : t('customActionSelectFailed'));
                        });
                    }
                    break;
            }
        } catch (err) {
            beaconRef.current?.error(err, 'custom');
        }
    }, [state.contextMenu.hitFeatures, featuresForCustomAction, fillCustomTemplate, launchCustomWidget, selectFeatureInDataSource, copyWithPrompt, announce, t]);

    const handleContextMenuAction = React.useCallback((action: string) => {
        const { mapPoint, projectedLatLon } = state.contextMenu;
        const mapView = mapViewRef.current;

        if (!mapView || !mapPoint) {
            hideContextMenu();
            return;
        }

        // Custom actions: rows added by the app author in settings.
        if (action.indexOf('custom:') === 0) {
            // custom:<id> or custom:<id>#<featureIndex>
            const hash = action.lastIndexOf('#');
            const id = hash > 0 ? action.slice(7, hash) : action.slice(7);
            const featureIndex = hash > 0 ? Number(action.slice(hash + 1)) || 0 : 0;
            const a = enabledCustomActions.find(x => x.id === id);
            if (a) runCustomAction(a, featureIndex);
            hideContextMenu();
            return;
        }

        // Data action rows (Data actions setting).
        const dataActionIndex = parseDataActionIndex(action);
        if (dataActionIndex >= 0) {
            hideContextMenu();
            void runDataAction(dataActionIndex);
            return;
        }

        // Imported coordinate systems: copy the value shown on the row. The
        // value was projected when the menu opened, so this stays synchronous
        // (clipboard access needs an unbroken user-gesture chain).
        if (action.indexOf('copy-crs:') === 0) {
            const coords = state.contextMenu.importedCoords;
            // Still projecting: leave the menu open so the user can click
            // again when the numbers show.
            if (coords === null) return;
            const value = coords ? coords[action.slice(9)] : undefined;
            if (value) {
                beaconRef.current?.action('copy-coordinates', 'imported');
                copyWithPrompt(value);
                announce(t('copiedValue', { value: String(value) }));
            }
            hideContextMenu();
            return;
        }

        switch (action) {
            case 'zoom-in':
                mapView.goTo({ target: mapPoint, zoom: mapView.zoom + 1 }, { animate: !prefersReducedMotion(), signal: nextZoomSignal() }).catch(() => { });
                break;
            case 'zoom-out':
                mapView.goTo({ target: mapPoint, zoom: mapView.zoom - 1 }, { animate: !prefersReducedMotion(), signal: nextZoomSignal() }).catch(() => { });
                break;
            case 'center-here':
                mapView.goTo({ target: mapPoint }, { animate: !prefersReducedMotion(), signal: nextZoomSignal() }).catch(() => { });
                break;
            case 'get-coordinates':
                copyCoordinates();
                break;
            case 'plot-coordinates':
                plotCoordinate();
                break;
            case 'plot-marker':
                plotSimpleMarker();
                break;
            // NEW: Add text action
            case 'add-text':
                showTextInputDialog();
                break;
            case 'clear-coordinates':
                clearCoordinateMarkers();
                break;
            case 'clear-markers':
                clearSimpleMarkers();
                break;
            case 'clear-text':
                clearTextGraphics();
                break;
            // UPDATED: Renamed from clear-all-markers to clear-all-graphics
            case 'clear-all-graphics':
                clearAllGraphics();
                break;
            case 'undo-last-graphic':
                undoLastGraphic();
                break;
            case 'google-maps':
                openGoogleMaps();
                break;
            case 'copy-address': {
                const addr = state.contextMenu.addressText;
                if (addr) {
                    copyWithPrompt(addr);
                    announce(t('addressCopiedAddr', { addr: String(addr) }));
                }
                break;
            }
            case 'elevation-formats-toggle':
                // Expand or collapse the elevation formats. Keep the menu open.
                setState(prev => ({
                    ...prev,
                    contextMenu: { ...prev.contextMenu, elevationFormatsExpanded: !prev.contextMenu.elevationFormatsExpanded }
                }));
                return;
            case 'copy-elevation':
            case 'copy-elevation-ft':
            case 'copy-elevation-m':
            case 'copy-elevation-ftin':
            case 'copy-elevation-both':
            case 'copy-elevation-xyz': {
                const cmNow = state.contextMenu;
                const key = action === 'copy-elevation' ? '' : action.replace('copy-elevation-', '');
                const value = key
                    ? (elevationFormats(cmNow.elevationMeters, { ft: t('unitFtShort'), m: t('unitMShort'), in: t('unitInShort') }, __locale(), cmNow.coordinateLabel, primaryCopyUnit(elevationUnitSetting)).find(f => f.key === key)?.copy || '')
                    : elevationCopyText(cmNow.elevationMeters, primaryCopyUnit(elevationUnitSetting), { ft: t('unitFtShort'), m: t('unitMShort') });
                if (value) {
                    copyWithPrompt(value);
                    announce(t('elevationCopiedValue', { value }));
                }
                break;
            }
            case 'copy-formats-toggle':
                // Expand or collapse the alternate-format submenu. Keep the
                // menu open; the focused index stays on the toggle row.
                setState(prev => ({
                    ...prev,
                    contextMenu: { ...prev.contextMenu, copyFormatsExpanded: !prev.contextMenu.copyFormatsExpanded }
                }));
                return;
            case 'copy-dd':
            case 'copy-dms':
            case 'copy-native':
            case 'copy-utm':
            case 'copy-custom':
            case 'copy-geojson': {
                const key = action.replace('copy-', '') as keyof NonNullable<State['contextMenu']['coordAlternates']>;
                const value = state.contextMenu.coordAlternates?.[key];
                if (value) {
                    copyWithPrompt(value);
                    announce(t('copiedValue', { value: String(value) }));
                }
                break;
            }
            case 'street-view':
                openStreetView();
                break;
            case 'pictometry':
                openPictometryView();
                break;
            case 'measure-distance':
                startMeasurement();
                break;
            case 'measure-area':
                startAreaMeasurement();
                break;
            case 'whats-here': {
                const handleWhatsHere = async () => {
                    beaconRef.current?.action('whats-here');
                    hideContextMenu(); // hide menu immediately before async work begins
                    try {
                        type ResultRow = { layerName: string; features: any[]; layerUrl: string; popupEnabled?: boolean; mapLayer?: any };
                        // Start the layer search now so it runs while the address is looked up.
                        // A new What's Here cancels the one still searching.
                        if (whatsHereAbortRef.current) whatsHereAbortRef.current.abort();
                        const whController = new AbortController();
                        whatsHereAbortRef.current = whController;
                        const resultsPromise = runWhatsHereQuery(mapPoint, whController.signal);
                        // Handled where it is awaited; this only keeps a cancel
                        // during the address lookup from being reported as unhandled.
                        resultsPromise.catch((): void => undefined);

                        let addressText = '';
                        if (props.config?.reverseGeocodeUrl) {
                            // Build a WGS84 point for the locator using pre-computed projectedLatLon
                            // (already accurate from right-click). Avoids projectToSpatialReference
                            // which calls projectOperator.load() — that can hang in local dev (WASM
                            // blocked by CSP) and never reject, stalling the entire async function.
                            const { lat, lon } = projectedLatLon ?? manualProjectToLatLon(mapPoint);

                            try {
                                // Build a plain object point — avoids needing esri/geometry/Point constructor
                                const geoPoint = { x: lon, y: lat, spatialReference: { wkid: 4326 } };

                                const response: any = await (locator as any).locationToAddress(
                                    props.config.reverseGeocodeUrl,
                                    { location: geoPoint, distance: 1000, outSR: { wkid: 4326 } }
                                );

                                const raw = response?.address ||
                                    response?.attributes?.Match_addr ||
                                    response?.attributes?.Address ||
                                    response?.attributes?.StAddr ||
                                    response?.attributes?.Street || '';
                                addressText = typeof raw === 'string' ? raw : '';

                            } catch (error) {
                                // Geocode failed — fall back to showing coordinates
                                addressText = `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
                            }
                        }

                        const allResults: ResultRow[] = await resultsPromise;

                        // Hand off to the master/detail orchestrator. It renders the
                        // address + clickable feature list and wires up the back/forward
                        // navigation handlers on `window` for use by onclick attributes
                        // in the popup HTML.
                        openWhatsHerePopup(mapPoint, addressText, allResults);

                    } catch (error) {
                        // Replaced by a newer What's Here: nothing to report.
                        if (isAbortError(error)) return;
                        beaconRef.current?.error(error, 'whats-here');
                        openMapPopup(jimuMapViewRef.current, mapView, {
                            title: __t("whatSHere"),
                            content: `<div style="color:${rcPalette.danger};padding:16px;text-align:center;"><strong>${escapePopupHtml(__t("whQueryError"))}</strong></div>`,
                            location: mapPoint
                        });
                    }
                };

                // Auto-discovery means we no longer need configured layers OR a
                // geocode URL to be useful — any webmap with queryable layers
                // will produce a result. Only bail when literally nothing is
                // available (no geocode AND no map layers loaded yet).
                const mv = mapViewRef.current;
                const hasAnyLayers = !!mv?.map && (((mv.map as any).allLayers?.items?.length || 0) > 0);
                if (!props.config?.reverseGeocodeUrl && !hasAnyLayers && (!props.config?.featureLayers || props.config.featureLayers.length === 0)) {
                    notify(t('whatSHereFunctionalityRequiresThe'));
                    break;
                }

                handleWhatsHere();
                return; // skip the hideContextMenu() at the bottom — openPopup handles its own state
            }
            case 'property-report': {
                const targetWidgetId = props.config?.propertyReportSettings?.targetWidgetId;

                if (targetWidgetId) {
                    try {
                        const pointData = {
                            x: mapPoint.x,
                            y: mapPoint.y,
                            spatialReference: mapPoint.spatialReference?.toJSON?.() || mapPoint.spatialReference || { wkid: 4326 }
                        };

                        const containerType = props.config?.propertyReportSettings?.parentContainerType;
                        openContainerAndTarget(targetWidgetId, containerType);

                        const sendPoint = (delay: number) => {
                            setTimeout(() => {
                                try {
                                    MutableStoreManager.getInstance().updateStateValue(targetWidgetId, 'actionPoint', {
                                        point: pointData,
                                        address: null,
                                        autoOpenSection: null,
                                        timestamp: Date.now()
                                    });
                                    getAppStore().dispatch(
                                        appActions.widgetStatePropChange(targetWidgetId, 'actionTriggered', true)
                                    );
                                } catch { /* silent */ }
                            }, delay);
                        };

                        sendPoint(350);
                        sendPoint(1000);
                        sendPoint(1800);
                    } catch (err) {
                        console.error('Right-Click: Error triggering Property Report widget', err);
                    }
                }
                break;
            }
            case 'mailing-labels': {
                // Defer launch — first ask the user whether to apply a buffer.
                // launchMailingLabels (invoked by the dialog buttons) does the
                // actual controller open + MutableStoreManager update.
                if (props.config?.mailingLabelsSettings?.targetWidgetId) {
                    showMailingLabelsBufferDialog();
                }
                break;
            }
        }

        hideContextMenu();
    }, [state.contextMenu, hideContextMenu, copyCoordinates, plotCoordinate, plotSimpleMarker, showTextInputDialog, clearCoordinateMarkers, clearSimpleMarkers, clearTextGraphics, clearAllGraphics, undoLastGraphic, openGoogleMaps, copyWithPrompt, announce, openStreetView, openPictometryView, startMeasurement, startAreaMeasurement, projectToSpatialReference, queryFeatureLayer, collectQueryableLayersFromMap, queryLayerEntryAtPoint, openWhatsHerePopup, showMailingLabelsBufferDialog, openContainerAndTarget, props.config, getFieldDisplayName, enabledCustomActions, runCustomAction, runWhatsHereQuery, runDataAction]);

    // Long-press (mobile) refs. Mobile touch devices have no right-click,
    // so the user presses and holds on the map to open the same context
    // menu. The pointer-down handler starts a timer; if the user holds
    // without moving more than moveThresholdPx, the timer fires and opens
    // the menu. pointer-move, pointer-up, pointer-cancel, and drag all
    // cancel the timer cleanly.
    const longPressTimerRef = React.useRef<number | null>(null);
    const longPressPointerIdRef = React.useRef<number | null>(null);
    const longPressStartXRef = React.useRef<number>(0);
    const longPressStartYRef = React.useRef<number>(0);
    const longPressMoveThresholdRef = React.useRef<number>(10);
    // True for a short window after a long-press successfully fires. The
    // OS / browser fires a trailing tap-click when the finger lifts; this
    // flag tells the click handler to ignore that one click so it doesn't
    // immediately dismiss the menu we just opened.
    const longPressJustFiredRef = React.useRef<boolean>(false);

    const clearLongPressTimer = React.useCallback(() => {
        if (longPressTimerRef.current !== null) {
            window.clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
        }
        longPressPointerIdRef.current = null;
    }, []);

    // Shared menu-opening logic. Used by both the desktop right-click path
    // and the mobile long-press path so both produce identical menu
    // positioning, coordinate labels, and lat/lon refinement. screenX and
    // screenY are MapView container coordinates (same as event.x / event.y
    // on Esri pointer events).
    const openContextMenuAtPoint = React.useCallback((
        mapPoint: EsriPoint,
        screenX: number,
        screenY: number
    ) => {
        const mapView = mapViewRef.current;
        if (!mapView || !mapPoint) return;
        const container = mapView.container;
        if (!container) return;

        const copySettings = props.config?.copySettings || {
            coordinateSystem: 'map',
            customWkid: undefined,
            coordinateFormat: 'decimal',
            decimalPlaces: 2
        };

        // Synchronous coordinate label, refined async below if needed.
        let coordinateLabel: string;
        if (copySettings.coordinateSystem === 'webMercator') {
            const manualLatLon = manualProjectToLatLon(mapPoint);
            if (copySettings.coordinateFormat === 'dms') {
                coordinateLabel = `${convertToDMS(manualLatLon.lat, 'lat')}, ${convertToDMS(manualLatLon.lon, 'lon')}`;
            } else {
                coordinateLabel = `${manualLatLon.lat.toFixed(copySettings.decimalPlaces || 6)}, ${manualLatLon.lon.toFixed(copySettings.decimalPlaces || 6)}`;
            }
        } else {
            coordinateLabel = `${mapPoint.x.toFixed(copySettings.decimalPlaces || 2)}, ${mapPoint.y.toFixed(copySettings.decimalPlaces || 2)}`;
        }

        // Store the raw anchor (the pointer position in viewport pixels). The
        // menu is rendered in a portal on document.body and placed by the
        // layout effect below, which measures the menu's real size after it
        // renders and flips or clamps it so it always stays fully on screen.
        // The old code guessed a fixed 200 x 450 size here, which is why the
        // menu ran off the bottom of the page.
        const rect = container.getBoundingClientRect();
        const x = screenX + rect.left;
        const y = screenY + rect.top;

        const initialLatLon = manualProjectToLatLon(mapPoint);

        const menuSettings = props.config?.menuSettings || {};
        const wantAddress = menuSettings.showAddress !== false && !!props.config?.reverseGeocodeUrl;
        const wantFormats = menuSettings.showCoordinateFormats !== false;

        // Synchronous alternates available immediately from the manual math.
        const buildSyncAlternates = (lat: number, lon: number) => ({
            dd: `${lat.toFixed(6)}, ${lon.toFixed(6)}`,
            dms: `${convertToDMS(lat, 'lat')}, ${convertToDMS(lon, 'lon')}`,
            native: `${mapPoint.x.toFixed(2)}, ${mapPoint.y.toFixed(2)}${mapPoint.spatialReference?.wkid ? ` (WKID ${mapPoint.spatialReference.wkid})` : ''}`,
            geojson: `{"type":"Point","coordinates":[${lon.toFixed(7)},${lat.toFixed(7)}]}`
        });

        setState(prevState => ({
            ...prevState,
            showingContextMenu: true,
            contextMenu: {
                visible: true,
                x,
                y,
                mapPoint,
                coordinateLabel,
                projectedLatLon: initialLatLon,
                addressText: wantAddress ? null : undefined,
                elevationMeters: elevationUrl ? null : undefined,
                copyFormatsExpanded: false,
                elevationFormatsExpanded: false,
                coordAlternates: wantFormats ? buildSyncAlternates(initialLatLon.lat, initialLatLon.lon) : undefined,
                importedCoords: importedSystems.length ? null : undefined,
                hitFeatures: (featureScopedActions.length || dataActionsOn) ? null : undefined,
                dataActions: undefined
            }
        }));

        // Token guards every async update below so a fast second right-click
        // never gets stale results from the first.
        const openToken = Date.now() + Math.random();
        menuOpenTokenRef.current = openToken;
        const stillCurrent = () => menuOpenTokenRef.current === openToken;

        // Features under the pointer, for feature-scoped custom actions. Those
        // rows sit at the end of the menu, so appearing late never renumbers
        // the rows above them.
        dataActionRowsRef.current = null;
        if (featureScopedActions.length || dataActionsOn) {
            // A new right click cancels the feature lookup of the last one.
            if (hitAbortRef.current) hitAbortRef.current.abort();
            const hitController = new AbortController();
            hitAbortRef.current = hitController;
            resolveHitFeatures(mapPoint, stillCurrent, hitController.signal);
        }

        // Address for the menu header (only when configured).
        if (wantAddress) {
            (async () => {
                let addressText = '';
                try {
                    const { lat, lon } = initialLatLon;
                    const geoPoint = { x: lon, y: lat, spatialReference: { wkid: 4326 } };
                    const response: any = await (locator as any).locationToAddress(
                        props.config!.reverseGeocodeUrl,
                        { location: geoPoint, distance: 1000, outSR: { wkid: 4326 } }
                    );
                    const raw = response?.address ||
                        response?.attributes?.Match_addr ||
                        response?.attributes?.Address ||
                        response?.attributes?.StAddr ||
                        response?.attributes?.Street || '';
                    addressText = typeof raw === 'string' ? raw : '';
                } catch (e) { addressText = ''; }
                if (!stillCurrent()) return;
                setState(prev => ({
                    ...prev,
                    contextMenu: { ...prev.contextMenu, addressText }
                }));
            })();
        }

        // Ground elevation for the menu header (only when the setting is on).
        // The menu is already open; the height fills in when it arrives. A
        // new right click cancels the lookup of the last one.
        if (elevationAbortRef.current) elevationAbortRef.current.abort();
        elevationAbortRef.current = null;
        if (elevationUrl) {
            const controller = new AbortController();
            elevationAbortRef.current = controller;
            (async () => {
                let meters = NaN;
                try {
                    if (!elevationLayerRef.current || elevationLayerRef.current.url !== elevationUrl) {
                        const [ElevationLayer] = await loadArcGISJSAPIModules(['esri/layers/ElevationLayer']);
                        elevationLayerRef.current = { url: elevationUrl, layer: new ElevationLayer({ url: elevationUrl }) };
                    }
                    // A real Point with its spatial reference, so the layer
                    // can project it from a UTM or state plane map.
                    const point = new Point({ x: mapPoint.x, y: mapPoint.y, spatialReference: mapPoint.spatialReference || mapView.spatialReference });
                    const result = await elevationLayerRef.current.layer.queryElevation(point, {
                        demResolution: 'finest-contiguous',
                        noDataValue: NaN,
                        // Outside the service's coverage z is 0 and only the
                        // sample info says there was no data.
                        returnSampleInfo: true,
                        signal: controller.signal
                    });
                    meters = heightFromQueryResult(result);
                } catch (e) {
                    // Cancelled by a newer right click: say nothing.
                    if (isAbortError(e)) return;
                    // No answer or no coverage: no elevation line, no error shown.
                    meters = NaN;
                }
                if (!stillCurrent()) return;
                setState(prev => ({
                    ...prev,
                    contextMenu: { ...prev.contextMenu, elevationMeters: meters }
                }));
            })();
        }

        // Imported coordinate systems (.prj / WKT). Projected in parallel and
        // written in one state update, so the rows appear together and the
        // menu re-places itself once. Runs whether or not the "More
        // coordinate formats" submenu is enabled.
        if (importedSystems.length) {
            (async () => {
                const results = await Promise.all(importedSystems.map(async (sys) => {
                    const p = await projectToWkt(mapPoint, sys.wkt);
                    if (!p) return null;
                    const info = parseWktInfo(sys.wkt);
                    const dp = typeof sys.decimalPlaces === 'number' && sys.decimalPlaces >= 0
                        ? Math.min(10, Math.floor(sys.decimalPlaces))
                        : (info.projected ? 2 : 6);
                    const text = sys.axisOrder === 'ne'
                        ? `${p.y.toFixed(dp)}, ${p.x.toFixed(dp)}`
                        : `${p.x.toFixed(dp)}, ${p.y.toFixed(dp)}`;
                    return { id: sys.id, text };
                }));
                if (!stillCurrent()) return;
                const importedCoords: { [id: string]: string } = {};
                results.forEach(r => { if (r) importedCoords[r.id] = r.text; });
                setState(prev => ({
                    ...prev,
                    contextMenu: { ...prev.contextMenu, importedCoords }
                }));
            })();
        }

        // UTM (auto zone from longitude) and configured custom WKID, both
        // async projections, filled in when they resolve.
        if (wantFormats) {
            (async () => {
                const { lat, lon } = initialLatLon;
                const updates: any = {};
                try {
                    const zone = Math.max(1, Math.min(60, Math.floor((lon + 180) / 6) + 1));
                    const utmWkid = (lat >= 0 ? 32600 : 32700) + zone;
                    const p = await projectToSpatialReference(mapPoint, utmWkid);
                    if (p && isFinite(p.x) && isFinite(p.y)) {
                        updates.utm = `${zone}${lat >= 0 ? 'N' : 'S'} ${p.x.toFixed(2)}E ${p.y.toFixed(2)}N`;
                    }
                } catch (e) { /* UTM unavailable */ }
                const customWkid = props.config?.copySettings?.customWkid;
                if (customWkid && customWkid !== mapPoint.spatialReference?.wkid) {
                    try {
                        const p = await projectToSpatialReference(mapPoint, customWkid);
                        if (p && isFinite(p.x) && isFinite(p.y)) {
                            updates.custom = `${p.x.toFixed(2)}, ${p.y.toFixed(2)} (WKID ${customWkid})`;
                        }
                    } catch (e) { /* custom unavailable */ }
                }
                if (!stillCurrent() || Object.keys(updates).length === 0) return;
                setState(prev => ({
                    ...prev,
                    contextMenu: {
                        ...prev.contextMenu,
                        coordAlternates: { ...(prev.contextMenu.coordAlternates || {}), ...updates }
                    }
                }));
            })();
        }

        // Refine projectedLatLon with accurate async projection. Street
        // View and Pictometry consume this, so accuracy matters.
        projectToLatLon(mapPoint).then(latLonPoint => {
            if (latLonPoint?.x !== undefined && latLonPoint?.y !== undefined &&
                Math.abs(latLonPoint.y) <= 90 && Math.abs(latLonPoint.x) <= 180) {
                if (!stillCurrent()) return;
                setState(prev => ({
                    ...prev,
                    contextMenu: {
                        ...prev.contextMenu,
                        projectedLatLon: { lat: latLonPoint.y, lon: latLonPoint.x },
                        // Refresh the sync alternates with the accurate values.
                        coordAlternates: prev.contextMenu.coordAlternates
                            ? { ...prev.contextMenu.coordAlternates, ...buildSyncAlternates(latLonPoint.y, latLonPoint.x) }
                            : prev.contextMenu.coordAlternates
                    }
                }));
            }
        }).catch(() => { });

        if (copySettings.coordinateSystem === 'webMercator') {
            projectToLatLon(mapPoint).then(latLonPoint => {
                if (latLonPoint?.x !== undefined && latLonPoint?.y !== undefined &&
                    Math.abs(latLonPoint.y) <= 90 && Math.abs(latLonPoint.x) <= 180) {
                    const newLabel = copySettings.coordinateFormat === 'dms'
                        ? `${convertToDMS(latLonPoint.y, 'lat')}, ${convertToDMS(latLonPoint.x, 'lon')}`
                        : `${latLonPoint.y.toFixed(copySettings.decimalPlaces || 6)}, ${latLonPoint.x.toFixed(copySettings.decimalPlaces || 6)}`;
                    setState(prev => ({
                        ...prev,
                        contextMenu: { ...prev.contextMenu, coordinateLabel: newLabel }
                    }));
                }
            }).catch(() => { });
        } else if (copySettings.coordinateSystem === 'custom' && copySettings.customWkid) {
            projectToSpatialReference(mapPoint, copySettings.customWkid).then(projectedPoint => {
                const newLabel = `${projectedPoint.x.toFixed(copySettings.decimalPlaces || 2)}, ${projectedPoint.y.toFixed(copySettings.decimalPlaces || 2)}`;
                setState(prev => ({
                    ...prev,
                    contextMenu: { ...prev.contextMenu, coordinateLabel: newLabel }
                }));
            }).catch(() => { });
        }
    }, [projectToLatLon, manualProjectToLatLon, projectToSpatialReference, convertToDMS, props.config?.copySettings, props.config?.menuSettings, props.config?.reverseGeocodeUrl, featureScopedActions, resolveHitFeatures, importedSystems, projectToWkt, elevationUrl]);

    // The map pointer handlers are attached once per view, so they would keep
    // the first openContextMenuAtPoint closure (and its config) forever. Call
    // through a ref so settings changes in the builder's live view apply.
    const openContextMenuAtPointRef = React.useRef(openContextMenuAtPoint);
    openContextMenuAtPointRef.current = openContextMenuAtPoint;

    const onActiveViewChange = React.useCallback((jmv: JimuMapView) => {
        if (jmv?.view) {
            const mapView = jmv.view as EsriMapView;
            mapViewRef.current = mapView;
            jimuMapViewRef.current = jmv;

            // Only attach handlers once per map view instance
            if (handlersAttachedRef.current && lastMapViewRef.current === mapView) {
                return;
            }

            lastMapViewRef.current = mapView;
            handlersAttachedRef.current = true;

            mapView.when(() => {
                const container = mapView.container;

                mapView.on('pointer-down', (event) => {
                    if (event.button === 2) {
                        // Desktop right-click.
                        if (event.native) {
                            event.native.preventDefault?.();
                            event.native.stopImmediatePropagation?.();
                        }
                        event.stopPropagation();
                        const mapPoint = mapView.toMap({ x: event.x, y: event.y });
                        openContextMenuAtPointRef.current(mapPoint, event.x, event.y);
                        return;
                    }

                    // Mobile long-press path. Touch input only; mouse and
                    // pen are handled by their native flows.
                    const lp = props.config?.longPressSettings || {};
                    const longPressEnabled = lp.enabled !== false;
                    const isTouch = (event as any).pointerType === 'touch'
                        || event.native?.pointerType === 'touch';
                    if (!longPressEnabled || !isTouch) return;

                    // If a long-press is already pending and a second
                    // pointer touches (pinch zoom), cancel and bail.
                    if (longPressPointerIdRef.current !== null) {
                        clearLongPressTimer();
                        return;
                    }

                    const duration = typeof lp.durationMs === 'number' && lp.durationMs > 0
                        ? lp.durationMs : 500;
                    const moveThreshold = typeof lp.moveThresholdPx === 'number' && lp.moveThresholdPx > 0
                        ? lp.moveThresholdPx : 10;

                    const pid = (event as any).pointerId
                        ?? event.native?.pointerId
                        ?? -1;
                    longPressPointerIdRef.current = pid;
                    longPressStartXRef.current = event.x;
                    longPressStartYRef.current = event.y;
                    longPressMoveThresholdRef.current = moveThreshold;

                    if (longPressTimerRef.current !== null) {
                        window.clearTimeout(longPressTimerRef.current);
                    }
                    longPressTimerRef.current = window.setTimeout(() => {
                        longPressTimerRef.current = null;
                        // Re-check the active pointer matches. If the
                        // gesture was cancelled, the pointer-up handler
                        // already cleared the id.
                        if (longPressPointerIdRef.current !== pid) return;

                        longPressJustFiredRef.current = true;
                        // Best-effort haptic on Android. iOS Safari ignores
                        // navigator.vibrate, which is fine. The user gets
                        // the menu either way.
                        try { navigator.vibrate?.(10); } catch { /* ignore */ }

                        const startX = longPressStartXRef.current;
                        const startY = longPressStartYRef.current;
                        const mp = mapView.toMap({ x: startX, y: startY });
                        if (mp) openContextMenuAtPointRef.current(mp, startX, startY);

                        // Clear the just-fired flag after a short window.
                        // Long enough to swallow the trailing click,
                        // short enough that a genuine subsequent tap still
                        // dismisses the menu.
                        window.setTimeout(() => {
                            longPressJustFiredRef.current = false;
                        }, 400);
                    }, duration);
                });

                // Cancel if the finger moves more than the threshold from
                // its starting point. A small displacement is allowed since
                // a finger never sits perfectly still during a press.
                mapView.on('pointer-move', (event) => {
                    if (longPressTimerRef.current === null) return;
                    const pid = (event as any).pointerId
                        ?? event.native?.pointerId
                        ?? -1;
                    if (pid !== longPressPointerIdRef.current) return;
                    const dx = event.x - longPressStartXRef.current;
                    const dy = event.y - longPressStartYRef.current;
                    const threshold = longPressMoveThresholdRef.current;
                    if (dx * dx + dy * dy > threshold * threshold) {
                        clearLongPressTimer();
                    }
                });

                mapView.on('pointer-up', (event) => {
                    const pid = (event as any).pointerId
                        ?? event.native?.pointerId
                        ?? -1;
                    if (pid === longPressPointerIdRef.current) {
                        clearLongPressTimer();
                    }
                });

                // pointer-leave covers fingers dragged off the canvas
                // without lifting (rare, but it happens at the edges).
                (mapView as any).on?.('pointer-leave', () => {
                    clearLongPressTimer();
                });

                mapView.on('click', (event) => {
                    // After a successful long-press, swallow the trailing
                    // synthetic tap so it doesn't dismiss the menu we just
                    // opened.
                    if (longPressJustFiredRef.current) return;
                    if (event.button !== 2) {
                        hideContextMenu();
                    }
                });

                // Keyboard: with the map focused, the Menu key or Shift+F10
                // (the standard context-menu keys) opens the menu at the
                // center of the map. Move the map with the arrow keys first
                // to choose the spot.
                mapView.on('key-down', (event: any) => {
                    if (!isContextMenuKey(event?.key, !!event?.native?.shiftKey)) return;
                    try { event.stopPropagation?.(); event.native?.preventDefault?.(); } catch (_) { /* ignore */ }
                    const w = Number(mapView.width) || (container as HTMLElement)?.clientWidth || 0;
                    const h = Number(mapView.height) || (container as HTMLElement)?.clientHeight || 0;
                    if (!w || !h) return;
                    const x = Math.round(w / 2);
                    const y = Math.round(h / 2);
                    const mp = mapView.toMap({ x, y }) || mapView.center;
                    if (mp) openContextMenuAtPointRef.current(mp, x, y);
                });

                mapView.on('drag', () => {
                    // A confirmed pan also cancels any in-flight long-press.
                    // Defense in depth: the move threshold should have
                    // caught it already.
                    clearLongPressTimer();
                    hideContextMenu();
                });

                // Suppress iOS Safari's native "touch callout" (the copy /
                // look-up popover that appears on long-press of any
                // element) so it doesn't fight our own long-press menu.
                // Same for text selection during a press.
                //
                // IMPORTANT: apply this to the canvas surface
                // (.esri-view-surface) only, NOT the whole MapView
                // container. The popup (.esri-ui > .esri-popup) is a
                // sibling of the surface inside the container; setting
                // user-select:none on the container is inherited by the
                // popup and makes all popup text unselectable/uncopyable
                // app-wide. Scoping to the surface keeps long-press
                // suppression on the map canvas while popup text stays
                // selectable (matches Portal Map Viewer behavior).
                try {
                    const c = container as HTMLElement;
                    const surface = c.querySelector('.esri-view-surface') as HTMLElement | null;
                    const target = surface ?? c;
                    (target.style as any).webkitTouchCallout = 'none';
                    (target.style as any).webkitUserSelect = 'none';
                    target.style.userSelect = 'none';
                    // Defensive: clear any container-level suppression a
                    // previous build of this widget may have stamped.
                    if (surface) {
                        (c.style as any).webkitTouchCallout = '';
                        (c.style as any).webkitUserSelect = '';
                        c.style.userSelect = '';
                    }
                } catch { /* ignore */ }
            }).catch(() => { });
        }
    }, [projectToLatLon, manualProjectToLatLon, projectToSpatialReference, convertToDMS, hideContextMenu, openContextMenuAtPoint, clearLongPressTimer, props.config?.copySettings, props.config?.longPressSettings]);

    // Build menu items array for keyboard navigation and rendering. Each
    // item carries a `group` so the renderer can draw a separator when the
    // group changes, and an optional `sub` flag for indented submenu rows.
    type MenuItem = { action: string; icon: string; text: string; enabled: boolean; group: string; sub?: boolean; hint?: string };
    const getMenuItems = React.useCallback(() => {
        const items: MenuItem[] = [];
        const ea = props.config?.enabledActions || {};
        const ms = props.config?.menuSettings || {};
        const cm = state.contextMenu;

        // Navigation
        if (ea.zoomIn !== false) items.push({ action: 'zoom-in', icon: 'zoom-in-fixed', text: __t("zoomIn"), enabled: true, group: 'nav' });
        if (ea.zoomOut !== false) items.push({ action: 'zoom-out', icon: 'zoom-out-fixed', text: __t("zoomOut"), enabled: true, group: 'nav' });
        if (ea.centerHere !== false) items.push({ action: 'center-here', icon: 'gps-on', text: __t("centerHere"), enabled: true, group: 'nav' });

        // Coordinates
        if (ea.copyCoordinates !== false && cm.coordinateLabel) {
            items.push({ action: 'get-coordinates', icon: 'copy-to-clipboard', text: __t("copyCoordinates"), enabled: true, group: 'coords', hint: cm.coordinateLabel });
            // Imported coordinate systems. A system sits under "More coordinate
            // formats" unless the builder gave it its own row; when that
            // submenu is turned off, every system gets its own row so none is
            // unreachable. A row appears once its projection has resolved.
            const formatsOn = ms.showCoordinateFormats !== false && !!cm.coordAlternates;
            const importedRow = (sys: ImportedCoordinateSystem, sub: boolean) => {
                const pending = cm.importedCoords === null;
                const value = cm.importedCoords ? cm.importedCoords[sys.id] : undefined;
                if (!pending && !value) return;
                items.push({ action: `copy-crs:${sys.id}`, icon: 'coordinate-system', text: importedSystemLabel(sys), enabled: true, group: 'coords', sub, hint: pending ? __t("calculating") : value });
            };
            importedSystems.forEach(sys => { if (sys.showInMainMenu === true || !formatsOn) importedRow(sys, false); });
            if (ms.showCoordinateFormats !== false && cm.coordAlternates) {
                const expanded = !!cm.copyFormatsExpanded;
                items.push({ action: 'copy-formats-toggle', icon: expanded ? 'chevron-down' : 'chevron-right', text: expanded ? __t("fewerFormats") : __t("moreCoordinateFormats"), enabled: true, group: 'coords' });
                if (expanded) {
                    const alt = cm.coordAlternates;
                    if (alt.dd) items.push({ action: 'copy-dd', icon: 'globe', text: __t("latLonDecimal"), enabled: true, group: 'coords', sub: true, hint: alt.dd });
                    if (alt.dms) items.push({ action: 'copy-dms', icon: 'compass', text: __t("latLonDms"), enabled: true, group: 'coords', sub: true, hint: alt.dms });
                    if (alt.utm) items.push({ action: 'copy-utm', icon: 'grid', text: 'UTM', enabled: true, group: 'coords', sub: true, hint: alt.utm });
                    if (alt.custom) items.push({ action: 'copy-custom', icon: 'coordinate-system', text: __t("customProjection"), enabled: true, group: 'coords', sub: true, hint: alt.custom });
                    importedSystems.forEach(sys => { if (sys.showInMainMenu !== true) importedRow(sys, true); });
                    if (alt.native) items.push({ action: 'copy-native', icon: 'map', text: __t("mapNativeXY"), enabled: true, group: 'coords', sub: true, hint: alt.native });
                    if (alt.geojson) items.push({ action: 'copy-geojson', icon: 'code', text: __t("geoJSONPoint"), enabled: true, group: 'coords', sub: true, hint: alt.geojson });
                }
            }
        }
        if (typeof cm.addressText === 'string' && cm.addressText) {
            items.push({ action: 'copy-address', icon: 'home', text: __t("copyAddress"), enabled: true, group: 'coords', hint: cm.addressText });
        }
        // Ground elevation. The row is there from the start ("Looking up
        // elevation...") so its arrival never renumbers the rows below; it is
        // dropped only where there is no height (outside the service's area).
        if (cm.elevationMeters === null || hasHeight(cm.elevationMeters)) {
            items.push({
                action: 'copy-elevation', icon: 'altitude', text: __t("copyElevation"), enabled: true, group: 'coords',
                hint: cm.elevationMeters === null
                    ? __t("lookingUpElevation")
                    : formatElevation(cm.elevationMeters, elevationUnitSetting, { ft: __t("unitFtShort"), m: __t("unitMShort") }, __locale())
            });
            // More elevation formats: works like More coordinate formats. The
            // toggle is there with the row above, so it never arrives late.
            const elevExpanded = !!cm.elevationFormatsExpanded && elevationFormatSetting.length > 0;
            if (elevationFormatSetting.length > 0) items.push({ action: 'elevation-formats-toggle', icon: elevExpanded ? 'chevron-down' : 'chevron-right', text: elevExpanded ? __t("fewerFormats") : __t("moreElevationFormats"), enabled: true, group: 'coords' });
            if (elevExpanded) {
                const names: { [k: string]: string } = {
                    ft: __t("elevationFeet"), m: __t("elevationMeters"), ftin: __t("elevationFeetInches"),
                    both: __t("elevationFeetAndMeters"), xyz: __t("elevationWithCoordinates")
                };
                elevationFormats(cm.elevationMeters, { ft: __t("unitFtShort"), m: __t("unitMShort"), in: __t("unitInShort") }, __locale(), cm.coordinateLabel, primaryCopyUnit(elevationUnitSetting))
                    .filter(f => elevationFormatSetting.indexOf(f.key) >= 0)
                    .forEach(f => items.push({ action: `copy-elevation-${f.key}`, icon: f.key === 'xyz' ? 'pin-tear' : 'altitude', text: names[f.key], enabled: true, group: 'coords', sub: true, hint: f.display }));
            }
        }

        // Graphics
        if (ea.plotMarker !== false) items.push({ action: 'plot-marker', icon: 'pin', text: __t("plotMarker"), enabled: true, group: 'graphics' });
        if (ea.plotCoordinates !== false) items.push({ action: 'plot-coordinates', icon: 'point', text: __t("plotCoordinate"), enabled: true, group: 'graphics' });
        if (ea.addText !== false) items.push({ action: 'add-text', icon: 'text', text: __t("addText"), enabled: true, group: 'graphics' });
        const graphicCount = state.coordinateMarkers.length + state.simpleMarkers.length + state.textGraphics.length;
        const anyGraphicAction = ea.plotCoordinates !== false || ea.plotMarker !== false || ea.addText !== false;
        if (graphicCount > 0 && anyGraphicAction) {
            items.push({ action: 'undo-last-graphic', icon: 'undo', text: __t("undoLastGraphic"), enabled: true, group: 'graphics' });
            items.push({ action: 'clear-all-graphics', icon: 'trash', text: __t("clearAllGraphicsGraphicCount", { graphicCount: graphicCount }), enabled: true, group: 'graphics' });
        }

        // External
        if (ea.streetView !== false) items.push({ action: 'street-view', icon: 'walking', text: __t("openInGoogleStreetView"), enabled: true, group: 'external' });
        if (ea.googleMaps !== false) items.push({ action: 'google-maps', icon: 'map-pin', text: __t("openInGoogleMaps"), enabled: true, group: 'external' });
        if (ea.pictometry !== false && props.config?.pictometryUrl) items.push({ action: 'pictometry', icon: 'camera', text: __t("openInPictometry"), enabled: true, group: 'external' });

        // Tools
        if (ea.measureDistance !== false) items.push({ action: 'measure-distance', icon: 'measure', text: __t("measureDistance"), enabled: true, group: 'tools' });
        if (ea.measureArea !== false) items.push({ action: 'measure-area', icon: 'measure-area', text: __t("measureArea"), enabled: true, group: 'tools' });

        // Information
        if (ea.whatsHere !== false) items.push({ action: 'whats-here', icon: 'question', text: __t("whatSHere2"), enabled: true, group: 'info' });
        if (ea.propertyReport && props.config?.propertyReportSettings?.targetWidgetId) {
            items.push({ action: 'property-report', icon: 'information', text: __tc(props.config.propertyReportSettings.menuLabel, "propertyInformation"), enabled: true, group: 'info' });
        }
        if (ea.mailingLabels && props.config?.mailingLabelsSettings?.targetWidgetId) {
            items.push({ action: 'mailing-labels', icon: 'envelope', text: __tc(props.config.mailingLabelsSettings.menuLabel, "mailingLabels"), enabled: true, group: 'info' });
        }

        // Custom actions. Each row goes after the last row of its chosen
        // built-in group, or into its own group at the end (the default,
        // so feature rows that arrive after the query never renumber the
        // rows above them). Feature-scoped rows show only when a feature
        // from a matching layer is under the pointer.
        const builtInGroups = ['nav', 'coords', 'graphics', 'external', 'tools', 'info'];
        const customRows: MenuItem[] = [];
        for (const a of enabledCustomActions) {
            const group = a.group && builtInGroups.indexOf(a.group) >= 0 ? a.group : 'custom';
            const icon = (a.icon || '').trim() || 'launch';
            if (a.scope !== 'feature') {
                customRows.push({ action: `custom:${a.id}`, icon, text: a.label, enabled: true, group });
                continue;
            }
            // One row per layer found under the pointer, every layer that is
            // on (points, then lines, then polygons, topmost first), so a click
            // on a street inside a district offers both.
            const feats = featuresForCustomAction(a, cm.hitFeatures);
            feats.forEach((f, fi) => {
                const hf = (a.hintField || '').trim().toLowerCase();
                let hint = '';
                if (hf) {
                    const k = Object.keys(f.attributes).find(x => x.toLowerCase() === hf);
                    if (k && f.attributes[k] != null && String(f.attributes[k]) !== '') hint = String(f.attributes[k]);
                }
                const text = fillCustomLabel(a.label, f);
                if (!hint) hint = text.indexOf(f.layerTitle) >= 0 ? (f.objectId != null ? `ID ${f.objectId}` : '') : f.layerTitle;
                customRows.push({ action: `custom:${a.id}#${fi}`, icon, text, enabled: true, group, hint: hint || undefined });
            });
        }
        for (const row of customRows) {
            const group = row.group;
            if (group === 'custom') { items.push(row); continue; }
            // Insert after the last existing row of that group; if the group
            // has no rows (all its actions turned off), the row still lands
            // where the group would sit, by walking the group order.
            let at = -1;
            for (let i = items.length - 1; i >= 0; i--) { if (items[i].group === group) { at = i; break; } }
            if (at < 0) {
                const gi = builtInGroups.indexOf(group);
                for (let i = 0; i < items.length; i++) {
                    const ig = builtInGroups.indexOf(items[i].group);
                    if (ig > gi) { at = i - 1; break; }
                }
                if (at < 0 && items.length && builtInGroups.indexOf(items[items.length - 1].group) <= gi) at = items.length - 1;
            }
            items.splice(at + 1, 0, row);
        }

        // Data action rows come last, in their own group, so their late
        // arrival never renumbers the rows above them.
        if (dataActionsOn && cm.dataActions) {
            for (const r of cm.dataActions.rows) {
                items.push({ action: r.action, icon: 'apps', text: r.label, enabled: true, group: 'data', hint: cm.dataActions.hint || undefined });
            }
        }

        return items;
    }, [props.config?.enabledActions, props.config?.menuSettings, props.config?.pictometryUrl, props.config?.propertyReportSettings?.targetWidgetId, props.config?.propertyReportSettings?.menuLabel, props.config?.mailingLabelsSettings?.targetWidgetId, props.config?.mailingLabelsSettings?.menuLabel, state.contextMenu, state.coordinateMarkers.length, state.simpleMarkers.length, state.textGraphics.length, enabledCustomActions, featuresForCustomAction, importedSystems, dataActionsOn]);


    const menuItems = getMenuItems();

    // Feature flags for the help guide, computed from the same checks
    // getMenuItems() uses so the guide never describes a row the menu hides.
    const helpFeatures: HelpFeatures = (() => {
        const ea = props.config?.enabledActions || {};
        const ms = props.config?.menuSettings || {};
        return {
            zoomIn: ea.zoomIn !== false,
            zoomOut: ea.zoomOut !== false,
            centerHere: ea.centerHere !== false,
            copyCoordinates: ea.copyCoordinates !== false,
            coordinateFormats: ms.showCoordinateFormats !== false,
            address: ms.showAddress !== false && !!props.config?.reverseGeocodeUrl,
            plotMarker: ea.plotMarker !== false,
            plotCoordinates: ea.plotCoordinates !== false,
            addText: ea.addText !== false,
            streetView: ea.streetView !== false,
            googleMaps: ea.googleMaps !== false,
            pictometry: ea.pictometry !== false && !!props.config?.pictometryUrl,
            measureDistance: ea.measureDistance !== false,
            measureArea: ea.measureArea !== false,
            whatsHere: ea.whatsHere !== false,
            propertyReport: !!ea.propertyReport && !!props.config?.propertyReportSettings?.targetWidgetId,
            mailingLabels: !!ea.mailingLabels && !!props.config?.mailingLabelsSettings?.targetWidgetId,
            hotkeys: ms.showHotkeys !== false,
            longPress: props.config?.longPressSettings?.enabled !== false,
            propertyReportLabel: __tc(props.config?.propertyReportSettings?.menuLabel, "propertyInformation"),
            mailingLabelsLabel: __tc(props.config?.mailingLabelsSettings?.menuLabel, "mailingLabels"),
            measureUnits: (() => {
                // Config stores the unit as an English key; show it in the app language.
                const u = String(props.config?.measurementSettings?.defaultUnits || 'feet');
                return ['feet', 'meters', 'kilometers', 'miles'].indexOf(u) !== -1 ? __t(u) : u;
            })(),
            importedSystems: importedSystems.map(importedSystemLabel),
            customAlways: enabledCustomActions.filter(a => a.scope !== 'feature').map(a => a.label),
            customFeature: enabledCustomActions.filter(a => a.scope === 'feature').map(a => a.label),
            dataActions: dataActionsOn,
            elevation: !!elevationUrl
        };
    })();

    const openHelp = React.useCallback(() => {
        hideContextMenu();
        setHelpOpen(true);
    }, [hideContextMenu]);

    // Handle keyboard navigation in context menu
    const handleMenuKeyDown = React.useCallback((e: React.KeyboardEvent) => {
        const items = menuItems;
        const currentIndex = state.focusedMenuIndex;

        // Number hotkeys: 1-9 trigger the corresponding visible row.
        if (props.config?.menuSettings?.showHotkeys !== false && /^[1-9]$/.test(e.key)) {
            const idx = parseInt(e.key, 10) - 1;
            if (idx < items.length) {
                e.preventDefault();
                handleContextMenuAction(items[idx].action);
                return;
            }
        }

        switch (e.key) {
            case 'ArrowDown':
                e.preventDefault();
                const nextIndex = currentIndex < items.length - 1 ? currentIndex + 1 : 0;
                setState(prev => ({ ...prev, focusedMenuIndex: nextIndex }));
                break;
            case 'ArrowUp':
                e.preventDefault();
                const prevIndex = currentIndex > 0 ? currentIndex - 1 : items.length - 1;
                setState(prev => ({ ...prev, focusedMenuIndex: prevIndex }));
                break;
            case 'Enter':
            case ' ':
                e.preventDefault();
                if (currentIndex >= 0 && currentIndex < items.length) {
                    handleContextMenuAction(items[currentIndex].action);
                }
                break;
            case 'Escape':
                e.preventDefault();
                hideContextMenu();
                break;
            case '?':
            case 'F1':
                e.preventDefault();
                openHelp();
                break;
            case 'Tab':
                e.preventDefault();
                hideContextMenu();
                break;
            case 'Home':
                e.preventDefault();
                setState(prev => ({ ...prev, focusedMenuIndex: 0 }));
                break;
            case 'End':
                e.preventDefault();
                setState(prev => ({ ...prev, focusedMenuIndex: items.length - 1 }));
                break;
        }
    }, [menuItems, state.focusedMenuIndex, handleContextMenuAction, hideContextMenu, openHelp, props.config?.menuSettings?.showHotkeys]);

    // Focus menu when it becomes visible
    React.useEffect(() => {
        if (state.contextMenu.visible && menuRef.current) {
            setState(prev => ({ ...prev, focusedMenuIndex: 0 }));
            menuRef.current.focus();
        }
    }, [state.contextMenu.visible]);

    // Menu placement. Runs after every render while the menu is open, before
    // the browser paints, so the user never sees the unplaced position.
    //   1. Put the menu at the pointer with its height capped to the viewport.
    //   2. Measure the real rendered size (content varies: address header,
    //      expanded coordinate formats, undo/clear rows).
    //   3. If it would run off the right edge, open it to the left of the
    //      pointer; if it would run off the bottom, open it above the pointer.
    //   4. Clamp whatever is left inside the viewport with a small margin.
    // The result is written straight to the element and remembered in a ref
    // so re-renders (hover, address arriving) reuse it instead of resetting
    // to the raw anchor.
    const MENU_VIEWPORT_MARGIN = 8;
    const menuPlacementRef = React.useRef<{ left: number; top: number; maxHeight: number } | null>(null);
    React.useLayoutEffect(() => {
        const el = menuRef.current;
        if (!el || !state.contextMenu.visible) {
            menuPlacementRef.current = null;
            return;
        }
        const vw = document.documentElement.clientWidth || window.innerWidth;
        const vh = document.documentElement.clientHeight || window.innerHeight;
        const m = MENU_VIEWPORT_MARGIN;
        const ax = state.contextMenu.x;
        const ay = state.contextMenu.y;
        const maxHeight = Math.max(120, vh - 2 * m);

        el.style.maxHeight = `${maxHeight}px`;
        el.style.left = `${ax}px`;
        el.style.top = `${ay}px`;
        const { width, height } = el.getBoundingClientRect();

        let left = ax;
        if (left + width + m > vw) left = ax - width;
        left = Math.min(Math.max(left, m), Math.max(m, vw - width - m));

        let top = ay;
        if (top + height + m > vh) top = ay - height;
        top = Math.min(Math.max(top, m), Math.max(m, vh - height - m));

        el.style.left = `${left}px`;
        el.style.top = `${top}px`;
        menuPlacementRef.current = { left, top, maxHeight };
    });

    // The anchor is only valid for the layout it was measured in: a window
    // resize or a page scroll moves the map under the menu, so close it.
    React.useEffect(() => {
        if (!state.contextMenu.visible) return;
        const close = () => { hideContextMenu(); };
        window.addEventListener('resize', close);
        window.addEventListener('scroll', close, true);
        return () => {
            window.removeEventListener('resize', close);
            window.removeEventListener('scroll', close, true);
        };
    }, [state.contextMenu.visible, hideContextMenu]);

    // The Add Text and Mailing Labels dialogs (components/Dialogs.tsx) manage
    // their own focus: jimu-ui's Modal keeps Tab inside, and each dialog puts
    // focus on its first field when it opens.

    const placement = menuPlacementRef.current;
    const contextMenuStyle: React.CSSProperties = {
        position: 'fixed',
        top: placement ? placement.top : state.contextMenu.y,
        left: placement ? placement.left : state.contextMenu.x,
        maxHeight: placement ? `${placement.maxHeight}px` : undefined,
        overflowY: 'auto',
        overflowX: 'hidden',
        boxSizing: 'border-box',
        backgroundColor: tokens.surface,
        color: tokens.text,
        border: `1px solid ${tokens.divider}`,
        borderRadius: tokens.radiusLg,
        boxShadow: tokens.shadowHover,
        zIndex: 2147483647,
        minWidth: '260px',
        maxWidth: '340px',
        padding: '4px 0',
        fontFamily: themeFont,
        fontSize: '14px',
        lineHeight: 1.3,
        outline: 'none'
    };

    const MONO_FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

    const getMenuItemStyle = (index: number, sub?: boolean): React.CSSProperties => {
        const focused = state.focusedMenuIndex === index;
        return {
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            padding: sub ? '6px 12px 6px 30px' : '7px 12px',
            margin: '0 4px',
            borderRadius: tokens.radius,
            cursor: 'pointer',
            fontSize: sub ? '13px' : '14px',
            lineHeight: 1.3,
            color: tokens.text,
            backgroundColor: focused ? tokens.infoBg : 'transparent',
            outline: focused ? `2px solid ${tokens.primary}` : 'none',
            outlineOffset: '-2px',
            userSelect: 'none'
        };
    };

    const showHotkeys = props.config?.menuSettings?.showHotkeys !== false;

    // Accessible MenuItem render function - NOT memoized to avoid stale closure issues.
    // Rows show a Calcite icon, the label, an optional muted hint (the value that
    // will be copied) and, for the first nine rows, a number badge matching the hotkey.
    const renderMenuItem = (item: { action: string; icon: string; text: string; sub?: boolean; hint?: string }, index: number) => (
        <div
            key={item.action}
            role="menuitem"
            tabIndex={state.focusedMenuIndex === index ? 0 : -1}
            style={getMenuItemStyle(index, item.sub)}
            onMouseDown={(e) => {
                // Stop propagation AND prevent default to avoid document handler closing menu
                e.stopPropagation();
                e.preventDefault();
            }}
            onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                handleContextMenuAction(item.action);
            }}
            onMouseEnter={() => setState(prev => ({ ...prev, focusedMenuIndex: index }))}
            onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    handleContextMenuAction(item.action);
                }
            }}
            aria-label={item.hint ? `${item.text}: ${item.hint}` : item.text}
            title={item.hint || undefined}
        >
            <span aria-hidden="true" style={{ width: '20px', display: 'flex', justifyContent: 'center', flexShrink: 0, color: item.sub ? tokens.textSecondary : tokens.primary }}>
                <CalciteIcon icon={item.icon} scale="s" />
            </span>
            <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
                <span>{item.text}</span>
                {item.hint && (
                    <span style={{ fontSize: '11px', color: tokens.textSecondary, fontFamily: MONO_FONT, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {item.hint}
                    </span>
                )}
            </span>
            {showHotkeys && index < 9 && (
                <span aria-hidden="true" style={{
                    fontSize: '10px', color: tokens.textSecondary, border: `1px solid ${tokens.divider}`, borderRadius: '3px',
                    padding: '0 5px', lineHeight: '16px', minWidth: '16px', textAlign: 'center', flexShrink: 0,
                    fontFamily: MONO_FONT
                }}>{index + 1}</span>
            )}
        </div>
    );

    // Header block: where the user right-clicked. Coordinates always; address
    // when reverse geocoding is configured (shows a subtle loading state while
    // the lookup is in flight). Clicking the address copies it.
    const renderMenuHeader = () => {
        const cm = state.contextMenu;
        const addrState = cm.addressText;
        return (
            <div style={{ padding: '8px 16px 8px', borderBottom: `1px solid ${tokens.divider}`, marginBottom: '4px' }} role="presentation">
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <div style={{ flex: 1, minWidth: 0, fontSize: '10px', letterSpacing: '0.06em', textTransform: 'uppercase', color: tokens.textSecondary, fontWeight: 600 }}>{t('location')}</div>
                    {props.config?.showHelp !== false && (
                        <Button
                            size="sm"
                            type="tertiary"
                            icon
                            title={t('helpTitle')}
                            aria-label={t('helpTitle')}
                            style={{ flexShrink: 0, marginRight: '-8px' }}
                            onMouseDown={(e: React.MouseEvent) => { e.stopPropagation(); e.preventDefault(); }}
                            onClick={(e: React.MouseEvent) => { e.stopPropagation(); e.preventDefault(); openHelp(); }}
                        >
                            <CalciteIcon icon="question" scale="s" />
                        </Button>
                    )}
                </div>
                {addrState === null && (
                    <div style={{ fontSize: '13px', color: tokens.textSecondary, fontStyle: 'italic', marginTop: '2px' }}>{t('lookingUpAddress')}</div>
                )}
                {typeof addrState === 'string' && addrState && (
                    <div
                        style={{ fontSize: '13px', fontWeight: 600, color: tokens.text, marginTop: '2px', cursor: 'copy', wordBreak: 'break-word' }}
                        title={t('clickToCopyAddress')}
                        onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); }}
                        onClick={(e) => { e.stopPropagation(); e.preventDefault(); handleContextMenuAction('copy-address'); }}
                    >{addrState}</div>
                )}
                {cm.elevationMeters === null && (
                    <div style={{ fontSize: '12px', color: tokens.textSecondary, fontStyle: 'italic', marginTop: '2px' }}>{t('lookingUpElevation')}</div>
                )}
                {hasHeight(cm.elevationMeters) && (
                    <div
                        style={{ fontSize: '12px', color: tokens.text, marginTop: '2px', cursor: 'copy' }}
                        title={t('clickToCopyElevation')}
                        onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); }}
                        onClick={(e) => { e.stopPropagation(); e.preventDefault(); handleContextMenuAction('copy-elevation'); }}
                    >{t('elevationValue', { value: formatElevation(cm.elevationMeters, elevationUnitSetting, { ft: t('unitFtShort'), m: t('unitMShort') }, __locale()) })}</div>
                )}
                {cm.coordinateLabel && (
                    <div style={{ fontSize: '11px', color: tokens.textSecondary, marginTop: '2px', fontFamily: MONO_FONT }}>{cm.coordinateLabel}</div>
                )}
            </div>
        );
    };

    // The menu is rendered in a portal on document.body so `position: fixed`
    // is measured against the viewport regardless of how the widget's own
    // container is transformed or clipped by the Experience layout.
    const renderContextMenu = () => {
        if (!state.contextMenu.visible) return null;
        const menu = (
            <div
                id="context-menu"
                ref={menuRef}
                role="menu"
                aria-label={t('mapContextMenu')}
                tabIndex={-1}
                style={contextMenuStyle}
                onKeyDown={handleMenuKeyDown}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
            >
                {renderMenuHeader()}
                {menuItems.map((item, index) => {
                    const prev = index > 0 ? menuItems[index - 1] : null;
                    const separator = prev && prev.group !== item.group
                        ? <div key={`sep-${index}`} role="separator" style={{ height: '1px', background: tokens.divider, margin: '4px 10px' }} />
                        : null;
                    return (
                        <React.Fragment key={item.action}>
                            {separator}
                            {renderMenuItem(item, index)}
                        </React.Fragment>
                    );
                })}
            </div>
        );
        return typeof document !== 'undefined' && document.body
            ? ReactDOM.createPortal(menu, document.body)
            : menu;
    };

    // CSS styles using theme - this ensures proper font inheritance
    const getWidgetStyles = () => {
        return css`
            width: 100%;
            height: 100%;
            position: relative;
            font-family: ${themeFont};

            *, *::before, *::after {
                font-family: inherit;
            }
        `;
    };

    return (
        <div className="widget-right-click-map jimu-widget" css={getWidgetStyles()}>
            {mapWidgetIds?.length > 0 ? (
                <JimuMapViewComponent
                    useMapWidgetId={mapWidgetIds[0]}
                    onActiveViewChange={onActiveViewChange}
                />
            ) : (
                <div style={{ padding: '20px', textAlign: 'center' }}>
                    <p>{t('pleaseConfigureThisWidgetToUse')}</p>
                    <p>{t('goToWidgetSettingsAndSelect')}</p>
                </div>
            )}

            {/* Accessible context menu (portaled to document.body) */}
            {renderContextMenu()}

            {/* Dialog of a data action that asked for one (Data actions setting) */}
            {dataActionElement}

            {/* Help guide (shared pattern, handoff Section 10) */}
            <HelpPopup
                open={helpOpen}
                onClose={() => { setHelpOpen(false); }}
                sections={buildHelpSections(t, helpFeatures)}
                title={t('helpTitle')}
                intro={t('helpIntro')}
                searchPlaceholder={t('helpSearchPlaceholder')}
                noMatches={t('helpNoMatches')}
                closeLabel={t('close')}
            />

            {/* Live region for screen reader announcements */}
            <div
                role="status"
                aria-live="polite"
                aria-atomic="true"
                style={{
                    position: 'absolute',
                    width: '1px',
                    height: '1px',
                    padding: 0,
                    margin: '-1px',
                    overflow: 'hidden',
                    clip: 'rect(0, 0, 0, 0)',
                    whiteSpace: 'nowrap',
                    border: 0
                }}
            >
                {state.announceMessage}
            </div>

            {/* Add Text dialog (jimu-ui Modal, theme colors) */}
            <TextInputDialog
                open={state.showTextDialog}
                onSubmit={addTextToMap}
                onCancel={cancelTextInput}
                title={t('enterYourText')}
                description={t('typeTheTextYouWantTo')}
                inputLabel={t('textLabel')}
                placeholder={t('enterTextHere')}
                submitLabel={t('addText')}
                cancelLabel={t('cancel')}
            />

            {/* Mailing Labels buffer dialog. The user ticks the box and enters
                a distance, or leaves it off; launchMailingLabels validates and
                opens the target widget. */}
            <MailingLabelsBufferDialog
                open={state.showMailingLabelsBufferDialog}
                enabled={state.mailingLabelsBufferEnabled}
                distance={state.mailingLabelsBufferDistance}
                unit={state.mailingLabelsBufferUnit}
                error={state.mailingLabelsBufferError}
                onEnabledChange={(enabled) => setState(prev => ({ ...prev, mailingLabelsBufferEnabled: enabled, mailingLabelsBufferError: '' }))}
                onDistanceChange={(distance) => setState(prev => ({ ...prev, mailingLabelsBufferDistance: distance, mailingLabelsBufferError: '' }))}
                onUnitChange={(unit) => setState(prev => ({ ...prev, mailingLabelsBufferUnit: unit }))}
                onSubmit={launchMailingLabels}
                onCancel={cancelMailingLabelsBufferDialog}
                title={__tc(props.config?.mailingLabelsSettings?.menuLabel, "mailingLabels")}
                description={t('wouldYouLikeToApplyA')}
                applyBufferLabel={t('applyABufferToTheSelection')}
                distanceLabel={t('distance')}
                unitLabel={t('bufferUnit')}
                unitNames={{ feet: t('feet'), meters: t('meters'), kilometers: t('kilometers'), miles: t('miles') }}
                submitLabel={t('apply')}
                cancelLabel={t('cancel')}
            />

        </div>
    );
};

export default Widget;