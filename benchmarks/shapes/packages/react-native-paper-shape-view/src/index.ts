export { ShapeView, PROGRESS_VIA_REACT_STATE } from './ShapeView';
export type { Shape, ShapeViewProps } from './ShapeView';

// Raw Fabric component. `ShapeView` above is the API to use; this is exported for the benchmark's
// `custom` (v1) variant, which drives the pre-built-cubics prop contract directly.
export { default as RNPaperShapeView } from './RNPaperShapeViewNativeComponent';
export type { NativeProps as RNPaperShapeViewProps } from './RNPaperShapeViewNativeComponent';
