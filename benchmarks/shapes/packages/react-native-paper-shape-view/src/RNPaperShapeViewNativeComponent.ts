import type { ViewProps, ColorValue } from 'react-native';

import type {
  Float,
  Int32,
  WithDefault,
} from 'react-native/Libraries/Types/CodegenTypes';
import codegenNativeComponent from 'react-native/Libraries/Utilities/codegenNativeComponent';

/**
 * Native prop contract for the "custom" shape renderer. Path data uses the same flat
 * cubic-control-point encoding as `geometry.ts`'s `roundedPolygonCubics` (8 numbers per cubic:
 * x0,y0,c1x,c1y,c2x,c2y,x1,y1) so the JS side can hand it straight to native without reshaping.
 *
 * Static mode: `pathData` only, built/cached natively once.
 * Morph mode: `fromPathData`/`toPathData` are the two (already equal-point-count) endpoints,
 * cached once each; `progress` is written every frame by a Reanimated UI-thread worklet, and
 * native rebuilds the interpolated path from the cached endpoints on each update — mirroring how
 * the Skia variant's `useDerivedValue` and the SVG variant's `useAnimatedProps` drive their own
 * per-frame morphing, so frame-rate numbers stay comparable across all three variants.
 */
export interface NativeProps extends ViewProps {
  pathData?: ReadonlyArray<Float>;
  fromPathData?: ReadonlyArray<Float>;
  toPathData?: ReadonlyArray<Float>;
  progress?: WithDefault<Float, 0>;
  color?: ColorValue;

  // v2 ("custom-v2") prop contract: JS hands over raw vertices/radii instead of pre-built cubic
  // arrays, and native does the corner rounding + resampling + interpolation. `shapeId` is a
  // stable cache key JS already knows (e.g. "simple@48") — native never hashes arrays to derive
  // one, which is what `pathData`/`fromPathData`/`toPathData` above still do. Existing props are
  // untouched so `custom` stays bit-identical.
  shapeId?: string;
  vertices?: ReadonlyArray<Float>;
  cornerRadii?: ReadonlyArray<Float>;
  shapeSize?: Float;
  morphToShapeId?: string;
  morphToVertices?: ReadonlyArray<Float>;
  morphToCornerRadii?: ReadonlyArray<Float>;
  morphPointCount?: WithDefault<Int32, 32>;
  // 0 = externally driven by `progress` (gesture-driven interpolation); >0 = native-driven
  // (CABasicAnimation on iOS, ValueAnimator on Android).
  morphDurationMs?: WithDefault<Int32, 900>;
}

// No `interfaceOnly: true` here — that option is for props-schema-only "virtual" components that
// a parent's native code renders on its behalf (that's how react-native-svg's own <Path>/<Circle>
// etc. work: they get Props/EventEmitters generated but deliberately no ShadowNode/
// ComponentDescriptor, since RNSVGSvgView's native code draws them, not Fabric itself). This
// component is a real standalone Fabric view (like @shopify/react-native-skia's own
// `SkiaPictureView`, which also omits this option) with its own native View/CAShapeLayer, so it
// needs codegen to generate a full ComponentDescriptor + ShadowNode — passing `interfaceOnly` here
// silently drops that generation and produces an empty `ComponentDescriptors.h` with no
// `RNPaperShapeViewComponentDescriptor` symbol, which is what broke the iOS build.
export default codegenNativeComponent<NativeProps>('RNPaperShapeView');
