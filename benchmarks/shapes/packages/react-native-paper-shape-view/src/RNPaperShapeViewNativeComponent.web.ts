import { createElement } from 'react';
import { View } from 'react-native';

import type { NativeProps } from './RNPaperShapeViewNativeComponent';

/**
 * Web has no Fabric renderer to codegen against — `custom-v2` is native-only (see README.md /
 * RESULTS.md). This `.web.ts` sibling exists purely so Metro's platform-extension resolver picks
 * it over `RNPaperShapeViewNativeComponent.ts` when bundling for web, since that file's
 * `codegenNativeComponent` import (a react-native internal) is unconditionally unbundlable on web
 * — without this, the whole app fails to bundle for web the moment anything statically imports
 * `react-native-paper-shape-view` (e.g. the FAB/loading demo screens, which aren't gated by
 * `Platform.OS`). Renders an inert `View` ignoring the shape/morph props — there is no real web
 * rendering of `custom-v2` shapes, unlike `custom` v1's actual Canvas2D fallback
 * (`ShapeScreenCustom.web.tsx`).
 *
 * Kept `.web.ts` (not `.tsx`, no JSX) deliberately matching the original file's `.ts` extension —
 * Metro's platform-extension resolver appears to check the platform-specific candidate for one
 * extension at a time (`name.web.ts`, then plain `name.ts`) rather than exhausting every
 * platform-specific candidate across all extensions before falling back — a `.web.tsx` sibling
 * here was silently skipped in favor of the plain `.ts` file, since `.ts` sorts before `.tsx` in
 * Metro's `sourceExts` and a same-extension match was found there first.
 */
export default function RNPaperShapeView({ style, color }: NativeProps) {
  return createElement(View, {
    style: [style, color != null && { backgroundColor: color }],
  });
}
