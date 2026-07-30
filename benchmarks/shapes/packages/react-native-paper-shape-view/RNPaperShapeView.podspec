require 'json'

package = JSON.parse(File.read(File.join(__dir__, 'package.json')))

Pod::Spec.new do |s|
  s.name              = 'RNPaperShapeView'
  s.version           = package['version']
  s.summary           = package['description']
  s.license            = 'MIT'
  s.homepage          = 'https://github.com/callstack/react-native-paper'
  s.authors           = 'react-native-paper contributors'
  s.source            = { :git => 'https://github.com/callstack/react-native-paper.git' }
  s.source_files      = 'ios/**/*.{h,m,mm,swift}', 'common/cpp/*.{h,cpp}'
  s.requires_arc      = true
  s.platforms         = { :ios => '15.1' }
  # `common/cpp/ShapeGeometry.{h,cpp}` is a dependency-free port of `src/shared/geometry.ts`
  # shared with Android's JNI build (see android/CMakeLists.txt) — no RN/JSI headers, just math.
  s.pod_target_xcconfig = { 'HEADER_SEARCH_PATHS' => '"$(PODS_TARGET_SRCROOT)/common/cpp"' }

  # Fabric-only prototype — this benchmark app runs RN 0.85.3, which has no legacy-architecture
  # interop to fall back to, so there is no non-Fabric branch here (contrast with RNSVG.podspec,
  # which still supports older RN versions where Fabric was optional).
  install_modules_dependencies(s)
end
