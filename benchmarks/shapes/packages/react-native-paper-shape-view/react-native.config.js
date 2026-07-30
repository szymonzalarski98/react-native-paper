module.exports = {
  dependency: {
    platforms: {
      android: {
        sourceDir: './android',
        packageImportPath:
          'import com.paper.shapeview.RNPaperShapeViewPackage;',
        packageInstance: 'new RNPaperShapeViewPackage()',
      },
      ios: {
        podspecPath: './RNPaperShapeView.podspec',
      },
    },
  },
};
