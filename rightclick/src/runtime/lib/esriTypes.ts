// Type names for the Maps SDK objects the widget handles. Maps SDK 5.x
// deprecates the global `__esri` types; this widget builds against the
// Experience Builder editor shims, where every 'esri/*' module is typed as
// `any`, so these are plain aliases. Swap them for `import type` from the
// modules if the widget ever builds against the real @arcgis/core types.
export type EsriPoint = any
export type EsriMapView = any
export type EsriGeometry = any
export type EsriPolyline = any
export type EsriSpatialReference = any
export type EsriGraphic = any
export type EsriWatchHandle = { remove: () => void }
