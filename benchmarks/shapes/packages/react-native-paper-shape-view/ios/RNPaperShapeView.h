#import <React/RCTViewComponentView.h>

NS_ASSUME_NONNULL_BEGIN

/**
 * Fabric native component rendering a closed cubic-Bezier ring via `CAShapeLayer`/`CGPath` —
 * iOS's own vector-drawing stack, used instead of bundling Skia or react-native-svg. See
 * RNPaperShapeView.mm for the prop-handling/path-caching implementation.
 */
@interface RNPaperShapeView : RCTViewComponentView
@end

NS_ASSUME_NONNULL_END
