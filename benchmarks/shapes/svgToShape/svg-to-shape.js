// tools/svg-to-shape.js
// Node script that:
//  - reads an SVG file,
//  - extracts the first path's `d`,
//  - samples N points evenly along its length,
//  - normalizes them into [0,1] bounding box,
//  - outputs a JS object { vertices: [...], cornerRadii: [...] }.

const fs = require('fs');
const path = require('path');
const { parse } = require('svgson');
const { svgPathProperties } = require('svg-path-properties');

function samplePathD(d, pointCount) {
  const props = new svgPathProperties(d);
  const length = props.getTotalLength();
  const step = length / pointCount;
  const pts = [];
  for (let i = 0; i < pointCount; i++) {
    const p = props.getPointAtLength(i * step);
    pts.push({ x: p.x, y: p.y });
  }
  return pts;
}

function normalizePoints(points) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const width = maxX - minX || 1;
  const height = maxY - minY || 1;
  const scale = Math.max(width, height);
  // center and scale into [0,1] square preserving aspect ratio
  const cx = minX + width / 2;
  const cy = minY + height / 2;
  return points.map(p => {
    return {
      x: (p.x - cx) / scale + 0.5,
      y: (p.y - cy) / scale + 0.5
    };
  });
}

async function svgToShape(svgFile, pointCount = 60, defaultRounding = 0.08) {
  const txt = fs.readFileSync(svgFile, 'utf8');
  const root = await parse(txt);
  // find first <path> or <polygon>/<polyline>
  let d = null;
  function findPath(node) {
    if (d) return;
    if (node.name === 'path' && node.attributes && node.attributes.d) {
      d = node.attributes.d;
      return;
    }
    if ((node.name === 'polygon' || node.name === 'polyline') && node.attributes && node.attributes.points) {
      // convert points attribute to path
      const pts = node.attributes.points.trim().split(/\s+|,/).map(Number);
      let pd = `M ${pts[0]} ${pts[1]}`;
      for (let i = 2; i < pts.length; i += 2) pd += ` L ${pts[i]} ${pts[i+1]}`;
      pd += ' Z';
      d = pd;
      return;
    }
    if (node.children) {
      for (const c of node.children) findPath(c);
    }
  }
  findPath(root);
  if (!d) throw new Error('No path/polygon found in ' + svgFile);
  const sampled = samplePathD(d, pointCount);
  const normalized = normalizePoints(sampled);
  const vertices = [];
  for (const p of normalized) {
    vertices.push(p.x, p.y);
  }
  const cornerRadii = new Array(pointCount).fill(defaultRounding);
  return { vertices, cornerRadii };
}

if (require.main === module) {
  (async () => {
    const inputPath = process.argv[2];
    const outPath = process.argv[3];
    const count = parseInt(process.argv[4] || '60', 10);
    if (!inputPath) {
      console.error('Usage: node svg-to-shape.js input.svg|inputDir [outDir] [pointCount]');
      process.exit(2);
    }

    const inputStats = fs.statSync(inputPath);
    const files = inputStats.isDirectory()
      ? fs.readdirSync(inputPath).filter((file) => file.toLowerCase().endsWith('.svg'))
      : [path.basename(inputPath)];
    const baseDir = inputStats.isDirectory() ? inputPath : path.dirname(inputPath);
    const destDir = outPath ? outPath : baseDir;

    if (!fs.existsSync(destDir)) {
      fs.mkdirSync(destDir, { recursive: true });
    }

    try {
      for (const file of files) {
        const source = inputStats.isDirectory() ? path.join(baseDir, file) : inputPath;
        const outputName = path.basename(file, '.svg') + '.shape.json';
        const outputFile = path.join(destDir, outputName);
        const shape = await svgToShape(source, count);
        fs.writeFileSync(outputFile, JSON.stringify(shape, null, 2));
        console.log('Wrote', outputFile);
      }
    } catch (e) {
      console.error(e);
      process.exit(1);
    }
  })();
}
