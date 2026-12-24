import { React, Immutable } from 'jimu-core';
import { JimuMapViewComponent, JimuMapView, loadArcGISJSAPIModules } from 'jimu-arcgis';
import { MapWidgetSelector, SettingSection, SettingRow } from 'jimu-ui/advanced/setting-components';
import { SymbolSelector, JimuSymbolType } from 'jimu-ui/advanced/map';
import { PlusOutlined } from 'jimu-icons/outlined/editor/plus';
import { TrashOutlined } from 'jimu-icons/outlined/editor/trash';
import { RefreshOutlined } from 'jimu-icons/outlined/editor/refresh';
import {
    Switch,
    Radio,
    TextInput,
    TextArea,
    Button,
    Select,
    Option,
    Icon,
    Tooltip,
    NumericInput,
    Alert,
    Checkbox,
    Loading
} from 'jimu-ui';
import { IMConfig, FeatureLayerConfig, PopupOverrideConfig, ArcadeExpressionInfo, WhatsHereLayerSelection, WhatsHereHighlightConfig, CustomActionConfig, ImportedCoordinateSystem, defaultWhatsHereHighlight, defaultCustomAction, computeLayerSelectionKey, parseWktInfo, normalizeWkt } from '../config';
import { hooks as __exbI18nHooks } from 'jimu-core';
import __exbI18nMessages from './translations/default';
import { __setIntl, __t, __tc } from './i18n-t'
import { checkElevationUrl, elevationFormatKeys, ELEVATION_FORMAT_KEYS } from '../runtime/lib/elevation'


// Define the field interface
interface ServiceField {
    name: string;
    alias: string;
    type: string;
}

// Layer tree node used to render the developer-facing layer selection UI.
// Each node represents a single map layer (top-level or sublayer of a service
// layer or descendant of a group layer). Only nodes with `queryable === true`
// can actually be picked at runtime — non-queryable nodes (raster layers,
// group containers) act purely as tree scaffolding for cascade selection.
interface LayerTreeNode {
    key: string;                  // selection key (matches computeLayerSelectionKey at runtime)
    title: string;
    queryable: boolean;
    isGroup: boolean;             // GroupLayer or service container (MapImageLayer) — has children, not selectable on its own
    children: LayerTreeNode[];
}

// Recursive tree node for the layer-selection UI. Renders a row with a
// tri-state checkbox (all / some / none of descendant leaves selected),
// the layer title, and any children indented below. Cascade toggling and
// the tri-state computation are driven by helpers passed down as props so
// the component stays purely presentational.
interface LayerSelectionTreeNodeProps {
    // React's list key. React consumes this before the component sees it,
    // but callers pass it inside the same props object, so it has to exist
    // on the type for the JSX to type-check.
    key?: string;
    node: LayerTreeNode;
    depth: number;
    getNodeState: (node: LayerTreeNode) => 'all' | 'some' | 'none';
    isLayerSelected: (key: string) => boolean;
    onToggle: (node: LayerTreeNode, checked: boolean) => void;
    collectLeafKeysUnder: (node: LayerTreeNode) => string[];
    // Trust toggle — group/service nodes only. When ON, every current
    // and future nested layer is auto-included at runtime.
    isTrusted: (node: LayerTreeNode) => boolean;
    // Omitted for the current exclusion model, where every layer that is not
    // unticked is searched (new layers included), so trusting is not needed.
    onTrustToggle?: (node: LayerTreeNode, trusted: boolean) => void;
}

const LayerSelectionTreeNode = (p: LayerSelectionTreeNodeProps) => {
    const [collapsed, setCollapsed] = React.useState<boolean>(false);
    const hasChildren = p.node.children && p.node.children.length > 0;
    const state = p.getNodeState(p.node);
    const checked = state === 'all';
    const indeterminate = state === 'some';
    const leafCount = p.collectLeafKeysUnder(p.node).length;

    // Layout constants. INDENT is the per-depth horizontal step; ARROW_W is
    // the fixed reserved width for the expand/collapse glyph so checkboxes
    // line up perfectly across sibling rows (regardless of whether a row is
    // a group with an arrow or a leaf with an empty placeholder).
    const INDENT = 18;
    const ARROW_W = 16;

    return (
        <div role="treeitem" aria-expanded={hasChildren ? !collapsed : undefined}>
            {/* Row */}
            <div
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    paddingLeft: `${p.depth * INDENT}px`,
                    minHeight: '26px',
                    fontSize: '12px',
                    lineHeight: '1.3'
                }}
            >
                {hasChildren ? (
                    <button
                        type="button"
                        onClick={() => setCollapsed(c => !c)}
                        aria-label={collapsed ? __t("expand") : __t("collapse")}
                        style={{
                            width: `${ARROW_W}px`,
                            height: '20px',
                            border: 'none',
                            background: 'transparent',
                            cursor: 'pointer',
                            // `currentColor` inherits the row's text color so the
                            // arrow is always visible in light *and* dark themes.
                            color: 'currentColor',
                            fontSize: '11px',
                            fontWeight: 700,
                            padding: 0,
                            margin: 0,
                            flexShrink: 0,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            opacity: 0.75
                        }}
                    >
                        {collapsed ? '▶' : '▼'}
                    </button>
                ) : (
                    <span style={{ width: `${ARROW_W}px`, flexShrink: 0 }} aria-hidden="true" />
                )}

                <label
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        margin: 0,
                        flex: 1,
                        minWidth: 0,
                        cursor: 'pointer'
                    }}
                >
                    <Checkbox
                        checked={checked}
                        indeterminate={indeterminate}
                        onChange={(e: any) => p.onToggle(p.node, e.target?.checked ?? !checked)}
                    />
                    <span
                        style={{
                            flex: 1,
                            minWidth: 0,
                            fontWeight: hasChildren ? 600 : 400,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis'
                        }}
                        title={p.node.title}
                    >
                        {p.node.title}
                    </span>
                    {hasChildren && (
                        <span style={{ fontSize: '11px', opacity: 0.6, flexShrink: 0, whiteSpace: 'nowrap' }}>
                            ({leafCount})
                        </span>
                    )}
                </label>

                {/* Trust toggle — group / map-service rows only. When ON, every
                    nested layer (including ones added later) is auto-included
                    at runtime without needing to re-tick anything. */}
                {hasChildren && p.onTrustToggle && (() => {
                    const trusted = p.isTrusted(p.node);
                    return (
                        <button
                            type="button"
                            onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                p.onTrustToggle!(p.node, !trusted);
                            }}
                            title={
                                trusted
                                    ? __t("trustedEveryNestedLayerCurrentFuture")
                                    : __t("clickToTrustThisGroupEvery")
                            }
                            style={{
                                flexShrink: 0,
                                marginLeft: '4px',
                                padding: '1px 8px',
                                fontSize: '10px',
                                fontWeight: 600,
                                lineHeight: '16px',
                                borderRadius: '10px',
                                border: trusted ? '1px solid #2e7d32' : '1px solid currentColor',
                                background: trusted ? '#2e7d32' : 'transparent',
                                color: trusted ? '#fff' : 'currentColor',
                                opacity: trusted ? 1 : 0.55,
                                cursor: 'pointer',
                                whiteSpace: 'nowrap'
                            }}
                        >
                            {trusted ? __t("trusted") : __t("trust")}
                        </button>
                    );
                })()}
            </div>

            {/* Children container with a vertical guide line drawn underneath
                the parent's expand arrow — makes nesting obvious at a glance
                in both light and dark themes. */}
            {hasChildren && !collapsed && (
                <div role="group" style={{ position: 'relative' }}>
                    <span
                        aria-hidden="true"
                        style={{
                            position: 'absolute',
                            // align under the centre of the parent's arrow glyph
                            left: `${p.depth * INDENT + Math.floor(ARROW_W / 2)}px`,
                            top: 0,
                            bottom: '12px',
                            width: '1px',
                            background: 'currentColor',
                            opacity: 0.18,
                            pointerEvents: 'none'
                        }}
                    />
                    {p.node.children.map(child => (
                        <LayerSelectionTreeNode
                            key={child.key}
                            node={child}
                            depth={p.depth + 1}
                            getNodeState={p.getNodeState}
                            isLayerSelected={p.isLayerSelected}
                            onToggle={p.onToggle}
                            collectLeafKeysUnder={p.collectLeafKeysUnder}
                            isTrusted={p.isTrusted}
                            onTrustToggle={p.onTrustToggle}
                        />
                    ))}
                </div>
            )}
        </div>
    );
};

// ─── Config XML serialization ────────────────────────────────────────────
// Used by the Import/Export Configuration section in the settings panel.
// The serializer walks the live config object recursively and emits a
// human-readable XML document; the parser walks it back into a plain JS
// object that can be wrapped in Immutable() and committed via
// onSettingChange.
//
// The schema is intentionally generic — instead of listing every field by
// hand (the rightclick config has dozens of nested sub-objects and will
// grow), we encode primitives with a `type="..."` attribute and let
// recursion handle the rest. Strings need no type attribute (default).
// This means any future config field added in config.ts will be captured
// by export and round-tripped by import without touching this code.

const RIGHTCLICK_CONFIG_ROOT_TAG = 'RightClickConfig';

const escapeXmlText = (str: string): string =>
    String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');

// XML element names must start with a letter or underscore and contain
// only letters, digits, hyphens, underscores, and periods. Config keys
// are already JS identifiers so they're always safe, but sanitize
// defensively in case a user adds something unusual.
const sanitizeXmlTagName = (name: string): string => {
    let s = String(name).replace(/[^A-Za-z0-9_\-.]/g, '_');
    if (!/^[A-Za-z_]/.test(s)) s = '_' + s;
    return s;
};

// Convert an Immutable / plain config object into a plain JS structure
// the serializer can walk. asMutable({ deep: true }) handles jimu's
// seamless-immutable wrapping; the JSON round-trip is a fallback for
// anything that's already a plain object.
const configToPlainJs = (cfg: any): any => {
    if (cfg == null) return {};
    if (typeof cfg.asMutable === 'function') {
        try { return cfg.asMutable({ deep: true }); } catch (_) { /* fall through */ }
    }
    try { return JSON.parse(JSON.stringify(cfg)); } catch (_) { return cfg; }
};

const emitXmlNode = (tag: string, value: any, depth: number): string => {
    const indent = '  '.repeat(depth);
    const safeTag = sanitizeXmlTagName(tag);

    if (value === undefined) return '';            // skip undefined entirely
    if (value === null) return `${indent}<${safeTag} null="true"/>\n`;

    if (typeof value === 'string') {
        if (value.length === 0) return `${indent}<${safeTag}/>\n`;
        // Use CDATA for multi-line / HTML-ish content (Arcade source,
        // popup content templates) so the user sees the original text
        // exactly. Escape the CDATA terminator if it appears in the value.
        if (value.indexOf('\n') !== -1 || value.indexOf('<') !== -1 || value.indexOf('&') !== -1) {
            const safe = value.replace(/]]>/g, ']]]]><![CDATA[>');
            return `${indent}<${safeTag}><![CDATA[${safe}]]></${safeTag}>\n`;
        }
        return `${indent}<${safeTag}>${escapeXmlText(value)}</${safeTag}>\n`;
    }
    if (typeof value === 'number') {
        return `${indent}<${safeTag} type="number">${value}</${safeTag}>\n`;
    }
    if (typeof value === 'boolean') {
        return `${indent}<${safeTag} type="boolean">${value}</${safeTag}>\n`;
    }
    if (Array.isArray(value)) {
        if (value.length === 0) return `${indent}<${safeTag} type="array"/>\n`;
        let s = `${indent}<${safeTag} type="array">\n`;
        for (const item of value) s += emitXmlNode('item', item, depth + 1);
        s += `${indent}</${safeTag}>\n`;
        return s;
    }
    if (typeof value === 'object') {
        const keys = Object.keys(value).filter(k => value[k] !== undefined);
        if (keys.length === 0) return `${indent}<${safeTag}/>\n`;
        let s = `${indent}<${safeTag}>\n`;
        for (const k of keys) s += emitXmlNode(k, value[k], depth + 1);
        s += `${indent}</${safeTag}>\n`;
        return s;
    }
    return `${indent}<${safeTag}>${escapeXmlText(String(value))}</${safeTag}>\n`;
};

const serializeConfigToXml = (cfg: any): string => {
    const plain = configToPlainJs(cfg);
    let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
    xml += emitXmlNode(RIGHTCLICK_CONFIG_ROOT_TAG, plain, 0);
    return xml;
};

const parseXmlElement = (el: Element): any => {
    if (el.getAttribute('null') === 'true') return null;
    const type = el.getAttribute('type');

    if (type === 'number') {
        const n = Number(el.textContent || '0');
        return Number.isFinite(n) ? n : 0;
    }
    if (type === 'boolean') {
        return (el.textContent || '').trim() === 'true';
    }
    if (type === 'array') {
        const items: any[] = [];
        for (let i = 0; i < el.children.length; i++) {
            items.push(parseXmlElement(el.children[i]));
        }
        return items;
    }

    // No explicit type: if there are element children, it's an object;
    // otherwise it's a string (or empty).
    if (el.children.length > 0) {
        const obj: Record<string, any> = {};
        for (let i = 0; i < el.children.length; i++) {
            const child = el.children[i];
            obj[child.tagName] = parseXmlElement(child);
        }
        return obj;
    }
    return el.textContent || '';
};

const parseXmlToConfig = (xmlStr: string): any => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlStr, 'text/xml');
    const parseError = doc.querySelector('parsererror');
    if (parseError) {
        throw new Error('Invalid XML: the document is not well-formed');
    }
    const root = doc.documentElement;
    if (!root || root.tagName !== RIGHTCLICK_CONFIG_ROOT_TAG) {
        throw new Error(`Expected root element <${RIGHTCLICK_CONFIG_ROOT_TAG}>, got <${root?.tagName ?? 'unknown'}>`);
    }
    return parseXmlElement(root);
};

// Local structural type for the setting props. The editor shim declares
// 'jimu-for-builder' as a shorthand module, and a shorthand module cannot be
// used as a generic type (TS2709), so the shape is spelled out here. The
// builder passes the same object either way.
interface SettingProps {
    id: string;
    config: IMConfig;
    onSettingChange: (settings: any, ...rest: any[]) => void;
    useDataSources?: any;
    useMapWidgetIds?: any;
    intl?: any;
    theme?: any;
    portalUrl?: string;
    [key: string]: any;
}

const Setting = (props: SettingProps) => {
  __setIntl((props as any).intl)
  const t = __exbI18nHooks.useTranslation(__exbI18nMessages);
    const { config } = props;

    // State for managing field loading
    const [fieldStates, setFieldStates] = React.useState<{
        [index: number]: {
            fields: ServiceField[];
            loading: boolean;
            error: string | null;
        }
    }>({});

    // State for the Import/Export Configuration section. Generated XML is
    // shown in a read-only textarea so the user can review before download.
    // Import accepts either a pasted string or a file (.xml) read via
    // FileReader. importError / importSuccess drive inline Alerts.
    const [exportXml, setExportXml] = React.useState<string>('');
    const [importXml, setImportXml] = React.useState<string>('');
    const [importError, setImportError] = React.useState<string | null>(null);
    const [importSuccess, setImportSuccess] = React.useState<boolean>(false);
    const importFileInputRef = React.useRef<HTMLInputElement>(null);
    const defaultEnabledActions = {
        zoomIn: true,
        zoomOut: true,
        centerHere: true,
        copyCoordinates: true,
        plotCoordinates: true,
        plotMarker: true,
        addText: true,
        streetView: true,
        googleMaps: true,
        pictometry: true,
        measureDistance: true,
        measureArea: true,
        whatsHere: true,
        propertyReport: false,
        mailingLabels: false
    };

    const defaultMeasurementSettings = {
        defaultUnits: 'feet' as const,
        unitDisplay: 'single' as const
    };

    const defaultLongPressSettings = {
        enabled: true,
        durationMs: 500,
        moveThresholdPx: 10
    };

    const defaultMenuSettings = {
        showAddress: true,
        showHotkeys: true,
        showCoordinateFormats: true
    };

    const defaultMarkerSettings = {
        markerSize: 8,
        markerColor: '#0078ff',
        markerStyle: 'circle',
        markerOutlineColor: '#ffffff',
        markerOutlineWidth: 1,
        markerOpacity: 1,
        markerAngle: 0,
        markerXOffset: 0,
        markerYOffset: 0,
        customPath: ''
    };

    const defaultPlotSettings = {
        markerSize: 12,
        markerColor: '#ff6b6b',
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

    const defaultTextSettings = {
        fontSize: 14,
        fontColor: '#000000',
        fontFamily: 'Arial',
        fontWeight: 'bold',
        haloColor: '#ffffff',
        haloSize: 2,
        backgroundColor: 'transparent',
        backgroundOpacity: 0.8
    };

    const enabledActions = React.useMemo(() =>
        ({ ...defaultEnabledActions, ...config.enabledActions }),
        [config.enabledActions]
    );

    const measurementSettings = React.useMemo(() =>
        ({ ...defaultMeasurementSettings, ...config.measurementSettings }),
        [config.measurementSettings]
    );

    const longPressSettings = React.useMemo(() =>
        ({ ...defaultLongPressSettings, ...config.longPressSettings }),
        [config.longPressSettings]
    );

    const menuSettings = React.useMemo(() =>
        ({ ...defaultMenuSettings, ...config.menuSettings }),
        [config.menuSettings]
    );

    const plotSettings = React.useMemo(() =>
        ({ ...defaultPlotSettings, ...config.plotSettings }),
        [config.plotSettings]
    );

    const markerSettings = React.useMemo(() =>
        ({ ...defaultMarkerSettings, ...config.markerSettings }),
        [config.markerSettings]
    );

    const textSettings = React.useMemo(() =>
        ({ ...defaultTextSettings, ...config.textSettings }),
        [config.textSettings]
    );

    const defaultCopySettings = {
        coordinateSystem: 'map',
        customWkid: undefined,
        coordinateFormat: 'decimal',
        decimalPlaces: 2
    };

    const copySettings = React.useMemo(() =>
        ({ ...defaultCopySettings, ...config.copySettings }),
        [config.copySettings]
    );

    // Helper function to check if measurement actions are enabled
    const isMeasurementEnabled = React.useMemo(() =>
        enabledActions.measureDistance || enabledActions.measureArea,
        [enabledActions.measureDistance, enabledActions.measureArea]
    );

    // In ExB developer edition builder mode, the appConfig.widgets in the store
    // only contains builder framework widgets. The actual user-placed widgets
    // are in the experience's config file on disk. We provide a text input
    // and a helper button to scan the app config for property-report widgets.
    //
    // Each detected widget carries its URI so the dropdowns elsewhere in this
    // settings panel can distinguish "container" widgets (widget controllers
    // and accordion layouts) from regular widgets without a second lookup.
    const [detectedWidgets, setDetectedWidgets] = React.useState<Array<{ id: string; label: string; uri?: string }>>([]);
    const [scanning, setScanning] = React.useState(false);

    const scanForPropertyReportWidgets = React.useCallback(async () => {
        setScanning(true);
        try {
            // Parse app ID from URL - ExB dev edition uses ?id=N or /experience/N/
            const url = new URL(window.location.href);
            let appId = url.searchParams.get('id');
            if (!appId) {
                const pathMatch = window.location.href.match(/experience\/(\d+)/);
                appId = pathMatch ? pathMatch[1] : null;
            }
            if (!appId) {
                alert(t('couldNotDetermineAppIdFrom'));
                setScanning(false);
                return;
            }

            // ExB developer edition serves apps from server/public/apps/{id}/
            const baseUrl = window.location.origin;
            const possiblePaths = [
                `${baseUrl}/apps/${appId}/config.json`,
                `/apps/${appId}/config.json`,
            ];

            let appConfigData: any = null;

            for (const path of possiblePaths) {
                try {
                    const resp = await fetch(path);
                    if (resp.ok) {
                        const text = await resp.text();
                        try {
                            const data = JSON.parse(text);
                            if (data.widgets) {
                                appConfigData = data;
                                break;
                            }
                        } catch { /* not valid JSON */ }
                    }
                } catch { /* try next */ }
            }

            if (appConfigData?.widgets) {
                // Show all user widgets sorted alphabetically, with each
                // widget's URI included so the container-type dropdowns can
                // tell controllers / accordions apart from regular widgets.
                const allWidgets = Object.entries(appConfigData.widgets)
                    .map(([id, w]: [string, any]) => ({
                        id,
                        label: w.label || id,
                        uri: (w.uri || '') as string
                    }))
                    .sort((a, b) => a.label.localeCompare(b.label));
                setDetectedWidgets(allWidgets);
            } else {
                console.warn('Right-Click Scan: Could not load config.json');
                alert(__t("couldNotLoadAppConfigPlease", { value1: appId }));
            }
        } catch (e) {
            console.warn('Right-Click Scan: Error', e);
        }
        setScanning(false);
    }, []);

    // Classify a widget's URI as 'controller', 'accordion', or 'other'.
    // Used by the Property Report / Mailing Labels parent-container dropdowns
    // to filter the candidate list AND to display a small badge so the dev
    // can tell at a glance whether a candidate is a controller or an
    // accordion. Match is case-insensitive and tolerant of trailing
    // slashes / version segments.
    const classifyContainerUri = (uri?: string): 'controller' | 'accordion' | 'other' => {
        const u = (uri || '').toLowerCase();
        if (u.indexOf('common/controller') >= 0) return 'controller';
        if (u.indexOf('layout/accordion') >= 0 || u.indexOf('/accordion/') >= 0 || u.endsWith('/accordion')) return 'accordion';
        return 'other';
    };

    // List of container-capable widgets (controllers + accordions). Used to
    // populate the "Parent Container" dropdowns. Falls back to widgets whose
    // label hints at controller/accordion if URIs weren't captured (older
    // scans), so the UI still works on partially-populated state.
    const containerWidgets = React.useMemo(() => {
        return detectedWidgets.filter(w => {
            const cls = classifyContainerUri(w.uri);
            if (cls === 'controller' || cls === 'accordion') return true;
            const lbl = (w.label || '').toLowerCase();
            return lbl.includes('controller') || lbl.includes('accordion');
        });
    }, [detectedWidgets]);

    // Function to fetch fields from Feature Service
    const fetchFieldsFromService = async (url: string, layerIndex: number) => {
        if (!url.trim()) return;

        setFieldStates(prev => ({
            ...prev,
            [layerIndex]: { fields: [], loading: true, error: null }
        }));

        try {
            const serviceUrl = url.trim();
            // esriRequest, not fetch: it adds the signed-in user's token for a
            // secured service, in a header or form body, never in the address.
            const [esriRequest] = await loadArcGISJSAPIModules(['esri/request']);
            const response: any = await esriRequest(serviceUrl, { query: { f: 'json' }, responseType: 'json' });
            const data = response?.data || {};

            if (data.error) {
                throw new Error(data.error.message || 'Service returned an error');
            }

            if (!data.fields || !Array.isArray(data.fields)) {
                throw new Error('No fields found in service response');
            }

            const serviceFields: ServiceField[] = data.fields.map((field: any) => ({
                name: field.name,
                alias: field.alias || field.name,
                type: field.type
            }));

            setFieldStates(prev => ({
                ...prev,
                [layerIndex]: { fields: serviceFields, loading: false, error: null }
            }));

        } catch (error) {
            console.error('Error fetching fields:', error);
            setFieldStates(prev => ({
                ...prev,
                [layerIndex]: {
                    fields: [],
                    loading: false,
                    error: __tc(error.message, "failedToFetchFieldsFromService")
                }
            }));
        }
    };

    // ─── Import / Export Configuration handlers ─────────────────────────────

    // Build the XML and stash it in state so the textarea renders it; the
    // user can review and copy/download from there.
    const handleGenerateExport = () => {
        const xml = serializeConfigToXml(config);
        setExportXml(xml);
    };

    const handleCopyExport = () => {
        const xml = exportXml || serializeConfigToXml(config);
        if (!exportXml) setExportXml(xml);
        try {
            if (navigator?.clipboard?.writeText) {
                navigator.clipboard.writeText(xml);
            }
        } catch (_) { /* clipboard may be blocked by browser policy — silent */ }
    };

    // Generate fresh XML for the download even if the user hasn't clicked
    // "Generate XML" first — convenience.
    const handleDownloadExport = () => {
        const xml = serializeConfigToXml(config);
        try {
            const blob = new Blob([xml], { type: 'application/xml' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            // Timestamped filename so multiple exports don't collide.
            const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
            a.download = `rightclick-config-${ts}.xml`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        } catch (err) {
            // Surface the error in the export textarea so the user sees
            // something concrete instead of a silent failure.
            setExportXml(`<!-- Download failed: ${(err as any)?.message || __t("unknownError")} -->\n${xml}`);
        }
    };

    const handleFileImport = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
            const text = ev.target?.result as string;
            setImportXml(text || '');
            setImportError(null);
            setImportSuccess(false);
        };
        reader.onerror = () => {
            setImportError('Failed to read the selected file.');
        };
        reader.readAsText(file);
        // Clear the input so selecting the same file twice still fires onChange.
        if (importFileInputRef.current) importFileInputRef.current.value = '';
    };

    const handleImport = () => {
        setImportError(null);
        setImportSuccess(false);

        const text = importXml.trim();
        if (!text) {
            setImportError('Paste XML, or load a configuration file first.');
            return;
        }

        let parsed: any;
        try {
            parsed = parseXmlToConfig(text);
        } catch (err: any) {
            setImportError(__tc(err?.message, "failedToParseXml"));
            return;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            setImportError('Imported XML did not contain a configuration object.');
            return;
        }

        // Preserve environment-specific keys that shouldn't transfer across
        // Experiences:
        //   - useMapWidgetIds: tied to *this* Experience's map widget ids;
        //     replacing it would unbind the widget from the map.
        // Everything else (popup overrides, layer selection, plot styles,
        // measurement defaults, etc.) is portable and is overwritten.
        const currentMapWidgetIds = (config as any)?.useMapWidgetIds;
        const preservedMapWidgetIds =
            currentMapWidgetIds && typeof currentMapWidgetIds.asMutable === 'function'
                ? currentMapWidgetIds.asMutable()
                : (Array.isArray(currentMapWidgetIds) ? [...currentMapWidgetIds] : []);
        parsed.useMapWidgetIds = preservedMapWidgetIds;

        try {
            props.onSettingChange({
                id: (props as any).id,
                config: Immutable(parsed) as any
            });
        } catch (err: any) {
            setImportError(__tc(err?.message, "failedToApplyTheImportedConfiguration"));
            return;
        }

        setImportSuccess(true);
        setImportXml('');
        // Auto-clear the success message after a few seconds so it doesn't
        // linger.
        setTimeout(() => setImportSuccess(false), 4000);
    };

    const onMapWidgetSelected = (useMapWidgetIds: string[]) => {
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                useMapWidgetIds: Immutable(useMapWidgetIds)
            })
        });
    };

    const updateEnabledAction = (action: string, value: boolean) => {
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                enabledActions: {
                    ...enabledActions,
                    [action]: value
                }
            })
        });
    };

    const updateCoordinateSystem = (value: 'map' | 'webMercator') => {
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                coordinateSystem: value
            })
        });
    };

    const updateMeasurementSetting = (property: keyof typeof measurementSettings, value: any) => {
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                measurementSettings: {
                    ...measurementSettings,
                    [property]: value
                }
            })
        });
    };

    // Data actions setting. Stored only once the author touches it, so apps
    // saved before it existed carry no dataActions key and stay off.
    const updateDataActions = (property: 'enabled' | 'maxRows', value: any) => {
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                dataActions: {
                    ...(config.dataActions || {}),
                    [property]: value
                }
            })
        });
    };

    // Elevation setting. Stored only once the author touches it, so apps
    // saved before it existed carry no elevation key and stay off.
    const updateElevation = (property: 'enabled' | 'url' | 'units' | 'formats', value: any) => {
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                elevation: {
                    ...(config.elevation || {}),
                    [property]: value
                }
            })
        });
    };

    const updateMenuSetting = (property: keyof typeof menuSettings, value: any) => {
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                menuSettings: {
                    ...menuSettings,
                    [property]: value
                }
            })
        });
    };

    const updateLongPressSetting = (property: keyof typeof longPressSettings, value: any) => {
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                longPressSettings: {
                    ...longPressSettings,
                    [property]: value
                }
            })
        });
    };

    const updatePlotSetting = (property: keyof typeof plotSettings, value: any) => {
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                plotSettings: {
                    ...plotSettings,
                    [property]: value
                }
            })
        });
    };

    const updateMarkerSetting = (property: keyof typeof markerSettings, value: any) => {
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                markerSettings: {
                    ...markerSettings,
                    [property]: value
                }
            })
        });
    };

    const updateTextSetting = (property: keyof typeof textSettings, value: any) => {
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                textSettings: {
                    ...textSettings,
                    [property]: value
                }
            })
        });
    };

    const updateCopySetting = (property: keyof typeof copySettings, value: any) => {
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                copySettings: {
                    ...copySettings,
                    [property]: value
                }
            })
        });
    };

    // ── Imported coordinate systems (.prj file or pasted WKT) ──────────────
    // Each one adds a copy row to the context menu. The text is only checked
    // for structure here (parseWktInfo, pure text); the Maps SDK does the real
    // parsing at runtime, because nothing under src/setting may import esri/*.
    const importedSystems: ImportedCoordinateSystem[] = React.useMemo(() => {
        const list: any = (config.copySettings as any)?.importedSystems;
        if (!list || !list.length) return [];
        const out: ImportedCoordinateSystem[] = [];
        for (let i = 0; i < list.length; i++) out.push({ ...(list[i] as any) });
        return out;
    }, [config.copySettings]);

    const [crsPasteText, setCrsPasteText] = React.useState<string>('');
    const [crsPasteOpen, setCrsPasteOpen] = React.useState<boolean>(false);
    const [crsError, setCrsError] = React.useState<string | null>(null);
    const crsFileInputRef = React.useRef<HTMLInputElement>(null);

    const saveImportedSystems = (next: ImportedCoordinateSystem[]) => {
        updateCopySetting('importedSystems' as any, next);
    };

    // Validate the text and append it to the list. Returns true when added.
    const addImportedSystem = (rawText: string, sourceName?: string): boolean => {
        const wkt = normalizeWkt(rawText);
        const info = parseWktInfo(wkt);
        if (!info.valid) {
            setCrsError(
                info.reason === 'empty' ? t('crsErrorEmpty')
                    : info.reason === 'unbalanced' ? t('crsErrorUnbalanced')
                        : t('crsErrorNotWkt')
            );
            return false;
        }
        if (importedSystems.some(sys => normalizeWkt(sys.wkt) === wkt)) {
            setCrsError(t('crsErrorDuplicate', { name: info.name }));
            return false;
        }
        // Label: the name inside the WKT, else the file name without extension.
        const fromFile = (sourceName || '').replace(/\.[^.]+$/, '');
        const label = info.name || fromFile || t('crsDefaultLabel');
        const id = `crs_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`;
        saveImportedSystems([
            ...importedSystems,
            { id, label, wkt, decimalPlaces: info.projected ? 2 : 6, axisOrder: 'en', showInMainMenu: false }
        ]);
        setCrsError(null);
        return true;
    };

    const handleCrsFile = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => { addImportedSystem((ev.target?.result as string) || '', file.name); };
        reader.onerror = () => { setCrsError(t('crsErrorRead')); };
        reader.readAsText(file);
        // Clear the input so choosing the same file twice still fires onChange.
        if (crsFileInputRef.current) crsFileInputRef.current.value = '';
    };

    const updateImportedSystem = (index: number, patch: Partial<ImportedCoordinateSystem>) => {
        saveImportedSystems(importedSystems.map((sys, i) => (i === index ? { ...sys, ...patch } : sys)));
    };

    const removeImportedSystem = (index: number) => {
        saveImportedSystems(importedSystems.filter((_, i) => i !== index));
    };

    const updateWhatsHereUrl = (value: string) => {
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                reverseGeocodeUrl: value
            })
        });
    };

    const updateReverseGeocodeWkid = (value: string) => {
        const wkid = parseInt(value, 10);
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                reverseGeocodeWkid: isNaN(wkid) ? undefined : wkid
            })
        });
    };

    const updatePictometryUrl = (value: string) => {
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                pictometryUrl: value
            })
        });
    };

    const updatePropertyReportSetting = (property: string, value: any) => {
        const currentSettings = config.propertyReportSettings || {};
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                propertyReportSettings: {
                    ...currentSettings,
                    [property]: value
                }
            })
        });
    };

    // Update several propertyReportSettings fields in a single onSettingChange
    // call. Two sequential single-field updates race because each reads
    // `config` from the closure, which doesn't update synchronously after
    // onSettingChange — so the second update would overwrite the first.
    const updatePropertyReportSettings = (patch: Record<string, any>) => {
        const currentSettings = config.propertyReportSettings || {};
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                propertyReportSettings: {
                    ...currentSettings,
                    ...patch
                }
            })
        });
    };

    const updateMailingLabelsSetting = (property: string, value: any) => {
        const currentSettings = config.mailingLabelsSettings || {};
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                mailingLabelsSettings: {
                    ...currentSettings,
                    [property]: value
                }
            })
        });
    };

    const updateMailingLabelsSettings = (patch: Record<string, any>) => {
        const currentSettings = config.mailingLabelsSettings || {};
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                mailingLabelsSettings: {
                    ...currentSettings,
                    ...patch
                }
            })
        });
    };

    const updateFeatureLayer = (index: number, layer: FeatureLayerConfig) => {
        const updated = [...(config.featureLayers || [])];
        updated[index] = layer;
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({ ...config, featureLayers: updated })
        });
    };

    const addFeatureLayer = () => {
        const newLayer: FeatureLayerConfig = {
            name: '',
            url: '',
            fields: []
        };
        const updated = [...(config.featureLayers || []), newLayer];
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({ ...config, featureLayers: updated })
        });
    };

    const removeFeatureLayer = (index: number) => {
        const updated = [...(config.featureLayers || [])];
        updated.splice(index, 1);
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({ ...config, featureLayers: updated })
        });

        setFieldStates(prev => {
            const newState = { ...prev };
            delete newState[index];
            return newState;
        });
    };

    const updateWhatsHereSettings = (property: string, value: any) => {
        const whatsHereSettings = config.whatsHereSettings || {};
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                whatsHereSettings: {
                    ...whatsHereSettings,
                    [property]: value
                }
            })
        });
    };

    const updateUISettings = (property: string, value: any) => {
        const uiSettings = config.uiSettings || {};
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                uiSettings: {
                    ...uiSettings,
                    [property]: value
                }
            })
        });
    };

    const updateWhatsHereHighlight = (property: keyof WhatsHereHighlightConfig, value: any) => {
        const current = (config.whatsHereHighlight as any) || defaultWhatsHereHighlight;
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({
                ...config,
                whatsHereHighlight: {
                    ...current,
                    [property]: value
                }
            })
        });
    };

    // ─── Popup override helpers (Arcade-driven) ──────────────────────────────
    const generateOverrideId = (): string => {
        return `ovr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    };

    const updatePopupOverrides = (next: PopupOverrideConfig[]) => {
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({ ...config, popupOverrides: next })
        });
    };

    const addPopupOverride = () => {
        const current: PopupOverrideConfig[] = (config.popupOverrides as any) || [];
        const next: PopupOverrideConfig = {
            id: generateOverrideId(),
            enabled: true,
            matchUrl: '',
            matchTitle: '',
            title: '',
            content: '<div style="padding:4px 0;">\n  <!-- HTML with placeholders. Examples:\n       {NAME}                         field value (HTML-escaped)\n       {expression/myCalc}            Arcade result (raw HTML)\n  -->\n  <p><strong>{NAME}</strong></p>\n</div>',
            expressionInfos: []
        };
        updatePopupOverrides([...current, next]);
    };

    const updatePopupOverride = (index: number, patch: Partial<PopupOverrideConfig>) => {
        const current: PopupOverrideConfig[] = ((config.popupOverrides as any) || []).slice();
        if (!current[index]) return;
        current[index] = { ...current[index], ...patch };
        updatePopupOverrides(current);
    };

    const removePopupOverride = (index: number) => {
        const current: PopupOverrideConfig[] = ((config.popupOverrides as any) || []).slice();
        current.splice(index, 1);
        updatePopupOverrides(current);
    };

    const addOverrideExpression = (overrideIndex: number) => {
        const current: PopupOverrideConfig[] = ((config.popupOverrides as any) || []).slice();
        if (!current[overrideIndex]) return;
        const exprs: ArcadeExpressionInfo[] = (current[overrideIndex].expressionInfos || []).slice();
        const usedNames = new Set(exprs.map(e => e?.name).filter(Boolean));
        let n = exprs.length + 1;
        let proposed = `expr${n}`;
        while (usedNames.has(proposed)) { n++; proposed = `expr${n}`; }
        exprs.push({ name: proposed, title: '', expression: '// return something\nreturn $feature.OBJECTID;', returnType: 'string' });
        current[overrideIndex] = { ...current[overrideIndex], expressionInfos: exprs };
        updatePopupOverrides(current);
    };

    const updateOverrideExpression = (overrideIndex: number, exprIndex: number, patch: Partial<ArcadeExpressionInfo>) => {
        const current: PopupOverrideConfig[] = ((config.popupOverrides as any) || []).slice();
        if (!current[overrideIndex]) return;
        const exprs: ArcadeExpressionInfo[] = (current[overrideIndex].expressionInfos || []).slice();
        if (!exprs[exprIndex]) return;
        exprs[exprIndex] = { ...exprs[exprIndex], ...patch };
        current[overrideIndex] = { ...current[overrideIndex], expressionInfos: exprs };
        updatePopupOverrides(current);
    };

    const removeOverrideExpression = (overrideIndex: number, exprIndex: number) => {
        const current: PopupOverrideConfig[] = ((config.popupOverrides as any) || []).slice();
        if (!current[overrideIndex]) return;
        const exprs: ArcadeExpressionInfo[] = (current[overrideIndex].expressionInfos || []).slice();
        exprs.splice(exprIndex, 1);
        current[overrideIndex] = { ...current[overrideIndex], expressionInfos: exprs };
        updatePopupOverrides(current);
    };

    // ─── Custom action helpers ───────────────────────────────────────────────
    const customActionsList = (): CustomActionConfig[] => {
        const raw: any = config.customActions;
        const arr = raw && typeof raw.asMutable === 'function' ? raw.asMutable({ deep: true }) : raw;
        return Array.isArray(arr) ? arr.slice() : [];
    };

    const writeCustomActions = (next: CustomActionConfig[]) => {
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({ ...configToPlainJs(config), customActions: next })
        });
    };

    const addCustomAction = () => writeCustomActions([...customActionsList(), defaultCustomAction()]);

    const updateCustomAction = (index: number, patch: Partial<CustomActionConfig>) => {
        const current = customActionsList();
        if (!current[index]) return;
        current[index] = { ...current[index], ...patch };
        writeCustomActions(current);
    };

    const removeCustomAction = (index: number) => {
        const current = customActionsList();
        current.splice(index, 1);
        writeCustomActions(current);
    };

    const moveCustomAction = (index: number, dir: -1 | 1) => {
        const current = customActionsList();
        const j = index + dir;
        if (!current[index] || !current[j]) return;
        const tmp = current[index]; current[index] = current[j]; current[j] = tmp;
        writeCustomActions(current);
    };

    // ─── Layer-selection tree state + helpers ────────────────────────────────
    // The developer picks which layers feed What's Here via a checkbox tree
    // built from the live map's actual layer hierarchy (top-level layers,
    // group layer descendants, and MapImageLayer sublayers).
    const [layerTree, setLayerTree] = React.useState<LayerTreeNode[]>([]);
    const [allLeafKeys, setAllLeafKeys] = React.useState<string[]>([]);
    const [layerTreeReady, setLayerTreeReady] = React.useState<boolean>(false);

    // Build the layer tree from a live MapView. Mirrors the walk in widget.tsx
    // exactly so the selection keys line up at runtime.
    const buildLayerTree = React.useCallback((view: any): { tree: LayerTreeNode[]; leafKeys: string[] } => {
        const leafKeys: string[] = [];

        const buildNode = (lyr: any, depth: number): LayerTreeNode | null => {
            if (!lyr || depth > 20) return null;

            const lyrType = String(lyr.type || '').toLowerCase();
            const lyrCls = String(lyr.declaredClass || '');
            const queryable = typeof lyr.queryFeatures === 'function';
            const isGroup =
                lyrType === 'group' ||
                lyrCls.indexOf('GroupLayer') >= 0;
            const isMapImageLike =
                lyrType === 'map-image' ||
                lyrType === 'tile' ||
                lyrType === 'imagery-tile' ||
                lyrCls.indexOf('MapImageLayer') >= 0 ||
                lyrCls.indexOf('TileLayer') >= 0;

            const children: LayerTreeNode[] = [];

            // GroupLayer children
            const groupChildren = lyr?.layers?.items;
            if (Array.isArray(groupChildren)) {
                for (const c of groupChildren) {
                    const node = buildNode(c, depth + 1);
                    if (node) children.push(node);
                }
            }

            // MapImageLayer / TileLayer sublayers (flat list — already includes
            // descendants of internal group sublayers).
            const subs = lyr?.allSublayers?.items;
            if (Array.isArray(subs)) {
                for (const sub of subs) {
                    // Skip group-only sublayers (no queryFeatures, no useful
                    // sublayer-of-sublayer expansion because allSublayers is flat).
                    if (typeof sub?.queryFeatures !== 'function') continue;
                    const subKey = computeLayerSelectionKey(sub);
                    leafKeys.push(subKey);
                    children.push({
                        key: subKey,
                        title: sub.title || __t("sublayerId", { id: sub.id }),
                        queryable: true,
                        isGroup: false,
                        children: []
                    });
                }
            }

            const key = computeLayerSelectionKey(lyr);

            // Decide whether this node itself counts as a "leaf" (selectable
            // queryable layer). Groups and map-service containers are NEVER
            // leaves themselves — only their queryable descendants are.
            if (queryable && !isGroup && !isMapImageLike) {
                leafKeys.push(key);
            }

            return {
                key,
                title: __tc(lyr.title || lyr.id, "layer"),
                queryable: queryable && !isGroup && !isMapImageLike,
                isGroup: isGroup || isMapImageLike,
                children
            };
        };

        const topLayers = (view.map as any)?.layers?.items
            || (view.map as any)?.allLayers?.items
            || [];

        // Only top-level layers (allLayers is a flat list that includes
        // descendants; we want the actual hierarchy here).
        const tops = (view.map as any)?.layers?.items || topLayers;

        const tree: LayerTreeNode[] = [];
        for (const top of tops) {
            const node = buildNode(top, 0);
            if (node) tree.push(node);
        }

        return { tree, leafKeys: Array.from(new Set(leafKeys)) };
    }, []);

    // Wire JimuMapViewComponent → tree state. Triggers when the source map
    // widget loads.
    const onMapViewActivated = React.useCallback((jmv: JimuMapView) => {
        if (!jmv?.view) {
            setLayerTree([]);
            setAllLeafKeys([]);
            setLayerTreeReady(false);
            return;
        }
        const view = jmv.view as any;
        view.when(() => {
            try {
                const { tree, leafKeys } = buildLayerTree(view);
                setLayerTree(tree);
                setAllLeafKeys(leafKeys);
                setLayerTreeReady(true);
            } catch (_e) {
                setLayerTreeReady(true);
            }
        }).catch(() => {
            setLayerTreeReady(true);
        });
    }, [buildLayerTree]);

    // Compute the EFFECTIVE selection set: actual queryable layer keys that
    // would be queried at runtime. mode 'all' or unset = every leaf.
    //
    // The persisted `selectedKeys` list can contain GROUP keys when the dev
    // selected an entire group in the UI (see writeSelection — we collapse
    // fully-covered groups to a single key so layers added later are
    // auto-included). When that happens, we expand each group key back into
    // its current queryable descendant keys here, so the UI's tri-state
    // checkboxes accurately reflect what's selected.
    const getEffectiveSelection = (): Set<string> => {
        const sel: WhatsHereLayerSelection | undefined = config.whatsHereLayerSelection as any;
        if (!sel || !sel.mode || sel.mode === 'all') return new Set(allLeafKeys);

        // Exclusion list (2.4.0): every leaf except those under an excluded key.
        if (sel.mode === 'excluded') {
            const excluded = new Set(sel.excludedKeys || []);
            const kept = new Set<string>();
            const walk = (node: LayerTreeNode, inheritExcluded: boolean): void => {
                const out = inheritExcluded || excluded.has(node.key);
                if (!node.isGroup && node.queryable && !out) kept.add(node.key);
                for (const child of node.children) walk(child, out);
            };
            for (const root of layerTree) walk(root, false);
            return kept;
        }

        // Legacy include list. A trusted group counts as selected, so its
        // layers stay selected when the config is converted below.
        const stored = new Set([...(sel.selectedKeys || []), ...((sel as any).trustedGroupKeys || [])]);
        // A top-level layer the list does not mention anywhere was added (or
        // removed and added back with a new id) after the list was saved.
        // The runtime searches it (makeSelectionFilter), so show it ticked
        // and keep it ticked when the list is converted.
        const savedPlusServices = new Set(stored);
        for (const k of Array.from(stored)) if (k.indexOf('::sub::') > 0) savedPlusServices.add(k.slice(0, k.indexOf('::sub::')));
        const mentions = (node: LayerTreeNode): boolean => savedPlusServices.has(node.key) || node.children.some(mentions);

        // Walk the tree and, for any group whose key is stored, add every
        // queryable descendant of that group to the effective set. Leaf keys
        // already in the stored set are kept as-is.
        const effective = new Set<string>();
        const expand = (node: LayerTreeNode, inheritSelected: boolean): void => {
            const nodeSelected = inheritSelected || stored.has(node.key);
            if (!node.isGroup && node.queryable && nodeSelected) {
                effective.add(node.key);
            }
            for (const child of node.children) expand(child, nodeSelected);
        };
        for (const root of layerTree) expand(root, !mentions(root));

        return effective;
    };

    // Persist a new effective selection. If it covers every leaf, collapse to
    // mode='all' (cleaner config + survives layers added later).
    //
    // For partial selections, we ALSO collapse any GroupLayer whose entire
    // queryable descendant set is selected into a single group-key entry.
    // The runtime filter walks ancestor keys, so storing the group key alone
    // is equivalent to listing every leaf — with the bonus that layers added
    // to that group *after* this setting is saved (programmatically, via
    // add-data, via webmap edits) will be auto-included because their
    // ancestor's key is in the selection. Without this collapse step, the
    // selection would be a frozen list of the leaves present at save time.
    const writeSelection = (effective: Set<string>) => {
        const allOn = allLeafKeys.length === 0 || allLeafKeys.every(k => effective.has(k));
        if (allOn) {
            const next: WhatsHereLayerSelection = { mode: 'all' };
            props.onSettingChange({
                id: (props as any).id,
                config: Immutable({ ...config, whatsHereLayerSelection: next })
            });
            return;
        }

        // Store what is unticked, not what is ticked. At runtime every layer
        // that is switched on is searched unless it (or a group above it) is
        // in this list, so layers added to the map later, by a layer list's
        // Add data or by a web map edit, are searched without coming back
        // here. A group whose every layer is unticked is stored as the group
        // key, so layers added to that group later stay out too.
        const leafOut = new Set<string>(allLeafKeys.filter(k => !effective.has(k)));
        const excluded = new Set<string>(leafOut);
        const recurse = (node: LayerTreeNode): void => {
            for (const child of node.children) recurse(child);
            if (!node.isGroup) return;
            const leaves = collectLeafKeysUnder(node);
            if (leaves.length === 0 || !leaves.every(k => leafOut.has(k))) return;
            // Replace every key below this group (leaves and smaller groups
            // already collapsed) with the group's own key.
            const drop = (n: LayerTreeNode): void => { for (const c of n.children) { excluded.delete(c.key); drop(c); } };
            drop(node);
            excluded.add(node.key);
        };
        for (const root of layerTree) recurse(root);

        const next: WhatsHereLayerSelection = {
            mode: 'excluded',
            excludedKeys: Array.from(excluded)
        };
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({ ...config, whatsHereLayerSelection: next })
        });
    };

    // Configs saved before 2.4.0 hold an include list, which freezes What's
    // Here to the layers that existed when the list was saved. Convert one to
    // the exclusion list as soon as the layer tree is known: same layers
    // ticked, but anything added later is searched. The builder shows a note
    // so the author knows to save the app.
    const [selectionConverted, setSelectionConverted] = React.useState<boolean>(false);
    React.useEffect(() => {
        if (!layerTreeReady || layerTree.length === 0) return;
        const sel: any = config.whatsHereLayerSelection;
        if (!sel || sel.mode !== 'selected') return;
        writeSelection(getEffectiveSelection());
        setSelectionConverted(true);
    }, [layerTreeReady, layerTree]); // eslint-disable-line react-hooks/exhaustive-deps

    // Trust-toggle support. A "trusted" group / map-service means every
    // current AND future nested layer is auto-included at runtime,
    // without needing to re-tick boxes when sublayers are added later.
    const isNodeTrusted = (node: LayerTreeNode): boolean => {
        const trusted = (config.whatsHereLayerSelection as any)?.trustedGroupKeys || [];
        return Array.isArray(trusted) && trusted.includes(node.key);
    };

    const setNodeTrusted = (node: LayerTreeNode, trusted: boolean): void => {
        const existing: string[] = (config.whatsHereLayerSelection as any)?.trustedGroupKeys || [];
        const set = new Set(existing);
        if (trusted) set.add(node.key);
        else set.delete(node.key);

        const newList = Array.from(set);
        const cur = (config.whatsHereLayerSelection as any) || {};
        const next: WhatsHereLayerSelection = {
            mode: cur.mode || 'all',
            selectedKeys: cur.selectedKeys || [],
            trustedGroupKeys: newList.length > 0 ? newList : undefined
        };
        props.onSettingChange({
            id: (props as any).id,
            config: Immutable({ ...config, whatsHereLayerSelection: next })
        });
    };

    // Recursively gather every queryable leaf key beneath a tree node.
    const collectLeafKeysUnder = (node: LayerTreeNode): string[] => {
        if (!node.isGroup) return node.queryable ? [node.key] : [];
        const out: string[] = [];
        for (const child of node.children) {
            for (const k of collectLeafKeysUnder(child)) out.push(k);
        }
        return out;
    };

    const isLayerSelected = (key: string): boolean => getEffectiveSelection().has(key);

    // Returns 'all' | 'some' | 'none' for a node, based on how many of its
    // queryable descendants are selected.
    const getNodeState = (node: LayerTreeNode): 'all' | 'some' | 'none' => {
        const eff = getEffectiveSelection();
        if (!node.isGroup) return eff.has(node.key) ? 'all' : 'none';
        const leaves = collectLeafKeysUnder(node);
        if (leaves.length === 0) return 'none';
        let on = 0;
        for (const l of leaves) if (eff.has(l)) on++;
        if (on === 0) return 'none';
        if (on === leaves.length) return 'all';
        return 'some';
    };

    // Toggle a single node (cascading to descendants for groups).
    const toggleNode = (node: LayerTreeNode, checked: boolean) => {
        const eff = getEffectiveSelection();
        const affected = node.isGroup ? collectLeafKeysUnder(node) : (node.queryable ? [node.key] : []);
        for (const k of affected) {
            if (checked) eff.add(k);
            else eff.delete(k);
        }
        writeSelection(eff);
    };

    const selectAllLayers = () => writeSelection(new Set(allLeafKeys));
    const deselectAllLayers = () => writeSelection(new Set());

    const updateFieldSelection = (layerIndex: number, fieldName: string, selected: boolean) => {
        const layer = config.featureLayers[layerIndex];
        const currentFields = layer.fields || [];

        let updatedFields;
        if (selected) {
            updatedFields = [...currentFields, fieldName];
        } else {
            updatedFields = currentFields.filter(f => f !== fieldName);
        }

        updateFeatureLayer(layerIndex, {
            ...layer,
            fields: updatedFields
        });
    };

    const toggleAllFields = (layerIndex: number, showAll: boolean) => {
        const layer = config.featureLayers[layerIndex];
        const availableFields = fieldStates[layerIndex]?.fields || [];

        const updatedFields = showAll ? availableFields.map(f => f.name) : [];

        updateFeatureLayer(layerIndex, {
            ...layer,
            fields: updatedFields
        });
    };

    const formatActionName = (key: string): string => {
        const actionNames = {
            zoomIn: __t("zoomIn"),
            zoomOut: __t("zoomOut"),
            centerHere: __t("centerHere"),
            copyCoordinates: __t("copyCoordinates"),
            plotCoordinates: __t("plotCoordinates"),
            plotMarker: __t("plotMarker"),
            addText: __t("addText"),
            streetView: __t("openInGoogleStreetView"),
            googleMaps: __t("openInGoogleMaps"),
            pictometry: __t("openInPictometry"),
            measureDistance: __t("measureDistance"),
            measureArea: __t("measureArea"),
            whatsHere: __t("whatSHere"),
            propertyReport: __t("propertyInformation"),
            mailingLabels: __t("mailingLabels")
        };
        return actionNames[key] || key.replace(/([A-Z])/g, ' $1');
    };

    // IMPROVED STYLES WITH BETTER ORGANIZATION AND CONSISTENCY
    const styles = React.useMemo(() => ({
        // === BASE LAYOUT STYLES ===
        mainContainer: {
            fontSize: '13px',
            lineHeight: '1.4',
            color: 'var(--dark-800)'
        } as React.CSSProperties,

        // === INPUT STYLES ===
        inputContainer: {
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            width: '100%'
        } as React.CSSProperties,

        inputLabel: {
            fontSize: '12px',
            fontWeight: 600,
            color: 'var(--dark-600)',
            lineHeight: '1.3',
            marginBottom: '0'
        } as React.CSSProperties,

        helpText: {
            fontSize: '11px',
            color: 'var(--light-600)',
            lineHeight: '1.3',
            fontStyle: 'italic'
        } as React.CSSProperties,

        disabledText: {
            fontSize: '11px',
            color: 'var(--light-500)',
            lineHeight: '1.3',
            fontStyle: 'italic'
        } as React.CSSProperties,

        // === GRID LAYOUTS ===
        settingsGrid: {
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: '16px',
            alignItems: 'start'
        } as React.CSSProperties,

        plotSettingsGrid: {
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: '16px',
            alignItems: 'end'
        } as React.CSSProperties,

        // === RADIO GROUP STYLES ===
        radioGroup: {
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            alignItems: 'flex-start'
        } as React.CSSProperties,

        radioLabel: {
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            margin: 0,
            padding: '4px 0',
            fontSize: '13px',
            color: 'var(--dark-700)',
            cursor: 'pointer',
            lineHeight: '1.3'
        } as React.CSSProperties,

        // === MEASUREMENT SPECIFIC STYLES ===
        measurementContainer: {
            display: 'flex',
            alignItems: 'flex-start',
            gap: '20px',
            width: '100%'
        } as React.CSSProperties,

        measurementLabel: {
            minWidth: '100px',
            fontWeight: 600,
            fontSize: '12px',
            paddingTop: '6px',
            flexShrink: 0,
            color: 'var(--dark-600)'
        } as React.CSSProperties,

        measurementRadioGroup: {
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            flex: 1,
            alignItems: 'flex-start'
        } as React.CSSProperties,

        // === COLOR PICKER STYLES ===
        colorPicker: {
            width: '40px',
            height: '32px',
            padding: '2px',
            border: '1px solid var(--light-400)',
            borderRadius: '3px',
            cursor: 'pointer'
        } as React.CSSProperties,

        colorInputContainer: {
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
        } as React.CSSProperties,

        // === ALERT/WARNING STYLES ===
        warningBox: {
            padding: '12px 16px',
            backgroundColor: 'var(--warning-100)',
            borderRadius: '4px',
            fontSize: '12px',
            color: 'var(--warning-700)',
            border: '1px solid var(--warning-300)',
            lineHeight: '1.4'
        } as React.CSSProperties,

        errorContainer: {
            padding: '10px 12px',
            backgroundColor: 'var(--danger-100)',
            borderRadius: '4px',
            fontSize: '11px',
            color: 'var(--danger-700)',
            border: '1px solid var(--danger-300)',
            lineHeight: '1.4'
        } as React.CSSProperties,

        // === FEATURE LAYER STYLES ===
        featureLayerContainer: {
            border: '1px solid var(--light-400)',
            borderRadius: '6px',
            padding: '0',
            marginBottom: '12px',
            backgroundColor: 'var(--white)',
            boxShadow: '0 1px 3px rgba(0, 0, 0, 0.1)'
        } as React.CSSProperties,

        featureLayerHeader: {
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '12px 16px',
            backgroundColor: 'var(--light-200)',
            borderBottom: '1px solid var(--light-400)',
            borderRadius: '5px 5px 0 0'
        } as React.CSSProperties,

        featureLayerTitle: {
            fontSize: '13px',
            fontWeight: 600,
            color: 'var(--dark-800)',
            lineHeight: '1.3'
        } as React.CSSProperties,

        featureLayerContent: {
            padding: '16px'
        } as React.CSSProperties,

        removeButton: {
            minWidth: '28px',
            height: '28px',
            padding: '4px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: '3px'
        } as React.CSSProperties,

        // === FIELD SELECTION STYLES ===
        fieldSelectionContainer: {
            marginTop: '12px',
            padding: '12px',
            backgroundColor: 'var(--light-100)',
            borderRadius: '4px',
            border: '1px solid var(--light-300)'
        } as React.CSSProperties,

        fieldSelectionHeader: {
            fontSize: '11px',
            fontWeight: 600,
            marginBottom: '8px',
            color: 'var(--dark-600)',
            lineHeight: '1.3'
        } as React.CSSProperties,

        fieldCheckboxList: {
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            maxHeight: '180px',
            overflowY: 'auto',
            marginBottom: '12px',
            padding: '4px 0'
        } as React.CSSProperties,

        fieldCheckboxItem: {
            display: 'flex',
            alignItems: 'flex-start',
            gap: '8px',
            padding: '4px 0',
            lineHeight: '1.3'
        } as React.CSSProperties,

        fieldTextContainer: {
            display: 'flex',
            flexDirection: 'column',
            gap: '2px',
            flex: 1,
            minWidth: 0
        } as React.CSSProperties,

        fieldName: {
            fontSize: '12px',
            fontWeight: 500,
            color: 'var(--dark-800)',
            lineHeight: '1.3',
            wordBreak: 'break-word'
        } as React.CSSProperties,

        fieldAlias: {
            fontSize: '11px',
            color: 'var(--light-600)',
            fontStyle: 'italic',
            lineHeight: '1.3',
            wordBreak: 'break-word'
        } as React.CSSProperties,

        showAllContainer: {
            borderTop: '1px solid var(--light-300)',
            paddingTop: '12px',
            marginTop: '8px',
            display: 'flex',
            gap: '8px'
        } as React.CSSProperties,

        // === MISC STYLES ===
        loadingContainer: {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            padding: '20px',
            fontSize: '11px',
            color: 'var(--light-600)',
            lineHeight: '1.3'
        } as React.CSSProperties,

        urlInputContainer: {
            display: 'flex',
            alignItems: 'flex-end',
            gap: '8px'
        } as React.CSSProperties,

        refreshButton: {
            marginLeft: '0'
        } as React.CSSProperties,

        addButton: {
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            padding: '12px 16px',
            border: '2px dashed var(--light-500)',
            borderRadius: '4px',
            backgroundColor: 'transparent',
            color: 'var(--light-600)',
            cursor: 'pointer',
            transition: 'all 0.2s ease',
            fontSize: '13px',
            fontWeight: 500,
            minHeight: '40px'
        } as React.CSSProperties,

        emptyState: {
            textAlign: 'center',
            padding: '32px 20px',
            color: 'var(--light-600)',
            fontSize: '12px',
            lineHeight: '1.4'
        } as React.CSSProperties,

        fieldRow: {
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            marginBottom: '16px'
        } as React.CSSProperties,

        sectionDescription: {
            fontSize: '12px',
            color: 'var(--light-600)',
            lineHeight: '1.4',
            marginBottom: '16px',
            padding: '0'
        } as React.CSSProperties
    }), []);

    const actionEntries = React.useMemo(() => Object.entries(enabledActions), [enabledActions]);
    const unitOptions = React.useMemo(() => ['feet', 'yards', 'miles', 'meters', 'kilometers'], []);

    return (
        <div className="widget-setting-right-click-map" style={styles.mainContainer}>
            {/* Invisible: spins up the map view so we can walk its layer tree
                for the developer-facing layer-selection UI below. */}
            {(config.useMapWidgetIds && config.useMapWidgetIds.length > 0) && (
                <JimuMapViewComponent
                    useMapWidgetId={config.useMapWidgetIds[0]}
                    onActiveViewChange={onMapViewActivated}
                />
            )}
            <SettingSection title={t('mapConfiguration')}>
                <SettingRow>
                    <div style={styles.sectionDescription}>
                        {t('selectAMapWidgetToEnable')}
                    </div>
                </SettingRow>
                <SettingRow>
                    <MapWidgetSelector
                        onSelect={onMapWidgetSelected}
                        useMapWidgetIds={Immutable(config.useMapWidgetIds || [])}
                    />
                </SettingRow>
            </SettingSection>

            <SettingSection title={t('importExportConfiguration')}>
                <SettingRow>
                    <div style={{ ...styles.sectionDescription, lineHeight: 1.45 }}>
                        {t('saveTheCurrentWidgetConfigurationTo')}
                    </div>
                </SettingRow>

                {/* ── Export ─────────────────────────────────────────────── */}
                <SettingRow>
                    <div style={{ width: '100%' }}>
                        <div style={{
                            fontSize: '11px',
                            fontWeight: 600,
                            textTransform: 'uppercase',
                            letterSpacing: '0.5px',
                            opacity: 0.7,
                            marginBottom: '8px'
                        }}>
                            {t('export')}
                        </div>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            <Button size="sm" type="primary" onClick={handleGenerateExport}>
                                {t('generateXml')}
                            </Button>
                            <Button size="sm" type="default" onClick={handleDownloadExport}>
                                {t('download')}
                            </Button>
                            {exportXml && (
                                <Button size="sm" type="tertiary" onClick={handleCopyExport}>
                                    {t('copy')}
                                </Button>
                            )}
                        </div>
                    </div>
                </SettingRow>

                {exportXml && (
                    <SettingRow>
                        <TextArea
                            value={exportXml}
                            readOnly
                            spellCheck={false}
                            style={{
                                width: '100%',
                                minHeight: '160px',
                                fontFamily: 'Consolas, "Courier New", monospace',
                                fontSize: '11px',
                                resize: 'vertical',
                                boxSizing: 'border-box'
                            }}
                        />
                    </SettingRow>
                )}

                {/* ── Import ─────────────────────────────────────────────── */}
                <SettingRow>
                    <div style={{ width: '100%' }}>
                        <div style={{
                            fontSize: '11px',
                            fontWeight: 600,
                            textTransform: 'uppercase',
                            letterSpacing: '0.5px',
                            opacity: 0.7,
                            marginBottom: '8px'
                        }}>
                            {t('import')}
                        </div>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                            <Button
                                size="sm"
                                type="default"
                                onClick={() => importFileInputRef.current?.click()}
                            >
                                {t('loadFile')}
                            </Button>
                            <Button
                                size="sm"
                                type="primary"
                                onClick={handleImport}
                                disabled={!importXml.trim()}
                            >
                                {t('apply')}
                            </Button>
                            {importXml && (
                                <Button
                                    size="sm"
                                    type="tertiary"
                                    onClick={() => {
                                        setImportXml('');
                                        setImportError(null);
                                        setImportSuccess(false);
                                    }}
                                >
                                    {t('clear')}
                                </Button>
                            )}
                            <input
                                ref={importFileInputRef}
                                type="file"
                                accept=".xml,application/xml,text/xml"
                                onChange={handleFileImport}
                                style={{ display: 'none' }}
                                aria-hidden="true"
                            />
                        </div>
                    </div>
                </SettingRow>

                <SettingRow>
                    <TextArea
                        value={importXml}
                        onChange={(e) => {
                            setImportXml(e.target.value);
                            setImportError(null);
                            setImportSuccess(false);
                        }}
                        placeholder={t('pasteExportedXmlHereOrUse')}
                        spellCheck={false}
                        style={{
                            width: '100%',
                            minHeight: '140px',
                            fontFamily: 'Consolas, "Courier New", monospace',
                            fontSize: '11px',
                            resize: 'vertical',
                            boxSizing: 'border-box'
                        }}
                    />
                </SettingRow>

                {importError && (
                    <SettingRow>
                        <Alert
                            type="error"
                            text={importError}
                            closable
                            onClose={() => setImportError(null)}
                            style={{ width: '100%' }}
                        />
                    </SettingRow>
                )}
                {importSuccess && (
                    <SettingRow>
                        <Alert
                            type="success"
                            text={t('configurationImportedMapWidgetBindingPreserved')}
                            closable
                            onClose={() => setImportSuccess(false)}
                            style={{ width: '100%' }}
                        />
                    </SettingRow>
                )}
            </SettingSection>

            <SettingSection title={t('enableRightClickActions')}>
                {actionEntries.map(([key, value]) => (
                    <SettingRow key={key} label={formatActionName(key)}>
                        <Switch checked={value} onChange={(e) => updateEnabledAction(key, e.target.checked)} />
                    </SettingRow>
                ))}
            </SettingSection>

            {/* Property Report Settings - Only show if propertyReport is enabled */}
            {enabledActions.propertyReport && (
                <SettingSection title={t('propertyReportSettings')}>
                    <SettingRow>
                        <div style={styles.sectionDescription}>
                            {t('opensThePropertyInformationWidgetIn')}
                        </div>
                    </SettingRow>
                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('targetWidget')}</label>
                            <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                                <Button size="sm" type="primary" onClick={scanForPropertyReportWidgets} disabled={scanning} style={{ whiteSpace: 'nowrap' }}>
                                    {scanning ? 'Scanning...' : t('scanApp')}
                                </Button>
                                <span style={{ ...styles.helpText, margin: 0 }}>
                                    {t('readsAppConfigToFindWidgets')}
                                </span>
                            </div>
                            {detectedWidgets.length > 0 ? (
                                <Select
                                    value={config.propertyReportSettings?.targetWidgetId || ''}
                                    onChange={(e) => updatePropertyReportSetting('targetWidgetId', e.target.value)}
                                    size="sm"
                                    placeholder={t('selectAWidget')}
                                >
                                    <Option value="">{t('selectAWidget2')}</Option>
                                    {detectedWidgets.map((w) => (
                                        <Option key={w.id} value={w.id}>
                                            {w.label}
                                        </Option>
                                    ))}
                                </Select>
                            ) : (
                                <TextInput
                                    value={config.propertyReportSettings?.targetWidgetId || ''}
                                    onChange={(e) => updatePropertyReportSetting('targetWidgetId', e.target.value)}
                                    placeholder={t('eGWidget3')}
                                    size="sm"
                                />
                            )}
                            {config.propertyReportSettings?.targetWidgetId && (
                                <span style={styles.helpText}>
                                    {t('widgetIdTargetWidgetId', { targetWidgetId: config.propertyReportSettings.targetWidgetId })}
                                </span>
                            )}
                            <label style={{ ...styles.inputLabel, marginTop: '8px' }}>{t('parentContainer')}</label>
                            {detectedWidgets.length > 0 ? (
                                <Select
                                    value={config.propertyReportSettings?.parentControllerId || ''}
                                    onChange={(e) => {
                                        const id = e.target.value;
                                        // Set both fields atomically so the type
                                        // auto-detection doesn't race with the id
                                        // assignment and wipe one of them out.
                                        const picked = detectedWidgets.find(w => w.id === id);
                                        const cls = classifyContainerUri(picked?.uri);
                                        const newType = cls === 'accordion' ? 'accordion' : (cls === 'controller' ? 'controller' : (id ? 'controller' : 'none'));
                                        updatePropertyReportSettings({
                                            parentControllerId: id,
                                            parentContainerType: newType
                                        });
                                    }}
                                    size="sm"
                                    placeholder={t('selectTheParentContainer')}
                                >
                                    <Option value="">{t('noneTargetWidgetOpensDirectly')}</Option>
                                    {containerWidgets.map((w) => {
                                        const cls = classifyContainerUri(w.uri);
                                        const badge = cls === 'accordion' ? t('accordion') : (cls === 'controller' ? t('controller') : '');
                                        return (
                                            <Option key={w.id} value={w.id}>
                                                {w.label}{badge}
                                            </Option>
                                        );
                                    })}
                                </Select>
                            ) : (
                                <TextInput
                                    value={config.propertyReportSettings?.parentControllerId || ''}
                                    onChange={(e) => updatePropertyReportSetting('parentControllerId', e.target.value)}
                                    placeholder={t('eGWidget75')}
                                    size="sm"
                                />
                            )}
                            <span style={styles.helpText}>
                                {t('theContainerWidgetThatHoldsThe')}
                            </span>
                            <label style={{ ...styles.inputLabel, marginTop: '8px' }}>{t('containerType')}</label>
                            <Select
                                value={config.propertyReportSettings?.parentContainerType || (config.propertyReportSettings?.parentControllerId ? 'controller' : 'none')}
                                onChange={(e) => updatePropertyReportSetting('parentContainerType', e.target.value)}
                                size="sm"
                            >
                                <Option value="controller">{t('widgetControllerOpenCloseAsA')}</Option>
                                <Option value="accordion">{t('accordionExpandTheMatchingSection')}</Option>
                                <Option value="controller+accordion">{t('widgetControllerAccordionNested')}</Option>
                                <Option value="none">{t('noContainerJustOpenTheTarget')}</Option>
                            </Select>
                            <span style={styles.helpText}>
                                {t('autoDetectedFromTheParentAbove')}
                            </span>

                            {/* Inner Accordion picker — only when nested. The
                                outer container above is the Widget Controller;
                                this one is the Accordion the controller opens
                                into. */}
                            {config.propertyReportSettings?.parentContainerType === 'controller+accordion' && (
                                <>
                                    <label style={{ ...styles.inputLabel, marginTop: '8px' }}>{t('accordionWidgetInsideTheController')}</label>
                                    {detectedWidgets.length > 0 ? (
                                        <Select
                                            value={config.propertyReportSettings?.accordionWidgetId || ''}
                                            onChange={(e) => updatePropertyReportSetting('accordionWidgetId', e.target.value)}
                                            size="sm"
                                            placeholder={t('selectTheAccordionWidget')}
                                        >
                                            <Option value="">{t('selectAccordion')}</Option>
                                            {containerWidgets
                                                .filter(w => classifyContainerUri(w.uri) === 'accordion' || (w.label || '').toLowerCase().includes('accordion'))
                                                .map((w) => (
                                                    <Option key={w.id} value={w.id}>{w.label}</Option>
                                                ))}
                                        </Select>
                                    ) : (
                                        <TextInput
                                            value={config.propertyReportSettings?.accordionWidgetId || ''}
                                            onChange={(e) => updatePropertyReportSetting('accordionWidgetId', e.target.value)}
                                            placeholder={t('eGWidget82')}
                                            size="sm"
                                        />
                                    )}
                                    <span style={styles.helpText}>
                                        {t('theAccordionWidgetThatHoldsThe')}
                                    </span>
                                </>
                            )}
                            <label style={{ ...styles.inputLabel, marginTop: '8px' }}>{t('menuLabel')}</label>
                            <TextInput
                                value={config.propertyReportSettings?.menuLabel || ''}
                                onChange={(e) => updatePropertyReportSetting('menuLabel', e.target.value)}
                                placeholder={t('propertyInformation')}
                                size="sm"
                            />
                            <span style={styles.helpText}>
                                {t('theTextShownInTheRight')}
                            </span>
                        </div>
                    </SettingRow>
                </SettingSection>
            )}

            {/* Mailing Labels Settings - Only show if mailingLabels is enabled.
                Mirrors the Property Report section: the user picks a target
                widget (and optional controller) from the same app scan, and
                an optional menu label override. The runtime opens this widget
                and, before launching, prompts the user whether to apply a
                buffer; the choice rides along in the actionPoint payload. */}
            {enabledActions.mailingLabels && (
                <SettingSection title={t('mailingLabelsSettings')}>
                    <SettingRow>
                        <div style={styles.sectionDescription}>
                            {t('opensTheMailingLabelsWidgetIn')}
                        </div>
                    </SettingRow>
                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('targetWidget')}</label>
                            <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                                <Button size="sm" type="primary" onClick={scanForPropertyReportWidgets} disabled={scanning} style={{ whiteSpace: 'nowrap' }}>
                                    {scanning ? 'Scanning...' : t('scanApp')}
                                </Button>
                                <span style={{ ...styles.helpText, margin: 0 }}>
                                    {t('readsAppConfigToFindWidgets')}
                                </span>
                            </div>
                            {detectedWidgets.length > 0 ? (
                                <Select
                                    value={config.mailingLabelsSettings?.targetWidgetId || ''}
                                    onChange={(e) => updateMailingLabelsSetting('targetWidgetId', e.target.value)}
                                    size="sm"
                                    placeholder={t('selectAWidget')}
                                >
                                    <Option value="">{t('selectAWidget2')}</Option>
                                    {detectedWidgets.map((w) => (
                                        <Option key={w.id} value={w.id}>
                                            {w.label}
                                        </Option>
                                    ))}
                                </Select>
                            ) : (
                                <TextInput
                                    value={config.mailingLabelsSettings?.targetWidgetId || ''}
                                    onChange={(e) => updateMailingLabelsSetting('targetWidgetId', e.target.value)}
                                    placeholder={t('eGWidget4')}
                                    size="sm"
                                />
                            )}
                            {config.mailingLabelsSettings?.targetWidgetId && (
                                <span style={styles.helpText}>
                                    {t('widgetIdTargetWidgetId', { targetWidgetId: config.mailingLabelsSettings.targetWidgetId })}
                                </span>
                            )}
                            <label style={{ ...styles.inputLabel, marginTop: '8px' }}>{t('parentContainer')}</label>
                            {detectedWidgets.length > 0 ? (
                                <Select
                                    value={config.mailingLabelsSettings?.parentControllerId || ''}
                                    onChange={(e) => {
                                        const id = e.target.value;
                                        const picked = detectedWidgets.find(w => w.id === id);
                                        const cls = classifyContainerUri(picked?.uri);
                                        const newType = cls === 'accordion' ? 'accordion' : (cls === 'controller' ? 'controller' : (id ? 'controller' : 'none'));
                                        // Write both fields atomically so id and
                                        // type don't race and overwrite each other.
                                        updateMailingLabelsSettings({
                                            parentControllerId: id,
                                            parentContainerType: newType
                                        });
                                    }}
                                    size="sm"
                                    placeholder={t('selectTheParentContainer')}
                                >
                                    <Option value="">{t('noneTargetWidgetOpensDirectly')}</Option>
                                    {containerWidgets.map((w) => {
                                        const cls = classifyContainerUri(w.uri);
                                        const badge = cls === 'accordion' ? t('accordion') : (cls === 'controller' ? t('controller') : '');
                                        return (
                                            <Option key={w.id} value={w.id}>
                                                {w.label}{badge}
                                            </Option>
                                        );
                                    })}
                                </Select>
                            ) : (
                                <TextInput
                                    value={config.mailingLabelsSettings?.parentControllerId || ''}
                                    onChange={(e) => updateMailingLabelsSetting('parentControllerId', e.target.value)}
                                    placeholder={t('eGWidget75')}
                                    size="sm"
                                />
                            )}
                            <span style={styles.helpText}>
                                {t('theContainerWidgetThatHoldsThe2')}
                            </span>
                            <label style={{ ...styles.inputLabel, marginTop: '8px' }}>{t('containerType')}</label>
                            <Select
                                value={config.mailingLabelsSettings?.parentContainerType || (config.mailingLabelsSettings?.parentControllerId ? 'controller' : 'none')}
                                onChange={(e) => updateMailingLabelsSetting('parentContainerType', e.target.value)}
                                size="sm"
                            >
                                <Option value="controller">{t('widgetControllerOpenCloseAsA')}</Option>
                                <Option value="accordion">{t('accordionExpandTheMatchingSection')}</Option>
                                <Option value="controller+accordion">{t('widgetControllerAccordionNested')}</Option>
                                <Option value="none">{t('noContainerJustOpenTheTarget')}</Option>
                            </Select>
                            <span style={styles.helpText}>
                                {t('autoDetectedFromTheParentAbove')}
                            </span>

                            {config.mailingLabelsSettings?.parentContainerType === 'controller+accordion' && (
                                <>
                                    <label style={{ ...styles.inputLabel, marginTop: '8px' }}>{t('accordionWidgetInsideTheController')}</label>
                                    {detectedWidgets.length > 0 ? (
                                        <Select
                                            value={config.mailingLabelsSettings?.accordionWidgetId || ''}
                                            onChange={(e) => updateMailingLabelsSetting('accordionWidgetId', e.target.value)}
                                            size="sm"
                                            placeholder={t('selectTheAccordionWidget')}
                                        >
                                            <Option value="">{t('selectAccordion')}</Option>
                                            {containerWidgets
                                                .filter(w => classifyContainerUri(w.uri) === 'accordion' || (w.label || '').toLowerCase().includes('accordion'))
                                                .map((w) => (
                                                    <Option key={w.id} value={w.id}>{w.label}</Option>
                                                ))}
                                        </Select>
                                    ) : (
                                        <TextInput
                                            value={config.mailingLabelsSettings?.accordionWidgetId || ''}
                                            onChange={(e) => updateMailingLabelsSetting('accordionWidgetId', e.target.value)}
                                            placeholder={t('eGWidget82')}
                                            size="sm"
                                        />
                                    )}
                                    <span style={styles.helpText}>
                                        {t('theAccordionWidgetThatHoldsThe2')}
                                    </span>
                                </>
                            )}
                            <label style={{ ...styles.inputLabel, marginTop: '8px' }}>{t('menuLabel')}</label>
                            <TextInput
                                value={config.mailingLabelsSettings?.menuLabel || ''}
                                onChange={(e) => updateMailingLabelsSetting('menuLabel', e.target.value)}
                                placeholder={t('mailingLabels')}
                                size="sm"
                            />
                            <span style={styles.helpText}>
                                {t('theTextShownInTheRight2')}
                            </span>
                        </div>
                    </SettingRow>
                </SettingSection>
            )}

            {/* Custom actions: app-author rows. Always-on rows or rows that
                only show when a feature from a matching layer is under the
                right click. Each row opens a link, copies text, opens a
                widget, or selects the feature in its data source. */}
            <SettingSection title={t('customActions')}>
                <SettingRow>
                    <div style={styles.sectionDescription}>{t('customActionsIntro')}</div>
                </SettingRow>

                {customActionsList().map((a: CustomActionConfig, idx: number, all: CustomActionConfig[]) => {
                    const isFeature = a.scope === 'feature';
                    const queryableTitles = (() => {
                        const out: string[] = [];
                        const walk = (n: LayerTreeNode) => { if (n.queryable && !n.isGroup) out.push(n.title); (n.children || []).forEach(walk); };
                        layerTree.forEach(walk);
                        return Array.from(new Set(out)).sort((x, y) => x.localeCompare(y));
                    })();
                    return (
                        <div
                            key={a.id || idx}
                            style={{
                                border: '1px solid var(--light-400)',
                                borderRadius: '4px',
                                padding: '10px',
                                marginBottom: '12px',
                                background: 'var(--light-200)',
                                boxSizing: 'border-box',
                                width: '100%',
                                minWidth: 0,
                                overflow: 'hidden'
                            }}
                        >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '10px', minWidth: 0 }}>
                                <Switch checked={a.enabled !== false} onChange={(e) => updateCustomAction(idx, { enabled: e.target.checked })} />
                                <span style={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: '13px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={a.label}>
                                    {t('actionIdx', { idx: idx + 1 })}{a.label ? ` : ${a.label}` : ''}
                                </span>
                                <Button size="sm" type="tertiary" disabled={idx === 0} onClick={() => moveCustomAction(idx, -1)} aria-label={t('moveUp')} title={t('moveUp')}>&#9650;</Button>
                                <Button size="sm" type="tertiary" disabled={idx === all.length - 1} onClick={() => moveCustomAction(idx, 1)} aria-label={t('moveDown')} title={t('moveDown')}>&#9660;</Button>
                                <Tooltip title={t('removeThisAction')} placement="top">
                                    <Button size="sm" type="tertiary" onClick={() => removeCustomAction(idx)} aria-label={t('removeThisAction')}>
                                        <TrashOutlined />
                                    </Button>
                                </Tooltip>
                            </div>

                            <div style={{ ...styles.inputContainer, marginBottom: '10px' }}>
                                <label style={styles.inputLabel}>{t('menuLabel')}</label>
                                <TextInput size="sm" value={a.label || ''} placeholder={t('customActionLabelPlaceholder')} onChange={(e) => updateCustomAction(idx, { label: e.target.value })} style={{ width: '100%' }} />
                                {isFeature && (<span style={styles.helpText}>{t('labelTokensHelp')} <code>{'{layer} {objectid} {FIELDNAME}'}</code></span>)}
                            </div>

                            <div style={{ ...styles.inputContainer, marginBottom: '10px' }}>
                                <label style={styles.inputLabel}>{t('icon')}</label>
                                <TextInput size="sm" value={a.icon || ''} placeholder="launch" onChange={(e) => updateCustomAction(idx, { icon: e.target.value })} style={{ width: '100%' }} />
                                <span style={styles.helpText}>{t('calciteIconNameHelp')}</span>
                            </div>

                            <div style={{ ...styles.inputContainer, marginBottom: '10px' }}>
                                <label style={styles.inputLabel}>{t('menuGroup')}</label>
                                <Select size="sm" value={a.group || 'custom'} onChange={(e) => updateCustomAction(idx, { group: e.target.value })}>
                                    <Option value="custom">{t('groupCustom')}</Option>
                                    <Option value="nav">{t('groupNav')}</Option>
                                    <Option value="coords">{t('groupCoords')}</Option>
                                    <Option value="graphics">{t('groupGraphics')}</Option>
                                    <Option value="external">{t('groupExternal')}</Option>
                                    <Option value="tools">{t('groupTools')}</Option>
                                    <Option value="info">{t('groupInfo')}</Option>
                                </Select>
                                <span style={styles.helpText}>{t('menuGroupHelp')}</span>
                            </div>

                            <div style={{ ...styles.inputContainer, marginBottom: '10px' }}>
                                <label style={styles.inputLabel}>{t('showThisRow')}</label>
                                <Select size="sm" value={a.scope || 'always'} onChange={(e) => updateCustomAction(idx, { scope: e.target.value })}>
                                    <Option value="always">{t('scopeAlways')}</Option>
                                    <Option value="feature">{t('scopeFeature')}</Option>
                                </Select>
                            </div>

                            {isFeature && (
                                <div style={{ border: '1px dashed var(--light-500)', borderRadius: '4px', padding: '8px', marginBottom: '10px' }}>
                                    {queryableTitles.length > 0 && (
                                        <div style={{ ...styles.inputContainer, marginBottom: '8px' }}>
                                            <label style={styles.inputLabel}>{t('pickALayerFromTheMap')}</label>
                                            <Select size="sm" value="" placeholder={t('pickALayerFromTheMap')} onChange={(e) => { if (e.target.value) updateCustomAction(idx, { matchTitle: e.target.value }); }}>
                                                <Option value="">{t('pickALayerFromTheMap')}</Option>
                                                {queryableTitles.map(title => <Option key={title} value={title}>{title}</Option>)}
                                            </Select>
                                        </div>
                                    )}
                                    <div style={{ ...styles.inputContainer, marginBottom: '8px' }}>
                                        <label style={styles.inputLabel}>{t('matchLayerTitleContains')}</label>
                                        <TextInput size="sm" value={a.matchTitle || ''} placeholder={t('eGParcels')} onChange={(e) => updateCustomAction(idx, { matchTitle: e.target.value })} style={{ width: '100%' }} />
                                        <span style={styles.helpText}>{t('matchTitleCoversChildren')}</span>
                                    </div>
                                    <div style={{ ...styles.inputContainer, marginBottom: '8px' }}>
                                        <label style={styles.inputLabel}>{t('matchUrlContains')}</label>
                                        <TextInput size="sm" value={a.matchUrl || ''} placeholder={t('eGParcelsFeatureServer0')} onChange={(e) => updateCustomAction(idx, { matchUrl: e.target.value })} style={{ width: '100%' }} />
                                    </div>
                                    <div style={{ ...styles.inputContainer, marginBottom: '4px' }}>
                                        <label style={styles.inputLabel}>{t('hintField')}</label>
                                        <TextInput size="sm" value={a.hintField || ''} placeholder="e.g. ADDRESS" onChange={(e) => updateCustomAction(idx, { hintField: e.target.value })} style={{ width: '100%' }} />
                                        <span style={styles.helpText}>{t('hintFieldHelp')}</span>
                                    </div>
                                    {!(a.matchTitle || '').trim() && !(a.matchUrl || '').trim() && (
                                        <Alert form="basic" type="info" text={t('featureScopeAnyLayer')} />
                                    )}
                                </div>
                            )}

                            <div style={{ ...styles.inputContainer, marginBottom: '10px' }}>
                                <label style={styles.inputLabel}>{t('whatItDoes')}</label>
                                <Select size="sm" value={a.type || 'url'} onChange={(e) => updateCustomAction(idx, { type: e.target.value })}>
                                    <Option value="url">{t('typeUrl')}</Option>
                                    <Option value="copy">{t('typeCopy')}</Option>
                                    <Option value="widget">{t('typeWidget')}</Option>
                                    <Option value="select" disabled={!isFeature}>{t('typeSelect')}</Option>
                                </Select>
                                {a.type === 'select' && !isFeature && (
                                    <Alert form="basic" type="warning" text={t('selectNeedsFeatureScope')} />
                                )}
                            </div>

                            {(a.type === 'url' || a.type === 'copy') && (
                                <div style={{ ...styles.inputContainer, marginBottom: '10px' }}>
                                    <label style={styles.inputLabel}>{a.type === 'url' ? t('linkTemplate') : t('textTemplate')}</label>
                                    <TextArea
                                        value={a.template || ''}
                                        placeholder={a.type === 'url' ? 'https://example.org/lookup?pin={PARCELNUM}&lat={lat}&lon={lon}' : '{layer} {objectid}: {lat}, {lon}'}
                                        onChange={(e) => updateCustomAction(idx, { template: e.target.value })}
                                        style={{ width: '100%', minHeight: '64px', fontFamily: 'monospace', fontSize: '12px' }}
                                    />
                                    <span style={styles.helpText}>
                                        {t('templateTokensHelp')} <code>{'{lat} {lon} {x} {y} {wkid} {address} {scale} {zoom}'}</code>
                                        {isFeature && (<> {t('templateTokensFeatureHelp')} <code>{'{layer} {layerUrl} {objectid} {FIELDNAME}'}</code></>)}
                                    </span>
                                    {a.type === 'url' && (
                                        <Select size="sm" value={a.openIn || 'newTab'} onChange={(e) => updateCustomAction(idx, { openIn: e.target.value })}>
                                            <Option value="newTab">{t('openInNewTab')}</Option>
                                            <Option value="sameTab">{t('openInSameTab')}</Option>
                                        </Select>
                                    )}
                                </div>
                            )}

                            {a.type === 'widget' && (
                                <div style={{ ...styles.inputContainer, marginBottom: '6px' }}>
                                    <label style={styles.inputLabel}>{t('targetWidget')}</label>
                                    <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                                        <Button size="sm" type="primary" onClick={scanForPropertyReportWidgets} disabled={scanning} style={{ whiteSpace: 'nowrap' }}>
                                            {scanning ? 'Scanning...' : t('scanApp')}
                                        </Button>
                                        <span style={{ ...styles.helpText, margin: 0 }}>{t('readsAppConfigToFindWidgets')}</span>
                                    </div>
                                    {detectedWidgets.length > 0 ? (
                                        <Select size="sm" value={a.targetWidgetId || ''} onChange={(e) => updateCustomAction(idx, { targetWidgetId: e.target.value })} placeholder={t('selectAWidget')}>
                                            <Option value="">{t('selectAWidget2')}</Option>
                                            {detectedWidgets.map((w) => <Option key={w.id} value={w.id}>{w.label}</Option>)}
                                        </Select>
                                    ) : (
                                        <TextInput size="sm" value={a.targetWidgetId || ''} placeholder={t('eGWidget3')} onChange={(e) => updateCustomAction(idx, { targetWidgetId: e.target.value })} />
                                    )}
                                    <label style={{ ...styles.inputLabel, marginTop: '8px' }}>{t('parentContainer')}</label>
                                    {detectedWidgets.length > 0 ? (
                                        <Select
                                            size="sm"
                                            value={a.parentControllerId || ''}
                                            onChange={(e) => {
                                                const id = e.target.value;
                                                const picked = detectedWidgets.find(w => w.id === id);
                                                const cls = classifyContainerUri(picked?.uri);
                                                const newType = cls === 'accordion' ? 'accordion' : (cls === 'controller' ? 'controller' : (id ? 'controller' : 'none'));
                                                updateCustomAction(idx, { parentControllerId: id, parentContainerType: newType });
                                            }}
                                            placeholder={t('selectTheParentContainer')}
                                        >
                                            <Option value="">{t('noneTargetWidgetOpensDirectly')}</Option>
                                            {containerWidgets.map((w) => {
                                                const cls = classifyContainerUri(w.uri);
                                                const badge = cls === 'accordion' ? t('accordion') : (cls === 'controller' ? t('controller') : '');
                                                return <Option key={w.id} value={w.id}>{w.label}{badge}</Option>;
                                            })}
                                        </Select>
                                    ) : (
                                        <TextInput size="sm" value={a.parentControllerId || ''} placeholder={t('eGWidget75')} onChange={(e) => updateCustomAction(idx, { parentControllerId: e.target.value })} />
                                    )}
                                    <label style={{ ...styles.inputLabel, marginTop: '8px' }}>{t('containerType')}</label>
                                    <Select size="sm" value={a.parentContainerType || 'none'} onChange={(e) => updateCustomAction(idx, { parentContainerType: e.target.value })}>
                                        <Option value="controller">{t('widgetControllerOpenCloseAsA')}</Option>
                                        <Option value="accordion">{t('accordionExpandTheMatchingSection')}</Option>
                                        <Option value="controller+accordion">{t('widgetControllerAccordionNested')}</Option>
                                        <Option value="none">{t('noContainerJustOpenTheTarget')}</Option>
                                    </Select>
                                    {a.parentContainerType === 'controller+accordion' && (
                                        <>
                                            <label style={{ ...styles.inputLabel, marginTop: '8px' }}>{t('accordionWidgetInsideTheController')}</label>
                                            {detectedWidgets.length > 0 ? (
                                                <Select size="sm" value={a.accordionWidgetId || ''} onChange={(e) => updateCustomAction(idx, { accordionWidgetId: e.target.value })} placeholder={t('selectTheAccordionWidget')}>
                                                    <Option value="">{t('selectAccordion')}</Option>
                                                    {containerWidgets
                                                        .filter(w => classifyContainerUri(w.uri) === 'accordion' || (w.label || '').toLowerCase().includes('accordion'))
                                                        .map((w) => <Option key={w.id} value={w.id}>{w.label}</Option>)}
                                                </Select>
                                            ) : (
                                                <TextInput size="sm" value={a.accordionWidgetId || ''} placeholder={t('eGWidget82')} onChange={(e) => updateCustomAction(idx, { accordionWidgetId: e.target.value })} />
                                            )}
                                        </>
                                    )}
                                    <label style={{ ...styles.inputLabel, marginTop: '8px' }}>{t('storeKey')}</label>
                                    <TextInput size="sm" value={a.storeKey || ''} placeholder="actionPoint" onChange={(e) => updateCustomAction(idx, { storeKey: e.target.value })} />
                                    <span style={styles.helpText}>{t('storeKeyHelp')}</span>
                                </div>
                            )}

                            {a.type === 'select' && isFeature && (
                                <div style={styles.helpText}>{t('selectTypeHelp')}</div>
                            )}
                        </div>
                    );
                })}

                <SettingRow>
                    <Button onClick={addCustomAction} type="primary" size="sm">
                        <PlusOutlined /> {t('addCustomAction')}
                    </Button>
                </SettingRow>
                {customActionsList().length === 0 && (
                    <SettingRow>
                        <div style={styles.helpText}>{t('noCustomActionsYet')}</div>
                    </SettingRow>
                )}
            </SettingSection>

            {/* Plot Coordinates Settings - Only show if plotCoordinates is enabled */}
            {enabledActions.plotCoordinates && (
                <SettingSection title={t('plotCoordinatesSettings')}>
                    <SettingRow>
                        <div style={styles.sectionDescription}>
                            {t('configureHowCoordinateMarkersAppearOn')}
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('coordinateSystemForDisplay')}</label>
                            <div role="radiogroup" style={styles.radioGroup}>
                                <label style={styles.radioLabel}>
                                    <Radio
                                        name="plot-coord-system"
                                        value="map"
                                        checked={plotSettings.coordinateSystem === 'map' || !plotSettings.coordinateSystem}
                                        onChange={() => updatePlotSetting('coordinateSystem', 'map')}
                                    />
                                    {t('useMapSNativeCoordinateSystem')}
                                </label>
                                <label style={styles.radioLabel}>
                                    <Radio
                                        name="plot-coord-system"
                                        value="webMercator"
                                        checked={plotSettings.coordinateSystem === 'webMercator'}
                                        onChange={() => updatePlotSetting('coordinateSystem', 'webMercator')}
                                    />
                                    {t('latLonWgs84')}
                                </label>
                                <label style={styles.radioLabel}>
                                    <Radio
                                        name="plot-coord-system"
                                        value="custom"
                                        checked={plotSettings.coordinateSystem === 'custom'}
                                        onChange={() => updatePlotSetting('coordinateSystem', 'custom')}
                                    />
                                    {t('customCoordinateSystem')}
                                </label>
                            </div>
                        </div>
                    </SettingRow>

                    {plotSettings.coordinateSystem === 'custom' && (
                        <SettingRow>
                            <div style={styles.inputContainer}>
                                <label style={styles.inputLabel}>{t('customWkid')}</label>
                                <NumericInput
                                    value={plotSettings.customWkid || ''}
                                    onChange={(value) => updatePlotSetting('customWkid', value)}
                                    placeholder="e.g. 3857, 4326, 2154"
                                    size="sm"
                                />
                                <div style={styles.helpText}>
                                    {t('enterTheWkidWellKnownId')}
                                </div>
                            </div>
                        </SettingRow>
                    )}

                    {plotSettings.coordinateSystem === 'webMercator' && (
                        <SettingRow>
                            <div style={styles.settingsGrid}>
                                <div style={styles.inputContainer}>
                                    <label style={styles.inputLabel}>{t('latLonFormat')}</label>
                                    <div role="radiogroup" style={styles.radioGroup}>
                                        <label style={styles.radioLabel}>
                                            <Radio
                                                name="coord-format"
                                                value="decimal"
                                                checked={plotSettings.coordinateFormat === 'decimal' || !plotSettings.coordinateFormat}
                                                onChange={() => updatePlotSetting('coordinateFormat', 'decimal')}
                                            />
                                            {t('decimalDegrees')}
                                        </label>
                                        <label style={styles.radioLabel}>
                                            <Radio
                                                name="coord-format"
                                                value="dms"
                                                checked={plotSettings.coordinateFormat === 'dms'}
                                                onChange={() => updatePlotSetting('coordinateFormat', 'dms')}
                                            />
                                            {t('degreesMinutesSeconds')}
                                        </label>
                                    </div>
                                </div>
                                <div style={styles.inputContainer}>
                                    <label style={styles.inputLabel}>{t('decimalPlaces')}</label>
                                    <NumericInput
                                        value={plotSettings.decimalPlaces || 6}
                                        onChange={(value) => updatePlotSetting('decimalPlaces', value)}
                                        min={0}
                                        max={10}
                                        size="sm"
                                        disabled={plotSettings.coordinateFormat === 'dms'}
                                    />
                                </div>
                            </div>
                        </SettingRow>
                    )}

                    {(plotSettings.coordinateSystem === 'map' || plotSettings.coordinateSystem === 'custom') && (
                        <SettingRow>
                            <div style={styles.inputContainer}>
                                <label style={styles.inputLabel}>{t('decimalPlaces')}</label>
                                <NumericInput
                                    value={plotSettings.decimalPlaces || 2}
                                    onChange={(value) => updatePlotSetting('decimalPlaces', value)}
                                    min={0}
                                    max={10}
                                    size="sm"
                                />
                            </div>
                        </SettingRow>
                    )}

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('markerStyle')}</label>
                            <Select
                                value={plotSettings.markerStyle || 'circle'}
                                onChange={(e) => updatePlotSetting('markerStyle', e.target.value)}
                                size="sm"
                            >
                                <Option value="circle">{t('circle')}</Option>
                                <Option value="square">{t('square')}</Option>
                                <Option value="cross">{t('cross')}</Option>
                                <Option value="x">X</Option>
                                <Option value="diamond">{t('diamond')}</Option>
                                <Option value="triangle">{t('triangle')}</Option>
                                <Option value="pin">{t('pin')}</Option>
                            </Select>
                            <div style={styles.helpText}>
                                {t('chooseTheShapeStyleForYour')}
                            </div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.plotSettingsGrid}>
                            <div style={styles.inputContainer}>
                                <label style={styles.inputLabel}>{t('markerSize')}</label>
                                <NumericInput
                                    value={plotSettings.markerSize}
                                    onChange={(value) => updatePlotSetting('markerSize', value)}
                                    min={8}
                                    max={24}
                                    size="sm"
                                />
                            </div>
                            <div style={styles.inputContainer}>
                                <label style={styles.inputLabel}>{t('textSize')}</label>
                                <NumericInput
                                    value={plotSettings.textSize}
                                    onChange={(value) => updatePlotSetting('textSize', value)}
                                    min={6}
                                    max={16}
                                    size="sm"
                                />
                            </div>
                            <div style={styles.inputContainer}>
                                <label style={styles.inputLabel}>{t('showCoordinateLabels')}</label>
                                <Switch
                                    checked={plotSettings.showCoordinateLabels}
                                    onChange={(e) => updatePlotSetting('showCoordinateLabels', e.target.checked)}
                                />
                            </div>
                        </div>
                    </SettingRow>

                    {plotSettings.showCoordinateLabels && (
                        <SettingRow>
                            <div style={styles.settingsGrid}>
                                <div style={styles.inputContainer}>
                                    <label style={styles.inputLabel}>{t('labelOffsetPixels')}</label>
                                    <NumericInput
                                        value={plotSettings.labelOffset || 20}
                                        onChange={(value) => updatePlotSetting('labelOffset', value)}
                                        min={5}
                                        max={100}
                                        size="sm"
                                    />
                                    <div style={styles.helpText}>
                                        {t('distanceFromMarkerToCoordinateLabel')}
                                    </div>
                                </div>
                                <div style={styles.inputContainer}>
                                    <label style={styles.inputLabel}>{t('labelTextSize')}</label>
                                    <NumericInput
                                        value={plotSettings.labelTextSize || 10}
                                        onChange={(value) => updatePlotSetting('labelTextSize', value)}
                                        min={6}
                                        max={16}
                                        size="sm"
                                    />
                                </div>
                            </div>
                        </SettingRow>
                    )}

                    <SettingRow>
                        <div style={styles.plotSettingsGrid}>
                            <div style={styles.inputContainer}>
                                <label style={styles.inputLabel}>{t('showCoordinatesInPopup')}</label>
                                <Switch
                                    checked={plotSettings.showCoordinateText}
                                    onChange={(e) => updatePlotSetting('showCoordinateText', e.target.checked)}
                                />
                            </div>
                            <div style={styles.inputContainer}>
                                <label style={styles.inputLabel}>{t('markerColor')}</label>
                                <div style={styles.colorInputContainer}>
                                    <input
                                        type="color"
                                        value={plotSettings.markerColor}
                                        onChange={(e) => updatePlotSetting('markerColor', e.target.value)}
                                        style={styles.colorPicker}
                                    />
                                    <TextInput
                                        value={plotSettings.markerColor}
                                        onChange={(e) => updatePlotSetting('markerColor', e.target.value)}
                                        placeholder="#ff6b6b"
                                        size="sm"
                                        style={{ flex: 1 }}
                                    />
                                </div>
                            </div>
                            <div style={styles.inputContainer}>
                                <label style={styles.inputLabel}>{t('textColor')}</label>
                                <div style={styles.colorInputContainer}>
                                    <input
                                        type="color"
                                        value={plotSettings.textColor}
                                        onChange={(e) => updatePlotSetting('textColor', e.target.value)}
                                        style={styles.colorPicker}
                                    />
                                    <TextInput
                                        value={plotSettings.textColor}
                                        onChange={(e) => updatePlotSetting('textColor', e.target.value)}
                                        placeholder="#ffffff"
                                        size="sm"
                                        style={{ flex: 1 }}
                                    />
                                </div>
                            </div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('outlineColor')}</label>
                            <div style={styles.colorInputContainer}>
                                <input
                                    type="color"
                                    value={plotSettings.markerOutlineColor || '#ffffff'}
                                    onChange={(e) => updatePlotSetting('markerOutlineColor', e.target.value)}
                                    style={styles.colorPicker}
                                />
                                <TextInput
                                    value={plotSettings.markerOutlineColor || '#ffffff'}
                                    onChange={(e) => updatePlotSetting('markerOutlineColor', e.target.value)}
                                    placeholder="#ffffff"
                                    size="sm"
                                    style={{ flex: 1 }}
                                />
                            </div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('outlineWidth')}</label>
                            <NumericInput
                                value={plotSettings.markerOutlineWidth || 1}
                                onChange={(value) => updatePlotSetting('markerOutlineWidth', value)}
                                min={0}
                                max={8}
                                size="sm"
                            />
                            <div style={styles.helpText}>{t('thicknessInPixels')}</div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('rotationAngle')}</label>
                            <NumericInput
                                value={plotSettings.markerAngle || 0}
                                onChange={(value) => updatePlotSetting('markerAngle', value)}
                                min={0}
                                max={360}
                                size="sm"
                                style={{ maxWidth: '150px' }}
                            />
                            <div style={styles.helpText}>
                                {t('rotationAngleInDegrees0360')}
                            </div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('xOffset')}</label>
                            <NumericInput
                                value={plotSettings.markerXOffset || 0}
                                onChange={(value) => updatePlotSetting('markerXOffset', value)}
                                min={-50}
                                max={50}
                                size="sm"
                            />
                            <div style={styles.helpText}>{t('horizontalOffsetInPixels')}</div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('yOffset')}</label>
                            <NumericInput
                                value={plotSettings.markerYOffset || 0}
                                onChange={(value) => updatePlotSetting('markerYOffset', value)}
                                min={-50}
                                max={50}
                                size="sm"
                            />
                            <div style={styles.helpText}>{t('verticalOffsetInPixels')}</div>
                        </div>
                    </SettingRow>

                    {plotSettings.showCoordinateLabels && (
                        <SettingRow>
                            <div style={styles.inputContainer}>
                                <label style={styles.inputLabel}>{t('labelTextColor')}</label>
                                <div style={styles.colorInputContainer}>
                                    <input
                                        type="color"
                                        value={plotSettings.labelTextColor || '#000000'}
                                        onChange={(e) => updatePlotSetting('labelTextColor', e.target.value)}
                                        style={styles.colorPicker}
                                    />
                                    <TextInput
                                        value={plotSettings.labelTextColor || '#000000'}
                                        onChange={(e) => updatePlotSetting('labelTextColor', e.target.value)}
                                        placeholder="#000000"
                                        size="sm"
                                        style={{ flex: 1 }}
                                    />
                                </div>
                            </div>
                        </SettingRow>
                    )}

                    <SettingRow>
                        <div style={{
                            ...styles.fieldSelectionContainer,
                            textAlign: 'center',
                            marginTop: '16px'
                        }}>
                            <div style={styles.fieldSelectionHeader}>
                                {t('markerPreview')}
                            </div>
                            <div style={{
                                display: 'flex',
                                justifyContent: 'center',
                                alignItems: 'center',
                                padding: '20px',
                                backgroundColor: '#f8f9fa',
                                borderRadius: '4px',
                                border: '1px solid var(--light-300)',
                                minHeight: '80px'
                            }}>
                                {/* Preview will be rendered based on current settings */}
                                <div style={{
                                    width: `${plotSettings.markerSize}px`,
                                    height: `${plotSettings.markerSize}px`,
                                    backgroundColor: plotSettings.markerColor,
                                    border: `${plotSettings.markerOutlineWidth || 1}px solid ${plotSettings.markerOutlineColor || '#ffffff'}`,
                                    opacity: plotSettings.markerOpacity || 1,
                                    transform: `rotate(${plotSettings.markerAngle || 0}deg) translate(${plotSettings.markerXOffset || 0}px, ${plotSettings.markerYOffset || 0}px)`,
                                    borderRadius: (plotSettings.markerStyle || 'circle') === 'circle' ? '50%' :
                                        (plotSettings.markerStyle || 'circle') === 'diamond' ? '0' :
                                            (plotSettings.markerStyle || 'circle') === 'triangle' ? '0' :
                                                (plotSettings.markerStyle || 'circle') === 'pin' ? '50% 50% 50% 0' : '0',
                                    clipPath: (plotSettings.markerStyle || 'circle') === 'diamond' ? 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)' :
                                        (plotSettings.markerStyle || 'circle') === 'triangle' ? 'polygon(50% 0%, 0% 100%, 100% 100%)' :
                                            (plotSettings.markerStyle || 'circle') === 'cross' ? 'polygon(40% 0%, 60% 0%, 60% 40%, 100% 40%, 100% 60%, 60% 60%, 60% 100%, 40% 100%, 40% 60%, 0% 60%, 0% 40%, 40% 40%)' :
                                                (plotSettings.markerStyle || 'circle') === 'x' ? 'polygon(20% 0%, 0% 20%, 30% 50%, 0% 80%, 20% 100%, 50% 70%, 80% 100%, 100% 80%, 70% 50%, 100% 20%, 80% 0%, 50% 30%)' :
                                                    (plotSettings.markerStyle || 'circle') === 'pin' ? 'circle(40% at 50% 40%)' :
                                                        'none'
                                }} />
                                <div style={{
                                    marginLeft: '12px',
                                    fontSize: '11px',
                                    color: 'var(--light-600)',
                                    textAlign: 'left'
                                }}>
                                    <div>{t('sizeMarkerSizePx', { markerSize: plotSettings.markerSize })}</div>
                                    <div>{t('styleMarkerStyle', { markerStyle: plotSettings.markerStyle || 'circle' })}</div>
                                    <div>{t('outlineMarkerOutlineWidthPx', { markerOutlineWidth: plotSettings.markerOutlineWidth || 1 })}</div>
                                    {(plotSettings.markerAngle || 0) !== 0 && <div>{t('rotationMarkerAngle', { markerAngle: plotSettings.markerAngle })}</div>}
                                    {((plotSettings.markerXOffset || 0) !== 0 || (plotSettings.markerYOffset || 0) !== 0) &&
                                        <div>{t('offsetMarkerXOffsetMarkerYOffset', { markerXOffset: plotSettings.markerXOffset || 0, markerYOffset: plotSettings.markerYOffset || 0 })}</div>
                                    }
                                </div>
                            </div>
                        </div>
                    </SettingRow>
                </SettingSection>
            )}

            {/* Simple Marker Settings - Only show if plotMarker is enabled */}
            {enabledActions.plotMarker && (
                <SettingSection title={t('simpleMarkerSettings')}>
                    <SettingRow>
                        <div style={styles.sectionDescription}>
                            {t('configureSimpleMarkersWithVariousStyles')}
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('markerStyle')}</label>
                            <Select
                                value={markerSettings.markerStyle || 'circle'}
                                onChange={(e) => updateMarkerSetting('markerStyle', e.target.value)}
                                size="sm"
                            >
                                <Option value="circle">{t('circle')}</Option>
                                <Option value="square">{t('square')}</Option>
                                <Option value="cross">{t('cross')}</Option>
                                <Option value="x">X</Option>
                                <Option value="diamond">{t('diamond')}</Option>
                                <Option value="triangle">{t('triangle')}</Option>
                                <Option value="pin">{t('pin')}</Option>
                            </Select>
                            <div style={styles.helpText}>
                                {t('chooseTheShapeStyleForYour')}
                            </div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('markerSize')}</label>
                            <NumericInput
                                value={markerSettings.markerSize}
                                onChange={(value) => updateMarkerSetting('markerSize', value)}
                                min={4}
                                max={48}
                                size="sm"
                            />
                            <div style={styles.helpText}>{t('sizeInPixels')}</div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('opacity')}</label>
                            <NumericInput
                                value={markerSettings.markerOpacity || 1}
                                onChange={(value) => updateMarkerSetting('markerOpacity', value)}
                                min={0}
                                max={1}
                                step={0.1}
                                size="sm"
                            />
                            <div style={styles.helpText}>{t('_00To10Transparency')}</div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('markerColor')}</label>
                            <div style={styles.colorInputContainer}>
                                <input
                                    type="color"
                                    value={markerSettings.markerColor}
                                    onChange={(e) => updateMarkerSetting('markerColor', e.target.value)}
                                    style={styles.colorPicker}
                                />
                                <TextInput
                                    value={markerSettings.markerColor}
                                    onChange={(e) => updateMarkerSetting('markerColor', e.target.value)}
                                    placeholder="#0078ff"
                                    size="sm"
                                    style={{ flex: 1 }}
                                />
                            </div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('outlineColor')}</label>
                            <div style={styles.colorInputContainer}>
                                <input
                                    type="color"
                                    value={markerSettings.markerOutlineColor || '#ffffff'}
                                    onChange={(e) => updateMarkerSetting('markerOutlineColor', e.target.value)}
                                    style={styles.colorPicker}
                                />
                                <TextInput
                                    value={markerSettings.markerOutlineColor || '#ffffff'}
                                    onChange={(e) => updateMarkerSetting('markerOutlineColor', e.target.value)}
                                    placeholder="#ffffff"
                                    size="sm"
                                    style={{ flex: 1 }}
                                />
                            </div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('outlineWidth')}</label>
                            <NumericInput
                                value={markerSettings.markerOutlineWidth || 1}
                                onChange={(value) => updateMarkerSetting('markerOutlineWidth', value)}
                                min={0}
                                max={8}
                                size="sm"
                            />
                            <div style={styles.helpText}>{t('thicknessInPixels')}</div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('rotationAngle')}</label>
                            <NumericInput
                                value={markerSettings.markerAngle || 0}
                                onChange={(value) => updateMarkerSetting('markerAngle', value)}
                                min={0}
                                max={360}
                                size="sm"
                                style={{ maxWidth: '150px' }}
                            />
                            <div style={styles.helpText}>
                                {t('rotationAngleInDegrees0360')}
                            </div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('xOffset')}</label>
                            <NumericInput
                                value={markerSettings.markerXOffset || 0}
                                onChange={(value) => updateMarkerSetting('markerXOffset', value)}
                                min={-50}
                                max={50}
                                size="sm"
                            />
                            <div style={styles.helpText}>{t('horizontalOffsetInPixels')}</div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('yOffset')}</label>
                            <NumericInput
                                value={markerSettings.markerYOffset || 0}
                                onChange={(value) => updateMarkerSetting('markerYOffset', value)}
                                min={-50}
                                max={50}
                                size="sm"
                            />
                            <div style={styles.helpText}>{t('verticalOffsetInPixels')}</div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={{
                            ...styles.fieldSelectionContainer,
                            textAlign: 'center',
                            marginTop: '16px'
                        }}>
                            <div style={styles.fieldSelectionHeader}>
                                {t('markerPreview')}
                            </div>
                            <div style={{
                                display: 'flex',
                                justifyContent: 'center',
                                alignItems: 'center',
                                padding: '20px',
                                backgroundColor: '#f8f9fa',
                                borderRadius: '4px',
                                border: '1px solid var(--light-300)',
                                minHeight: '80px'
                            }}>
                                {/* Preview will be rendered based on current settings */}
                                <div style={{
                                    width: `${markerSettings.markerSize}px`,
                                    height: `${markerSettings.markerSize}px`,
                                    backgroundColor: markerSettings.markerColor,
                                    border: `${markerSettings.markerOutlineWidth || 1}px solid ${markerSettings.markerOutlineColor || '#ffffff'}`,
                                    opacity: markerSettings.markerOpacity || 1,
                                    transform: `rotate(${markerSettings.markerAngle || 0}deg) translate(${markerSettings.markerXOffset || 0}px, ${markerSettings.markerYOffset || 0}px)`,
                                    borderRadius: markerSettings.markerStyle === 'circle' ? '50%' :
                                        markerSettings.markerStyle === 'diamond' ? '0' :
                                            markerSettings.markerStyle === 'triangle' ? '0' :
                                                markerSettings.markerStyle === 'pin' ? '50% 50% 50% 0' : '0',
                                    clipPath: markerSettings.markerStyle === 'diamond' ? 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)' :
                                        markerSettings.markerStyle === 'triangle' ? 'polygon(50% 0%, 0% 100%, 100% 100%)' :
                                            markerSettings.markerStyle === 'cross' ? 'polygon(40% 0%, 60% 0%, 60% 40%, 100% 40%, 100% 60%, 60% 60%, 60% 100%, 40% 100%, 40% 60%, 0% 60%, 0% 40%, 40% 40%)' :
                                                markerSettings.markerStyle === 'x' ? 'polygon(20% 0%, 0% 20%, 30% 50%, 0% 80%, 20% 100%, 50% 70%, 80% 100%, 100% 80%, 70% 50%, 100% 20%, 80% 0%, 50% 30%)' :
                                                    markerSettings.markerStyle === 'pin' ? 'circle(40% at 50% 40%)' :
                                                        'none'
                                }} />
                                <div style={{
                                    marginLeft: '12px',
                                    fontSize: '11px',
                                    color: 'var(--light-600)',
                                    textAlign: 'left'
                                }}>
                                    <div>{t('sizeMarkerSizePx', { markerSize: markerSettings.markerSize })}</div>
                                    <div>{t('styleMarkerStyle', { markerStyle: markerSettings.markerStyle || 'circle' })}</div>
                                    <div>{t('opacityMarkerOpacity', { markerOpacity: markerSettings.markerOpacity || 1 })}</div>
                                    {(markerSettings.markerAngle || 0) !== 0 && <div>{t('rotationMarkerAngle', { markerAngle: markerSettings.markerAngle })}</div>}
                                </div>
                            </div>
                        </div>
                    </SettingRow>
                </SettingSection>
            )}

            {/* Text Settings - Only show if addText is enabled */}
            {enabledActions.addText && (
                <SettingSection title={t('textSettings')}>
                    <SettingRow>
                        <div style={styles.sectionDescription}>
                            {t('configureHowTextAppearsWhenAdded')}
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.settingsGrid}>
                            <div style={styles.inputContainer}>
                                <label style={styles.inputLabel}>{t('fontSize')}</label>
                                <NumericInput
                                    value={textSettings.fontSize}
                                    onChange={(value) => updateTextSetting('fontSize', value)}
                                    min={8}
                                    max={48}
                                    size="sm"
                                />
                            </div>
                            <div style={styles.inputContainer}>
                                <label style={styles.inputLabel}>{t('fontFamily')}</label>
                                <Select
                                    value={__tc(textSettings.fontFamily, "arial")}
                                    onChange={(e) => updateTextSetting('fontFamily', e.target.value)}
                                    size="sm"
                                >
                                    <Option value="Arial">{t('arial')}</Option>
                                    <Option value="Helvetica">{t('helvetica')}</Option>
                                    <Option value="Times New Roman">{t('timesNewRoman')}</Option>
                                    <Option value="Courier New">{t('courierNew')}</Option>
                                    <Option value="Georgia">{t('georgia')}</Option>
                                    <Option value="Verdana">{t('verdana')}</Option>
                                    <Option value="Tahoma">{t('tahoma')}</Option>
                                    <Option value="Trebuchet MS">{t('trebuchetMs')}</Option>
                                </Select>
                            </div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('fontWeight')}</label>
                            <div role="radiogroup" style={styles.radioGroup}>
                                <label style={styles.radioLabel}>
                                    <Radio
                                        name="font-weight"
                                        value="normal"
                                        checked={textSettings.fontWeight === 'normal'}
                                        onChange={() => updateTextSetting('fontWeight', 'normal')}
                                    />
                                    {t('normal')}
                                </label>
                                <label style={styles.radioLabel}>
                                    <Radio
                                        name="font-weight"
                                        value="bold"
                                        checked={textSettings.fontWeight === 'bold' || !textSettings.fontWeight}
                                        onChange={() => updateTextSetting('fontWeight', 'bold')}
                                    />
                                    {t('bold')}
                                </label>
                            </div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('textColor')}</label>
                            <div style={styles.colorInputContainer}>
                                <input
                                    type="color"
                                    value={textSettings.fontColor}
                                    onChange={(e) => updateTextSetting('fontColor', e.target.value)}
                                    style={styles.colorPicker}
                                />
                                <TextInput
                                    value={textSettings.fontColor}
                                    onChange={(e) => updateTextSetting('fontColor', e.target.value)}
                                    placeholder="#000000"
                                    size="sm"
                                    style={{ flex: 1 }}
                                />
                            </div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('outlineColor')}</label>
                            <div style={styles.colorInputContainer}>
                                <input
                                    type="color"
                                    value={textSettings.haloColor}
                                    onChange={(e) => updateTextSetting('haloColor', e.target.value)}
                                    style={styles.colorPicker}
                                />
                                <TextInput
                                    value={textSettings.haloColor}
                                    onChange={(e) => updateTextSetting('haloColor', e.target.value)}
                                    placeholder="#ffffff"
                                    size="sm"
                                    style={{ flex: 1 }}
                                />
                            </div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('outlineSize')}</label>
                            <NumericInput
                                value={textSettings.haloSize}
                                onChange={(value) => updateTextSetting('haloSize', value)}
                                min={0}
                                max={6}
                                size="sm"
                                style={{ maxWidth: '120px' }}
                            />
                            <div style={styles.helpText}>
                                {t('setTo0ToDisableText')}
                            </div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('backgroundColorOptional')}</label>
                            <div style={styles.colorInputContainer}>
                                <input
                                    type="color"
                                    value={textSettings.backgroundColor === 'transparent' ? '#ffffff' : textSettings.backgroundColor}
                                    onChange={(e) => updateTextSetting('backgroundColor', e.target.value)}
                                    style={styles.colorPicker}
                                />
                                <TextInput
                                    value={textSettings.backgroundColor}
                                    onChange={(e) => updateTextSetting('backgroundColor', e.target.value)}
                                    placeholder="transparent"
                                    size="sm"
                                    style={{ flex: 1 }}
                                />
                            </div>
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <Button
                                type="tertiary"
                                size="sm"
                                onClick={() => updateTextSetting('backgroundColor', 'transparent')}
                                style={{ alignSelf: 'flex-start' }}
                            >
                                {t('clearBackground')}
                            </Button>
                            <div style={styles.helpText}>
                                {t('setToTransparentForNoBackground')}
                            </div>
                        </div>
                    </SettingRow>
                </SettingSection>
            )}

            {/* Pictometry Settings - Only show if pictometry is enabled */}
            {enabledActions.pictometry && (
                <SettingSection title={t('pictometrySettings')}>
                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('pictometryUrl')}</label>
                            <TextInput
                                style={{ width: '100%' }}
                                value={config.pictometryUrl || ''}
                                onChange={(e) => updatePictometryUrl(e.target.value)}
                                placeholder="https://example.com/gjPictViz.aspx"
                            />
                        </div>
                    </SettingRow>
                    {!config.pictometryUrl && (
                        <SettingRow>
                            <div style={styles.warningBox}>
                                <strong>{t('warning')}</strong> {t('pictometryIsEnabledButNoUrl')}
                            </div>
                        </SettingRow>
                    )}
                </SettingSection>
            )}

            {/* What's Here Service - Only show if whatsHere is enabled */}
            {enabledActions.whatsHere && (
                <SettingSection title={t('whatSHereService')}>
                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('geocodingServiceUrl')}</label>
                            <TextInput
                                style={{ width: '100%' }}
                                value={config.reverseGeocodeUrl || ''}
                                onChange={(e) => updateWhatsHereUrl(e.target.value)}
                                placeholder="https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer"
                            />
                        </div>
                    </SettingRow>
                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('locatorWkid')}</label>
                            <TextInput
                                style={{ width: '100%' }}
                                value={config.reverseGeocodeWkid?.toString() || ''}
                                onChange={(e) => updateReverseGeocodeWkid(e.target.value)}
                                placeholder="e.g. 3857"
                            />
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.settingsGrid}>
                            <div style={styles.inputContainer}>
                                <label style={styles.inputLabel}>{t('maxResultsPerLayer')}</label>
                                <NumericInput
                                    value={config.whatsHereSettings?.maxResults || 10}
                                    onChange={(value) => updateWhatsHereSettings('maxResults', value)}
                                    min={1}
                                    max={50}
                                    size="sm"
                                />
                            </div>
                            <div style={styles.inputContainer}>
                                <label style={styles.inputLabel}>{t('searchRadiusMeters')}</label>
                                <NumericInput
                                    value={config.whatsHereSettings?.searchRadius || 10}
                                    onChange={(value) => updateWhatsHereSettings('searchRadius', value)}
                                    min={1}
                                    max={1000}
                                    size="sm"
                                />
                            </div>
                        </div>
                    </SettingRow>
                </SettingSection>
            )}

            {/* Feature Layers - Only show if whatsHere is enabled */}
            {enabledActions.whatsHere && (
                <SettingSection title={t('featureLayersForWhatSHere')}>
                    {(!config.featureLayers || config.featureLayers.length === 0) ? (
                        <SettingRow>
                            <div style={styles.emptyState}>
                                <div style={{ fontSize: '24px', marginBottom: '8px' }}>
                                    <Icon icon="widget-table" size={24} />
                                </div>
                                <div><strong>{t('noFeatureLayersConfigured')}</strong></div>
                                <div style={{ fontSize: '11px', marginTop: '4px' }}>
                                    {t('addFeatureLayersToEnhanceThe')}
                                </div>
                            </div>
                        </SettingRow>
                    ) : (
                        config.featureLayers.map((layer, index) => {
                            const layerFieldState = fieldStates[index];
                            const hasUrl = layer.url && layer.url.trim().length > 0;

                            const selectedFields = layer.fields || [];
                            const availableFields = layerFieldState?.fields || [];

                            return (
                                <SettingRow key={index}>
                                    <div style={styles.featureLayerContainer}>
                                        <div style={styles.featureLayerHeader}>
                                            <div style={styles.featureLayerTitle}>
                                                {layer.name || t('featureLayerIndex', { index: index + 1 })}
                                            </div>
                                            <Button
                                                type="tertiary"
                                                size="sm"
                                                icon
                                                onClick={() => removeFeatureLayer(index)}
                                                style={styles.removeButton}
                                            >
                                                <TrashOutlined />
                                            </Button>
                                        </div>

                                        <div style={styles.featureLayerContent}>
                                            <div style={styles.fieldRow}>
                                                <label style={styles.inputLabel}>{t('layerName')}</label>
                                                <TextInput
                                                    value={layer.name || ''}
                                                    onChange={(e) =>
                                                        updateFeatureLayer(index, {
                                                            ...layer,
                                                            name: e.target.value
                                                        })
                                                    }
                                                    placeholder={t('displayNameForThisLayer')}
                                                    size="sm"
                                                />
                                            </div>

                                            <div style={styles.fieldRow}>
                                                <label style={styles.inputLabel}>{t('featureServiceUrl')}</label>
                                                <div style={styles.urlInputContainer}>
                                                    <TextInput
                                                        style={{ flex: 1 }}
                                                        value={layer.url || ''}
                                                        onChange={(e) => {
                                                            const newUrl = e.target.value;
                                                            updateFeatureLayer(index, {
                                                                ...layer,
                                                                url: newUrl,
                                                                fields: []
                                                            });

                                                            if (layerFieldState) {
                                                                setFieldStates(prev => ({
                                                                    ...prev,
                                                                    [index]: { fields: [], loading: false, error: null }
                                                                }));
                                                            }
                                                        }}
                                                        placeholder="https://services.arcgis.com/.../FeatureServer/0"
                                                        size="sm"
                                                    />
                                                    {hasUrl && (
                                                        <Tooltip title={t('loadFieldsFromService')}>
                                                            <Button
                                                                type="tertiary"
                                                                size="sm"
                                                                icon
                                                                onClick={() => fetchFieldsFromService(layer.url, index)}
                                                                disabled={layerFieldState?.loading}
                                                                style={styles.refreshButton}
                                                            >
                                                                <RefreshOutlined />
                                                            </Button>
                                                        </Tooltip>
                                                    )}
                                                </div>
                                            </div>

                                            <div style={styles.fieldRow}>
                                                <label style={{ ...styles.inputLabel, color: hasUrl ? styles.inputLabel.color : 'var(--light-500)' }}>
                                                    {t('fieldsToDisplay')}
                                                </label>

                                                {!hasUrl && (
                                                    <div style={styles.disabledText}>
                                                        {t('enterAFeatureServiceUrlAbove')}
                                                    </div>
                                                )}

                                                {hasUrl && !layerFieldState && (
                                                    <div style={styles.helpText}>
                                                        {t('clickTheRefreshButtonToLoad')}
                                                    </div>
                                                )}

                                                {layerFieldState?.loading && (
                                                    <div style={styles.loadingContainer}>
                                                        <Loading />
                                                        {t('loadingFieldsFromService')}
                                                    </div>
                                                )}

                                                {layerFieldState?.error && (
                                                    <div style={styles.errorContainer}>
                                                        <strong>{t('error')}</strong> {layerFieldState.error}
                                                    </div>
                                                )}

                                                {availableFields.length > 0 && (
                                                    <div style={styles.fieldSelectionContainer}>
                                                        <div style={styles.fieldSelectionHeader}>
                                                            {t('selectFieldsToDisplaySelectedFieldsCountOf', { selectedFieldsCount: selectedFields.length, availableFieldsCount: availableFields.length })}
                                                        </div>

                                                        <div style={styles.fieldCheckboxList}>
                                                            {availableFields.map((field) => (
                                                                <div key={field.name} style={styles.fieldCheckboxItem}>
                                                                    <Checkbox
                                                                        checked={selectedFields.includes(field.name)}
                                                                        onChange={(e) => updateFieldSelection(index, field.name, e.target.checked)}
                                                                    />
                                                                    <div style={styles.fieldTextContainer}>
                                                                        <div style={styles.fieldName}>{field.name}</div>
                                                                        {field.alias !== field.name && (
                                                                            <div style={styles.fieldAlias}>{field.alias}</div>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            ))}
                                                        </div>

                                                        <div style={styles.showAllContainer}>
                                                            <Button
                                                                type="tertiary"
                                                                size="sm"
                                                                onClick={() => toggleAllFields(index, true)}
                                                                disabled={selectedFields.length === availableFields.length}
                                                            >
                                                                {t('selectAll')}
                                                            </Button>
                                                            <Button
                                                                type="tertiary"
                                                                size="sm"
                                                                onClick={() => toggleAllFields(index, false)}
                                                                disabled={selectedFields.length === 0}
                                                            >
                                                                {t('clearAll')}
                                                            </Button>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                </SettingRow>
                            );
                        })
                    )}

                    <SettingRow flow="wrap">
                        <Button
                            type="primary"
                            size="sm"
                            icon
                            onClick={addFeatureLayer}
                        >
                            <PlusOutlined />
                            {t('addFeatureLayer')}
                        </Button>
                    </SettingRow>
                </SettingSection>
            )}

            {/* Layer Selection — pick which layers feed What's Here at runtime */}
            {enabledActions.whatsHere && (
                <SettingSection title={t('whatSHereLayerSelection')}>
                    <SettingRow>
                        <div style={styles.sectionDescription}>
                            {t('chooseWhichMapLayersParticipateIn')}
                        </div>
                    </SettingRow>

                    {!(config.useMapWidgetIds && config.useMapWidgetIds.length > 0) ? (
                        <SettingRow>
                            <Alert form="basic" type="info" text={t('selectAMapWidgetAboveFirst')} />
                        </SettingRow>
                    ) : !layerTreeReady ? (
                        <SettingRow>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--dark-600)', fontSize: '12px' }}>
                                <Loading width={16} height={16} />
                                {t('loadingLayersFromTheMap')}
                            </div>
                        </SettingRow>
                    ) : layerTree.length === 0 ? (
                        <SettingRow>
                            <Alert form="basic" type="warning" text={t('noLayersFoundInTheConnected')} />
                        </SettingRow>
                    ) : (
                        <>
                            <SettingRow>
                                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                    <Button size="sm" type="tertiary" onClick={selectAllLayers}>{t('selectAll2')}</Button>
                                    <Button size="sm" type="tertiary" onClick={deselectAllLayers}>{t('deselectAll')}</Button>
                                    <span style={{ ...styles.helpText, marginLeft: 'auto' }}>
                                        {(() => {
                                            const eff = getEffectiveSelection();
                                            const n = allLeafKeys.filter(k => eff.has(k)).length;
                                            return t('nOfAllLeafKeysCountLayersSelected', { n, allLeafKeysCount: allLeafKeys.length });
                                        })()}
                                    </span>
                                </div>
                            </SettingRow>
                            {selectionConverted && (
                                <SettingRow>
                                    <Alert form="basic" type="info" text={t('whLayerSelectionConverted')} closable onClose={() => setSelectionConverted(false)} style={{ width: '100%' }} />
                                </SettingRow>
                            )}
                            <SettingRow>
                                <div style={{ ...styles.helpText, padding: '4px 0' }}>
                                    {t('whLayerSelectionFollowsMap')}
                                </div>
                            </SettingRow>
                            <SettingRow>
                                <div
                                    role="tree"
                                    style={{
                                        width: '100%',
                                        maxHeight: '320px',
                                        overflow: 'auto',
                                        border: '1px solid var(--light-400)',
                                        borderRadius: '4px',
                                        background: 'var(--white)',
                                        padding: '6px'
                                    }}
                                >
                                    {layerTree.map(node => (
                                        <LayerSelectionTreeNode
                                            key={node.key}
                                            node={node}
                                            depth={0}
                                            getNodeState={getNodeState}
                                            isLayerSelected={isLayerSelected}
                                            onToggle={toggleNode}
                                            collectLeafKeysUnder={collectLeafKeysUnder}
                                            isTrusted={isNodeTrusted}
                                            onTrustToggle={(config.whatsHereLayerSelection as any)?.mode === 'selected' ? setNodeTrusted : undefined}
                                        />
                                    ))}
                                </div>
                            </SettingRow>
                        </>
                    )}
                </SettingSection>
            )}

            {/* What's Here? Highlight Style - color + outline for the
                on-map graphic drawn over a selected feature while its
                detail view is open. Only relevant when What's Here is on. */}
            {enabledActions.whatsHere && (() => {
                const hi: WhatsHereHighlightConfig = (config.whatsHereHighlight as any) || defaultWhatsHereHighlight;
                const fillEnabled = hi.fillEnabled === true;
                const fillColor = hi.fillColor || defaultWhatsHereHighlight.fillColor || '#0079c1';
                const outlineColor = hi.outlineColor || defaultWhatsHereHighlight.outlineColor || '#0079c1';
                const outlineWidth = typeof hi.outlineWidth === 'number' ? hi.outlineWidth : (defaultWhatsHereHighlight.outlineWidth || 2);
                // Shared style for the native <input type="color"> swatches.
                // Native picker UI varies by OS — keep the swatch compact and
                // align it with the rest of the form controls.
                const swatchStyle: React.CSSProperties = {
                    width: t('_40px'),
                    height: t('_28px'),
                    padding: 0,
                    border: t('_1pxSolidVarLight400'),
                    borderRadius: t('_3px'),
                    cursor: 'pointer',
                    background: 'transparent'
                };
                return (
                    <SettingSection title={t('whatSHereHighlightStyle')}>
                        <SettingRow>
                            <div style={styles.sectionDescription}>
                                {t('howASelectedFeatureIsDrawn')}
                            </div>
                        </SettingRow>
                        <SettingRow label={t('fill')}>
                            <Switch
                                checked={fillEnabled}
                                onChange={(e: any) => updateWhatsHereHighlight('fillEnabled', !!e?.target?.checked)}
                            />
                        </SettingRow>
                        <SettingRow label={t('fillColor')}>
                            <input
                                type="color"
                                value={fillColor}
                                disabled={!fillEnabled}
                                onChange={(e) => updateWhatsHereHighlight('fillColor', e.target.value)}
                                style={{ ...swatchStyle, opacity: fillEnabled ? 1 : 0.4 }}
                                title={fillEnabled ? t('pickFillColor') : t('enableFillToChooseAColor')}
                            />
                        </SettingRow>
                        <SettingRow label={t('outlineColor2')}>
                            <input
                                type="color"
                                value={outlineColor}
                                onChange={(e) => updateWhatsHereHighlight('outlineColor', e.target.value)}
                                style={swatchStyle}
                                title={t('pickOutlineColor')}
                            />
                        </SettingRow>
                        <SettingRow label={t('outlineWidthPx')}>
                            <NumericInput
                                value={outlineWidth}
                                min={1}
                                max={10}
                                step={1}
                                onChange={(v: number) => updateWhatsHereHighlight('outlineWidth', Math.max(1, Math.min(10, v || 2)))}
                                style={{ width: '70px' }}
                            />
                        </SettingRow>
                    </SettingSection>
                );
            })()}

            {/* Popup Display Settings - Only show if whatsHere is enabled */}
            {enabledActions.whatsHere && (
                <SettingSection title={t('popupDisplaySettings')}>
                    <SettingRow>
                        <div style={styles.settingsGrid}>
                            <div style={styles.inputContainer}>
                                <label style={styles.inputLabel}>{t('popupMaxHeightPx')}</label>
                                <NumericInput
                                    value={config.uiSettings?.popupMaxHeight || 400}
                                    onChange={(value) => updateUISettings('popupMaxHeight', value)}
                                    min={200}
                                    max={800}
                                    size="sm"
                                />
                            </div>
                            <div style={styles.inputContainer}>
                                <label style={styles.inputLabel}>{t('popupWidthPx')}</label>
                                <NumericInput
                                    value={config.uiSettings?.popupWidth || 300}
                                    onChange={(value) => updateUISettings('popupWidth', value)}
                                    min={250}
                                    max={500}
                                    size="sm"
                                />
                            </div>
                        </div>
                    </SettingRow>
                    <SettingRow>
                        <div style={styles.radioGroup}>
                            <label style={styles.radioLabel}>
                                <Switch
                                    checked={config.uiSettings?.showLayerNames !== false}
                                    onChange={(e) => updateUISettings('showLayerNames', e.target.checked)}
                                />
                                {t('showLayerNamesInPopup')}
                            </label>
                            <label style={styles.radioLabel}>
                                <Switch
                                    checked={config.uiSettings?.groupByLayer !== false}
                                    onChange={(e) => updateUISettings('groupByLayer', e.target.checked)}
                                />
                                {t('groupResultsByLayer')}
                            </label>
                            <label style={styles.radioLabel}>
                                <Switch
                                    checked={config.uiSettings?.showFieldAliases !== false}
                                    onChange={(e) => updateUISettings('showFieldAliases', e.target.checked)}
                                />
                                {t('useFieldAliasesForDisplay')}
                            </label>
                        </div>
                    </SettingRow>
                </SettingSection>
            )}

            {/* Popup Overrides (Arcade) - Only show if whatsHere is enabled */}
            {enabledActions.whatsHere && (
                <SettingSection title={t('popupOverridesArcade')}>
                    <SettingRow>
                        <div style={styles.sectionDescription}>
                            {t('replaceTheDefaultAttributeListFor')} <code>{'{FIELDNAME}'}</code> {t('forAttributeValuesHtmlEscapedAnd')} <code>{'{expression/name}'}</code> {t('forArcadeResultsRenderedAsHtml')}
                        </div>
                    </SettingRow>

                    {((config.popupOverrides as any) || []).map((override: PopupOverrideConfig, idx: number) => (
                        <div
                            key={override.id || idx}
                            style={{
                                border: '1px solid var(--light-400)',
                                borderRadius: '4px',
                                padding: '10px',
                                marginBottom: '12px',
                                background: 'var(--light-200)',
                                boxSizing: 'border-box',
                                width: '100%',
                                maxWidth: '100%',
                                minWidth: 0,
                                overflow: 'hidden'
                            }}
                        >
                            {/* Card header: enabled toggle + title + remove */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '10px', minWidth: 0 }}>
                                <Switch
                                    checked={override.enabled !== false}
                                    onChange={(e) => updatePopupOverride(idx, { enabled: e.target.checked })}
                                />
                                <span
                                    style={{
                                        flex: 1,
                                        minWidth: 0,
                                        fontWeight: 600,
                                        fontSize: '13px',
                                        whiteSpace: 'nowrap',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis'
                                    }}
                                    title={override.title || t('overrideIdx', { idx: idx + 1 })}
                                >
                                    {t('overrideIdx', { idx: idx + 1 })}{override.title ? `: ${override.title}` : ''}
                                </span>
                                <Tooltip title={t('removeThisOverride')} placement="top">
                                    <Button size="sm" type="tertiary" onClick={() => removePopupOverride(idx)} aria-label={t('removeOverride')}>
                                        <TrashOutlined />
                                    </Button>
                                </Tooltip>
                            </div>

                            {/* Match fields — single column so they don't get cut off in narrow panels.
                                Leaving both blank applies the override to every layer; if either is
                                set it's used as a case-insensitive substring filter, and if both are
                                set both must match. */}
                            <div style={{ ...styles.inputContainer, marginBottom: '10px' }}>
                                <label style={styles.inputLabel}>{t('matchUrlContains')}</label>
                                <TextInput
                                    size="sm"
                                    value={override.matchUrl || ''}
                                    placeholder={t('eGParcelsFeatureServer0')}
                                    onChange={(e) => updatePopupOverride(idx, { matchUrl: e.target.value })}
                                    style={{ width: '100%' }}
                                />
                            </div>

                            <div style={{ ...styles.inputContainer, marginBottom: '6px' }}>
                                <label style={styles.inputLabel}>{t('matchLayerTitleContains')}</label>
                                <TextInput
                                    size="sm"
                                    value={override.matchTitle || ''}
                                    placeholder={t('eGParcels')}
                                    onChange={(e) => updatePopupOverride(idx, { matchTitle: e.target.value })}
                                    style={{ width: '100%' }}
                                />
                            </div>

                            <div style={{ fontSize: '11px', color: 'var(--light-600)', fontStyle: 'italic', marginBottom: '10px', lineHeight: 1.4 }}>
                                {t('leaveBothBlankToApplyThis')}
                            </div>

                            <div style={{ ...styles.inputContainer, marginBottom: '10px' }}>
                                <label style={styles.inputLabel}>{t('headerTitleOptional')}</label>
                                <TextInput
                                    size="sm"
                                    value={override.title || ''}
                                    placeholder={t('leaveBlankToUseTheLayer')}
                                    onChange={(e) => updatePopupOverride(idx, { title: e.target.value })}
                                    style={{ width: '100%' }}
                                />
                            </div>

                            <div style={{ ...styles.inputContainer, marginBottom: '10px' }}>
                                <label style={styles.inputLabel}>{t('contentHtml')}</label>
                                <textarea
                                    value={override.content || ''}
                                    onChange={(e) => updatePopupOverride(idx, { content: e.target.value })}
                                    rows={8}
                                    spellCheck={false}
                                    style={{
                                        width: '100%',
                                        maxWidth: '100%',
                                        minWidth: 0,
                                        fontFamily: 'Consolas, Monaco, monospace',
                                        fontSize: '12px',
                                        padding: '6px 8px',
                                        border: '1px solid var(--light-400)',
                                        borderRadius: '3px',
                                        resize: 'vertical',
                                        boxSizing: 'border-box',
                                        lineHeight: '1.4',
                                        display: 'block'
                                    }}
                                />
                                <div style={styles.helpText}>
                                    {t('use')} <code>{'{FIELDNAME}'}</code> {t('forAttributesAnd')} <code>{'{expression/name}'}</code> {t('forArcadeResults')}
                                </div>
                            </div>

                            {/* Arcade expressions sub-section */}
                            <div style={{ borderTop: '1px solid var(--light-400)', paddingTop: '10px', marginTop: '6px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px', minWidth: 0 }}>
                                    <label style={{ ...styles.inputLabel, margin: 0, flex: 1, minWidth: 0 }}>{t('arcadeExpressions')}</label>
                                    <Button size="sm" type="tertiary" onClick={() => addOverrideExpression(idx)}>
                                        <PlusOutlined /> {t('add')}
                                    </Button>
                                </div>

                                {(override.expressionInfos || []).length === 0 ? (
                                    <div style={styles.helpText}>{t('noExpressionsDefinedAddOneTo')} <code>{'{expression/<name>}'}</code>.</div>
                                ) : (
                                    (override.expressionInfos || []).map((expr, eIdx) => (
                                        <div
                                            key={eIdx}
                                            style={{
                                                border: '1px solid var(--light-400)',
                                                borderRadius: '3px',
                                                padding: '8px',
                                                marginBottom: '8px',
                                                background: 'var(--white)',
                                                boxSizing: 'border-box',
                                                maxWidth: '100%',
                                                minWidth: 0,
                                                overflow: 'hidden'
                                            }}
                                        >
                                            {/* Header row: expression name + remove button */}
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px', minWidth: 0 }}>
                                                <span
                                                    style={{
                                                        flex: 1,
                                                        minWidth: 0,
                                                        fontSize: '12px',
                                                        fontWeight: 600,
                                                        color: 'var(--dark-700)',
                                                        whiteSpace: 'nowrap',
                                                        overflow: 'hidden',
                                                        textOverflow: 'ellipsis'
                                                    }}
                                                    title={expr.name || t('expressionEIdx', { eIdx: eIdx + 1 })}
                                                >
                                                    {t('expression')} <code>{expr.name || `expr${eIdx + 1}`}</code>
                                                </span>
                                                <Tooltip title={t('removeExpression')} placement="top">
                                                    <Button size="sm" type="tertiary" onClick={() => removeOverrideExpression(idx, eIdx)} aria-label={t('removeExpression')}>
                                                        <TrashOutlined />
                                                    </Button>
                                                </Tooltip>
                                            </div>

                                            {/* All meta fields stacked vertically — fits a narrow panel cleanly */}
                                            <div style={{ ...styles.inputContainer, marginBottom: '8px' }}>
                                                <label style={styles.inputLabel}>{t('name')}</label>
                                                <TextInput
                                                    size="sm"
                                                    value={expr.name || ''}
                                                    placeholder="myValue"
                                                    onChange={(e) => updateOverrideExpression(idx, eIdx, { name: e.target.value })}
                                                    style={{ width: '100%' }}
                                                />
                                            </div>
                                            <div style={{ ...styles.inputContainer, marginBottom: '8px' }}>
                                                <label style={styles.inputLabel}>{t('titleOptional')}</label>
                                                <TextInput
                                                    size="sm"
                                                    value={expr.title || ''}
                                                    placeholder={t('friendlyLabel')}
                                                    onChange={(e) => updateOverrideExpression(idx, eIdx, { title: e.target.value })}
                                                    style={{ width: '100%' }}
                                                />
                                            </div>
                                            <div style={{ ...styles.inputContainer, marginBottom: '8px' }}>
                                                <label style={styles.inputLabel}>{t('returnType')}</label>
                                                <Select
                                                    size="sm"
                                                    value={expr.returnType || 'string'}
                                                    onChange={(e: any) => updateOverrideExpression(idx, eIdx, { returnType: e.target.value })}
                                                    style={{ width: '100%' }}
                                                >
                                                    <Option value="string">{t('string')}</Option>
                                                    <Option value="number">{t('number')}</Option>
                                                    <Option value="date">{t('date')}</Option>
                                                    <Option value="boolean">{t('boolean')}</Option>
                                                </Select>
                                            </div>
                                            <div style={styles.inputContainer}>
                                                <label style={styles.inputLabel}>{t('expression2')}</label>
                                                <textarea
                                                    value={expr.expression || ''}
                                                    onChange={(e) => updateOverrideExpression(idx, eIdx, { expression: e.target.value })}
                                                    rows={5}
                                                    spellCheck={false}
                                                    placeholder="// Arcade: $feature is available&#10;return $feature.OBJECTID;"
                                                    style={{
                                                        width: '100%',
                                                        maxWidth: '100%',
                                                        minWidth: 0,
                                                        fontFamily: 'Consolas, Monaco, monospace',
                                                        fontSize: '12px',
                                                        padding: '6px 8px',
                                                        border: '1px solid var(--light-400)',
                                                        borderRadius: '3px',
                                                        resize: 'vertical',
                                                        boxSizing: 'border-box',
                                                        lineHeight: '1.4',
                                                        display: 'block'
                                                    }}
                                                />
                                            </div>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>
                    ))}

                    <SettingRow>
                        <Button onClick={addPopupOverride} type="primary" size="sm">
                            <PlusOutlined /> {t('addPopupOverride')}
                        </Button>
                    </SettingRow>

                    {((config.popupOverrides as any) || []).length === 0 && (
                        <SettingRow>
                            <div style={styles.helpText}>
                                {t('noOverridesYetTheDefaultAttribute')}
                            </div>
                        </SettingRow>
                    )}
                </SettingSection>
            )}

            {/* Coordinate System - Only show if copyCoordinates is enabled */}
            {enabledActions.copyCoordinates && (
                <SettingSection title={t('copyCoordinatesSettings')}>
                    <SettingRow>
                        <div style={styles.sectionDescription}>
                            {t('configureTheCoordinateSystemAndFormat')}
                        </div>
                    </SettingRow>

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('coordinateSystem')}</label>
                            <div role="radiogroup" style={styles.radioGroup}>
                                <label style={styles.radioLabel}>
                                    <Radio
                                        name="copy-coord-system"
                                        value="map"
                                        checked={copySettings.coordinateSystem === 'map' || !copySettings.coordinateSystem}
                                        onChange={() => updateCopySetting('coordinateSystem', 'map')}
                                    />
                                    {t('useMapSNativeCoordinateSystem')}
                                </label>
                                <label style={styles.radioLabel}>
                                    <Radio
                                        name="copy-coord-system"
                                        value="webMercator"
                                        checked={copySettings.coordinateSystem === 'webMercator'}
                                        onChange={() => updateCopySetting('coordinateSystem', 'webMercator')}
                                    />
                                    {t('latLonWgs84')}
                                </label>
                                <label style={styles.radioLabel}>
                                    <Radio
                                        name="copy-coord-system"
                                        value="custom"
                                        checked={copySettings.coordinateSystem === 'custom'}
                                        onChange={() => updateCopySetting('coordinateSystem', 'custom')}
                                    />
                                    {t('customCoordinateSystem')}
                                </label>
                            </div>
                        </div>
                    </SettingRow>

                    {copySettings.coordinateSystem === 'custom' && (
                        <SettingRow>
                            <div style={styles.inputContainer}>
                                <label style={styles.inputLabel}>{t('customWkid')}</label>
                                <NumericInput
                                    value={copySettings.customWkid || ''}
                                    onChange={(value) => updateCopySetting('customWkid', value)}
                                    placeholder="e.g. 3857, 4326, 2154"
                                    size="sm"
                                />
                                <div style={styles.helpText}>
                                    {t('enterTheWkidWellKnownId')}
                                </div>
                            </div>
                        </SettingRow>
                    )}

                    {copySettings.coordinateSystem === 'webMercator' && (
                        <SettingRow>
                            <div style={styles.settingsGrid}>
                                <div style={styles.inputContainer}>
                                    <label style={styles.inputLabel}>{t('latLonFormat')}</label>
                                    <div role="radiogroup" style={styles.radioGroup}>
                                        <label style={styles.radioLabel}>
                                            <Radio
                                                name="copy-coord-format"
                                                value="decimal"
                                                checked={copySettings.coordinateFormat === 'decimal' || !copySettings.coordinateFormat}
                                                onChange={() => updateCopySetting('coordinateFormat', 'decimal')}
                                            />
                                            {t('decimalDegrees')}
                                        </label>
                                        <label style={styles.radioLabel}>
                                            <Radio
                                                name="copy-coord-format"
                                                value="dms"
                                                checked={copySettings.coordinateFormat === 'dms'}
                                                onChange={() => updateCopySetting('coordinateFormat', 'dms')}
                                            />
                                            {t('degreesMinutesSeconds')}
                                        </label>
                                    </div>
                                </div>
                                <div style={styles.inputContainer}>
                                    <label style={styles.inputLabel}>{t('decimalPlaces')}</label>
                                    <NumericInput
                                        value={copySettings.decimalPlaces || 6}
                                        onChange={(value) => updateCopySetting('decimalPlaces', value)}
                                        min={0}
                                        max={10}
                                        size="sm"
                                        disabled={copySettings.coordinateFormat === 'dms'}
                                    />
                                </div>
                            </div>
                        </SettingRow>
                    )}

                    {(copySettings.coordinateSystem === 'map' || copySettings.coordinateSystem === 'custom' || !copySettings.coordinateSystem) && (
                        <SettingRow>
                            <div style={styles.inputContainer}>
                                <label style={styles.inputLabel}>{t('decimalPlaces')}</label>
                                <NumericInput
                                    value={copySettings.decimalPlaces || 2}
                                    onChange={(value) => updateCopySetting('decimalPlaces', value)}
                                    min={0}
                                    max={10}
                                    size="sm"
                                />
                            </div>
                        </SettingRow>
                    )}

                    {/* Imported coordinate systems: .prj file or pasted WKT */}
                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <label style={styles.inputLabel}>{t('crsHeading')}</label>
                            <div style={styles.helpText}>{t('crsDescription')}</div>
                        </div>
                    </SettingRow>

                    {importedSystems.map((sys, index) => {
                        const info = parseWktInfo(sys.wkt);
                        const idBase = `rc-crs-${sys.id}`;
                        return (
                            <SettingRow key={sys.id}>
                                <div style={styles.featureLayerContainer}>
                                    <div style={styles.featureLayerHeader}>
                                        <div style={styles.featureLayerTitle}>
                                            {sys.label || info.name || t('crsDefaultLabel')}
                                        </div>
                                        <Button
                                            type="tertiary"
                                            size="sm"
                                            icon
                                            onClick={() => removeImportedSystem(index)}
                                            style={styles.removeButton}
                                            title={t('crsRemove')}
                                            aria-label={t('crsRemove')}
                                        >
                                            <TrashOutlined />
                                        </Button>
                                    </div>
                                    <div style={styles.featureLayerContent}>
                                        <div style={styles.fieldRow}>
                                            <label style={styles.inputLabel} htmlFor={`${idBase}-label`}>{t('crsMenuLabel')}</label>
                                            <TextInput
                                                id={`${idBase}-label`}
                                                size="sm"
                                                value={sys.label || ''}
                                                placeholder={info.name}
                                                onChange={(e: React.ChangeEvent<HTMLInputElement>) => updateImportedSystem(index, { label: e.target.value })}
                                            />
                                            <div style={styles.helpText}>{t('crsMenuLabelHelp')}</div>
                                        </div>
                                        <div style={styles.fieldRow}>
                                            <div style={styles.helpText}>
                                                {info.valid
                                                    ? t('crsSummary', {
                                                        name: info.name || '?',
                                                        kind: info.projected ? t('crsKindProjected') : t('crsKindGeographic'),
                                                        unit: info.unit || '?'
                                                    })
                                                    : t('crsErrorNotWkt')}
                                            </div>
                                        </div>
                                        <div style={styles.settingsGrid}>
                                            <div style={styles.inputContainer}>
                                                <label style={styles.inputLabel} htmlFor={`${idBase}-order`}>{t('crsAxisOrder')}</label>
                                                <Select
                                                    id={`${idBase}-order`}
                                                    size="sm"
                                                    value={sys.axisOrder === 'ne' ? 'ne' : 'en'}
                                                    onChange={(e: any) => updateImportedSystem(index, { axisOrder: e.target.value === 'ne' ? 'ne' : 'en' })}
                                                >
                                                    <Option value="en">{info.projected ? t('crsOrderEN') : t('crsOrderLonLat')}</Option>
                                                    <Option value="ne">{info.projected ? t('crsOrderNE') : t('crsOrderLatLon')}</Option>
                                                </Select>
                                            </div>
                                            <div style={styles.inputContainer}>
                                                <label style={styles.inputLabel} htmlFor={`${idBase}-dp`}>{t('decimalPlaces')}</label>
                                                <NumericInput
                                                    id={`${idBase}-dp`}
                                                    value={typeof sys.decimalPlaces === 'number' ? sys.decimalPlaces : (info.projected ? 2 : 6)}
                                                    onChange={(value) => updateImportedSystem(index, { decimalPlaces: typeof value === 'number' && value >= 0 ? value : 0 })}
                                                    min={0}
                                                    max={10}
                                                    size="sm"
                                                />
                                            </div>
                                        </div>
                                        <div style={styles.fieldRow}>
                                            <label style={styles.radioLabel}>
                                                <Switch
                                                    checked={sys.showInMainMenu === true}
                                                    onChange={(e: any) => updateImportedSystem(index, { showInMainMenu: !!e.target.checked })}
                                                />
                                                {t('crsShowInMainMenu')}
                                            </label>
                                            <div style={styles.helpText}>{t('crsShowInMainMenuHelp')}</div>
                                        </div>
                                    </div>
                                </div>
                            </SettingRow>
                        );
                    })}

                    <SettingRow>
                        <div style={styles.inputContainer}>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                                <Button size="sm" type="primary" onClick={() => crsFileInputRef.current?.click()}>
                                    <PlusOutlined /> {t('crsImportFile')}
                                </Button>
                                <Button
                                    size="sm"
                                    type="tertiary"
                                    aria-expanded={crsPasteOpen}
                                    onClick={() => { setCrsPasteOpen(!crsPasteOpen); setCrsError(null); }}
                                >
                                    {t('crsPasteToggle')}
                                </Button>
                                <input
                                    ref={crsFileInputRef}
                                    type="file"
                                    accept=".prj,.wkt,.txt,text/plain"
                                    onChange={handleCrsFile}
                                    style={{ display: 'none' }}
                                    aria-hidden="true"
                                    tabIndex={-1}
                                />
                            </div>
                            {crsPasteOpen && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px' }}>
                                    <TextArea
                                        aria-label={t('crsPasteLabel')}
                                        placeholder={'PROJCS["...",GEOGCS["..."],PROJECTION["..."],...,UNIT["Foot",0.3048]]'}
                                        value={crsPasteText}
                                        onChange={(e: any) => { setCrsPasteText(e.target.value); setCrsError(null); }}
                                        style={{ minHeight: '90px', fontFamily: 'ui-monospace, Consolas, monospace', fontSize: '11px' }}
                                    />
                                    <div>
                                        <Button
                                            size="sm"
                                            type="primary"
                                            disabled={!crsPasteText.trim()}
                                            onClick={() => { if (addImportedSystem(crsPasteText)) { setCrsPasteText(''); setCrsPasteOpen(false); } }}
                                        >
                                            {t('crsPasteAdd')}
                                        </Button>
                                    </div>
                                </div>
                            )}
                            {crsError && (
                                <Alert type="error" text={crsError} closable onClose={() => setCrsError(null)} style={{ width: '100%', marginTop: '8px' }} />
                            )}
                            <div style={styles.helpText}>{t('crsDatumNote')}</div>
                        </div>
                    </SettingRow>
                </SettingSection>
            )}

            {/* Measurement Settings - Only show if measurement actions are enabled */}
            {isMeasurementEnabled && (
                <SettingSection title={t('measurementSettings')}>
                    <SettingRow>
                        <div style={styles.sectionDescription}>
                            {t('configureMeasurementUnitsAndDisplayOptions')}
                        </div>
                    </SettingRow>
                    <SettingRow>
                        <div style={styles.measurementContainer}>
                            <div style={styles.measurementLabel}>{t('defaultUnits')}</div>
                            <div role="radiogroup" style={styles.measurementRadioGroup}>
                                {unitOptions.map(unit => (
                                    <label key={unit} style={styles.radioLabel}>
                                        <Radio
                                            name="default-units"
                                            value={unit}
                                            checked={measurementSettings.defaultUnits === unit}
                                            onChange={() => updateMeasurementSetting('defaultUnits', unit)}
                                        />
                                        {unit.charAt(0).toUpperCase() + unit.slice(1)}
                                    </label>
                                ))}
                            </div>
                        </div>
                    </SettingRow>
                    <SettingRow style={{ marginTop: '20px' }}>
                        <div style={styles.measurementContainer}>
                            <div style={styles.measurementLabel}>{t('unitDisplay')}</div>

                            <div role="radiogroup" style={styles.measurementRadioGroup}>
                                <label style={styles.radioLabel}>
                                    <Radio
                                        name="unit-display"
                                        value="single"
                                        checked={measurementSettings.unitDisplay === 'single' || !measurementSettings.unitDisplay}
                                        onChange={() => updateMeasurementSetting('unitDisplay', 'single')}
                                    />
                                    {t('singleUnitOnly')}
                                </label>
                                <label style={styles.radioLabel}>
                                    <Radio
                                        name="unit-display"
                                        value="both"
                                        checked={measurementSettings.unitDisplay === 'both'}
                                        onChange={() => updateMeasurementSetting('unitDisplay', 'both')}
                                    />
                                    {t('showBothUnits')}
                                </label>
                            </div>
                        </div>
                    </SettingRow>
                </SettingSection>
            )}

            {/* Mobile Long Press Settings - controls touch long-press
                behavior for phones and tablets. The long-press opens the
                same context menu that right-click opens on desktop. */}
            {/* Context Menu presentation options */}
            <SettingSection title={t('contextMenu')}>
                <SettingRow>
                    <div style={styles.sectionDescription}>
                        {t('presentationOptionsForTheRightClick')}
                    </div>
                </SettingRow>
                <SettingRow label={t('showAddressInMenuHeader')}>
                    <Switch
                        checked={menuSettings.showAddress !== false}
                        onChange={(e) => updateMenuSetting('showAddress', e.target.checked)}
                    />
                </SettingRow>
                <SettingRow>
                    <div style={{ ...styles.sectionDescription, fontSize: '11px', fontStyle: 'italic' }}>
                        {t('reverseGeocodesTheClickedPointUsing')}
                    </div>
                </SettingRow>
                <SettingRow label={t('showNumberHotkeys19')}>
                    <Switch
                        checked={menuSettings.showHotkeys !== false}
                        onChange={(e) => updateMenuSetting('showHotkeys', e.target.checked)}
                    />
                </SettingRow>
                <SettingRow label={t('offerAdditionalCoordinateFormats')}>
                    <Switch
                        checked={menuSettings.showCoordinateFormats !== false}
                        onChange={(e) => updateMenuSetting('showCoordinateFormats', e.target.checked)}
                    />
                </SettingRow>
                <SettingRow>
                    <div style={{ ...styles.sectionDescription, fontSize: '11px', fontStyle: 'italic' }}>
                        {t('addsAMoreCoordinateFormatsEntry')}
                    </div>
                </SettingRow>
            </SettingSection>

            <SettingSection title={t('elevationTitle')}>
                <SettingRow>
                    <div style={styles.sectionDescription}>
                        {t('elevationDescription')}
                    </div>
                </SettingRow>
                <SettingRow label={t('elevationEnabled')}>
                    <Switch
                        checked={config.elevation?.enabled === true}
                        aria-label={t('elevationEnabled')}
                        onChange={(e) => updateElevation('enabled', e.target.checked)}
                    />
                </SettingRow>
                {config.elevation?.enabled === true && (() => {
                    const check = checkElevationUrl(config.elevation?.url);
                    const noteId = `${(props as any).id}-elevation-url-note`;
                    return (
                        <React.Fragment>
                            <SettingRow flow="wrap" label={t('elevationUrl')}>
                                <TextInput
                                    style={{ width: '100%' }}
                                    aria-label={t('elevationUrl')}
                                    aria-describedby={noteId}
                                    aria-invalid={!check.ok}
                                    placeholder="https://.../ImageServer"
                                    value={config.elevation?.url || ''}
                                    onChange={(e) => updateElevation('url', String(e.target.value || '').trim())}
                                />
                            </SettingRow>
                            <SettingRow>
                                <div
                                    id={noteId}
                                    role={check.ok ? undefined : 'alert'}
                                    style={{ ...styles.sectionDescription, fontSize: '11px', fontStyle: check.ok ? 'italic' : 'normal', color: check.ok ? undefined : 'var(--sys-color-error-main, #d83020)' }}
                                >
                                    {check.ok === false
                                        ? t(check.reason === 'notHttps' ? 'elevationUrlNotHttps' : 'elevationUrlNotImageService')
                                        : t(check.world ? 'elevationUrlWorld' : 'elevationUrlOk')}
                                </div>
                            </SettingRow>
                            <SettingRow flow="wrap" label={t('elevationUnits')}>
                                <Select
                                    size="sm"
                                    aria-label={t('elevationUnits')}
                                    value={config.elevation?.units === 'meters' || config.elevation?.units === 'both' ? config.elevation.units : 'feet'}
                                    onChange={(e: any) => updateElevation('units', e.target.value)}
                                >
                                    <Option value="feet">{t('elevationUnitsFeet')}</Option>
                                    <Option value="meters">{t('elevationUnitsMeters')}</Option>
                                    <Option value="both">{t('elevationUnitsBoth')}</Option>
                                </Select>
                            </SettingRow>
                            <SettingRow flow="wrap" label={t('elevationFormats')}>
                                <div role="group" aria-label={t('elevationFormats')} style={{ display: 'flex', flexDirection: 'column', gap: '6px', width: '100%' }}>
                                    {ELEVATION_FORMAT_KEYS.map(k => {
                                        const on = elevationFormatKeys(config.elevation as any);
                                        const names: { [key: string]: string } = {
                                            ft: t('elevationUnitsFeet'), m: t('elevationUnitsMeters'), ftin: t('elevationFormatFeetInches'),
                                            both: t('elevationUnitsBoth'), xyz: t('elevationFormatWithCoordinates')
                                        };
                                        return (
                                            <label key={k} style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: 0, cursor: 'pointer' }}>
                                                <Checkbox
                                                    checked={on.indexOf(k) >= 0}
                                                    onChange={(e) => {
                                                        const next = ELEVATION_FORMAT_KEYS.filter(x => (x === k ? e.target.checked : on.indexOf(x) >= 0));
                                                        updateElevation('formats', next);
                                                    }}
                                                />
                                                <span>{names[k]}</span>
                                            </label>
                                        );
                                    })}
                                </div>
                            </SettingRow>
                            <SettingRow>
                                <div style={{ ...styles.sectionDescription, fontSize: '11px', fontStyle: 'italic' }}>
                                    {t('elevationFormatsNote')}
                                </div>
                            </SettingRow>
                            <SettingRow>
                                <div style={{ ...styles.sectionDescription, fontSize: '11px', fontStyle: 'italic' }}>
                                    {t('elevationNote')}
                                </div>
                            </SettingRow>
                        </React.Fragment>
                    );
                })()}
            </SettingSection>

            <SettingSection title={t('dataActionsTitle')}>
                <SettingRow>
                    <div style={styles.sectionDescription}>
                        {t('dataActionsDescription')}
                    </div>
                </SettingRow>
                <SettingRow label={t('dataActionsEnabled')}>
                    <Switch
                        checked={config.dataActions?.enabled === true}
                        aria-label={t('dataActionsEnabled')}
                        onChange={(e) => updateDataActions('enabled', e.target.checked)}
                    />
                </SettingRow>
                {config.dataActions?.enabled === true && (
                    <SettingRow flow="wrap" label={t('dataActionsMaxRows')}>
                        <NumericInput
                            size="sm"
                            min={1}
                            max={20}
                            precision={0}
                            aria-label={t('dataActionsMaxRows')}
                            value={Number(config.dataActions?.maxRows) > 0 ? Number(config.dataActions?.maxRows) : 6}
                            onChange={(v) => updateDataActions('maxRows', Math.min(20, Math.max(1, Math.round(Number(v) || 6))))}
                        />
                    </SettingRow>
                )}
                {config.dataActions?.enabled === true && (
                    <SettingRow>
                        <div style={{ ...styles.sectionDescription, fontSize: '11px', fontStyle: 'italic' }}>
                            {t('dataActionsNote')}
                        </div>
                    </SettingRow>
                )}
            </SettingSection>

            <SettingSection title={t('mobileLongPress')}>
                <SettingRow>
                    <div style={styles.sectionDescription}>
                        {t('onTouchDevicesPhonesAndTablets')}
                    </div>
                </SettingRow>
                <SettingRow label={t('enableLongPressOnTouchDevices')}>
                    <Switch
                        checked={longPressSettings.enabled !== false}
                        onChange={(e) => updateLongPressSetting('enabled', e.target.checked)}
                    />
                </SettingRow>
                <SettingRow label={t('holdDurationMs')}>
                    <NumericInput
                        value={longPressSettings.durationMs}
                        min={200}
                        max={2000}
                        step={50}
                        onChange={(value) => {
                            // NumericInput emits the new number directly.
                            // Reject empty or non-numeric inputs (which arrive
                            // as undefined) so we don't blow away the default.
                            if (typeof value === 'number' && value >= 200 && value <= 2000) {
                                updateLongPressSetting('durationMs', value);
                            }
                        }}
                        disabled={longPressSettings.enabled === false}
                    />
                </SettingRow>
                <SettingRow label={t('movementThresholdPx')}>
                    <NumericInput
                        value={longPressSettings.moveThresholdPx}
                        min={3}
                        max={40}
                        step={1}
                        onChange={(value) => {
                            if (typeof value === 'number' && value >= 3 && value <= 40) {
                                updateLongPressSetting('moveThresholdPx', value);
                            }
                        }}
                        disabled={longPressSettings.enabled === false}
                    />
                </SettingRow>
                <SettingRow>
                    <div style={{ ...styles.sectionDescription, fontSize: '11px', fontStyle: 'italic' }}>
                        {t('ifTheFingerMovesMoreThan')}
                    </div>
                </SettingRow>
            </SettingSection>
            <SettingSection title={t('help')}>
              <SettingRow tag='label' label={t('showHelpGuide')}>
                <Switch
                  checked={props.config?.showHelp !== false}
                  onChange={(evt) => { props.onSettingChange({ id: (props as any).id, config: (props.config as any).set('showHelp', evt.target.checked) }) }}
                  aria-label={t('showTheQuestionMarkButtonThat')}
                />
              </SettingRow>
            </SettingSection>
        </div>
    );
};

export default Setting;