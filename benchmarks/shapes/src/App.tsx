import React, { useCallback, useRef, useState } from 'react';
import {
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

import * as Clipboard from 'expo-clipboard';
import { StatusBar } from 'expo-status-bar';

import {
  SHAPE_COUNTS,
  type ShapeCount,
  type ShapeScenarioName,
} from './shared/geometry';
import { summarizeFrameDeltas } from './shared/metrics/frame';
import { delayForGc, sampleMemory } from './shared/metrics/memory';
import { summarizeMountRuns, type MountResult } from './shared/metrics/mount';
import {
  buildResultRecord,
  serializeResults,
  type Approach,
  type ResultRecord,
} from './shared/metrics/report';
import { FabFlowerDemo } from './variants/custom/FabFlowerDemo';
import { FabFlowerDemoV1 } from './variants/custom/FabFlowerDemoV1';
import { FabRotatingShapeDemo } from './variants/custom/FabRotatingShapeDemo';
import { FabRotatingShapeDemoV1 } from './variants/custom/FabRotatingShapeDemoV1';
import { FlexShapeDemo } from './variants/custom/FlexShapeDemo';
import { LoadingIndicatorDemo } from './variants/custom/LoadingIndicatorDemo';
import { ResponsiveShapeDemo } from './variants/custom/ResponsiveShapeDemo';
import { ShapePickerDemo } from './variants/custom/ShapePickerDemo';
import { LoadingIndicatorDemoV1 } from './variants/custom/LoadingIndicatorDemoV1';
import { ResponsiveShapeDemoV1 } from './variants/custom/ResponsiveShapeDemoV1';
import { FlexShapeDemoV1 } from './variants/custom/FlexShapeDemoV1';
import { ShapeScreenCustom } from './variants/custom/ShapeScreenCustom';
import { ShapeScreenCustomV2 } from './variants/custom/ShapeScreenCustomV2';
import { ShapeScreenSkia } from './variants/skia/ShapeScreenSkia';
import { ShapeScreenSkiaSingle } from './variants/skia/ShapeScreenSkiaSingle';
import { ShapeScreenSvg } from './variants/svg/ShapeScreenSvg';
import { ShapeScreenSvgSingle } from './variants/svg/ShapeScreenSvgSingle';

// Skia is native-only in this harness, matching the #4984 proposal's own architecture (Skia on
// native, CSS/SVG on web) — Skia's web (CanvasKit) runtime needs an async LoadSkiaWeb gate before
// any import, which is out of scope for the in-app metrics. Skia's *web bundle-size* cost is still
// measured, separately, by the isolated esbuild pipeline in bundles/. `custom-v2` is native-only
// too — a Fabric component has no web payload, so it's omitted from the web picker rather than
// given a `.web.tsx` stub (unlike `custom`, which does ship one).
const APPROACHES: Approach[] =
  Platform.OS === 'web'
    ? ['svg', 'custom', 'svg-single']
    : ['skia', 'svg', 'custom', 'custom-v2', 'skia-single', 'svg-single'];
const MEASURABLE_APPROACHES = APPROACHES;
// 'catalog' cycles all 34 real shapes from `shared/realShapes.ts` one-per-cell — mount-only (its
// morph branch in every variant screen is untouched and always morphs `simple` ↔ `complex`
// regardless of this selection), so its frame-recording step is skipped in `runFullSuite` below.
const SCENARIOS: ShapeScenarioName[] = ['simple', 'complex', 'catalog'];
const MODES: Array<'static' | 'morph'> = ['static', 'morph'];
const MOUNT_SAMPLE_TARGET = 20;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export default function App() {
  const [screen, setScreen] = useState<
    | 'benchmark'
    | 'fab-demo'
    | 'loading-demo'
    | 'fab-rotate-demo'
    | 'responsive-demo'
    | 'flex-demo'
    | 'shape-picker-demo'
    | 'fab-demo-v1'
    | 'loading-demo-v1'
    | 'fab-rotate-demo-v1'
    | 'responsive-demo-v1'
    | 'flex-demo-v1'
  >('benchmark');
  const [approach, setApproach] = useState<Approach>(APPROACHES[0]);
  const [scenario, setScenario] = useState<ShapeScenarioName>('simple');
  const [count, setCount] = useState<ShapeCount>(SHAPE_COUNTS[0]);
  const [mode, setMode] = useState<'static' | 'morph'>('static');
  const [runId, setRunId] = useState(0);
  const [results, setResults] = useState<ResultRecord[]>([]);
  const [lastSummary, setLastSummary] = useState<string>('');
  const [recordingFrames, setRecordingFrames] = useState(false);
  const [suite, setSuite] = useState<{ running: boolean; status: string }>({
    running: false,
    status: '',
  });

  const mountSamplesRef = useRef<MountResult[]>([]);
  const autoRunRemainingRef = useRef(0);
  const mountResolveRef = useRef<(() => void) | null>(null);
  const frameResolveRef = useRef<(() => void) | null>(null);
  const suiteCancelledRef = useRef(false);

  // A benchmark "session" identifies one explicit run (one press of "Run mount benchmark" or
  // "Record frames"). Every screen instance captures the session active when IT mounted and
  // echoes it back with its result. If a run gets superseded — e.g. the operator switches
  // approach and starts a new run before a stray leftover completion from the old one arrives —
  // handleMountResult/handleFrameDeltas reject anything whose session doesn't match the current
  // one, instead of silently mixing old and new samples into the same summary. This is what
  // produced the exact-duplicate-value contamination seen in results.json: a leftover completion
  // landed in a `mountSamplesRef` array that had never been cleared after its own run finished,
  // nudging a 20-sample batch to 21 and skewing (sometimes barely, sometimes not at all) the
  // reported median toward the superseded run.
  const sessionRef = useRef(0);

  // handleMountResult/handleFrameDeltas are attached to the current variant screen for its whole
  // mounted lifetime, so they read the run's parameters via a ref rather than closing over
  // `approach`/`scenario`/`count`/`mode` state directly (which would go stale across remounts).
  const runParamsRef = useRef({ approach, scenario, count, mode });
  runParamsRef.current = { approach, scenario, count, mode };

  // 'catalog' has no morph implementation (see SCENARIOS' comment above) — force back to
  // 'static' when it's selected so a stale 'morph' mode from a previous scenario can't linger.
  const handleScenarioChange = useCallback((s: ShapeScenarioName) => {
    setScenario(s);
    if (s === 'catalog') setMode('static');
  }, []);

  const deviceLabel =
    Platform.OS === 'web' ? 'browser' : `${Platform.OS} simulator/device`;
  const buildMode = __DEV__ ? 'dev' : 'release';

  const handleMountResult = useCallback(
    (result: MountResult, sessionId: number) => {
      if (sessionId !== sessionRef.current) return; // stale completion from a superseded run
      mountSamplesRef.current.push(result);

      if (autoRunRemainingRef.current > 0) {
        autoRunRemainingRef.current -= 1;
        if (autoRunRemainingRef.current > 0) {
          // Small delay between remounts so the previous unmount settles before the next mount.
          setTimeout(() => {
            if (sessionId === sessionRef.current) setRunId((id) => id + 1);
          }, 50);
          return;
        }
      }

      if (mountSamplesRef.current.length >= MOUNT_SAMPLE_TARGET) {
        const summary = summarizeMountRuns(mountSamplesRef.current);
        mountSamplesRef.current = []; // never let samples leak into a future run's batch
        setLastSummary(
          `Mount (${summary.sampleCount} runs): median layout ${summary.medianLayoutMs.toFixed(2)}ms, p90 ${summary.p90LayoutMs.toFixed(2)}ms` +
            (summary.medianPaintMs != null
              ? ` | median paint ${summary.medianPaintMs.toFixed(2)}ms`
              : '')
        );
        const { approach: a, scenario: s, count: c } = runParamsRef.current;
        setResults((prev) => [
          ...prev,
          buildResultRecord({
            approach: a,
            scenario: s,
            count: c,
            metric: 'mount',
            value: summary.medianLayoutMs,
            unit: 'ms',
            source: 'layout-commit-median',
            device: deviceLabel,
            buildMode,
            timestamp: new Date().toISOString(),
          }),
        ]);
        mountResolveRef.current?.();
        mountResolveRef.current = null;
      }
    },
    [deviceLabel, buildMode]
  );

  const handleFrameDeltas = useCallback(
    (deltasMs: number[], sessionId: number) => {
      if (sessionId !== sessionRef.current) return; // stale completion from a superseded run
      const clockSource =
        Platform.OS === 'web'
          ? 'request-animation-frame'
          : 'ui-thread-frame-callback';
      const summary = summarizeFrameDeltas(deltasMs, clockSource);
      setLastSummary(
        `Frame: avg ${summary.averageFps.toFixed(1)}fps, p10 ${summary.p10Fps.toFixed(1)}fps, dropped ${summary.droppedFramePercent.toFixed(1)}%`
      );
      setRecordingFrames(false);
      const { approach: a, scenario: s, count: c } = runParamsRef.current;
      setResults((prev) => [
        ...prev,
        buildResultRecord({
          approach: a,
          scenario: 'simple-to-complex-morph',
          count: c,
          metric: 'frame',
          value: summary.averageFps,
          unit: 'fps',
          source: summary.clockSource,
          device: deviceLabel,
          buildMode,
          timestamp: new Date().toISOString(),
        }),
      ]);
      frameResolveRef.current?.();
      frameResolveRef.current = null;
    },
    [deviceLabel, buildMode]
  );

  const sampleMemoryRecord = useCallback(
    async (a: Approach, s: ShapeScenarioName, c: ShapeCount) => {
      const before = sampleMemory();
      await delayForGc();
      const after = sampleMemory();
      const record = buildResultRecord({
        approach: a,
        scenario: s,
        count: c,
        metric: 'memory',
        value: after.valueBytes,
        unit: 'bytes',
        source: after.source,
        device: deviceLabel,
        buildMode,
        timestamp: new Date().toISOString(),
      });
      setResults((prev) => [...prev, record]);
      setLastSummary(
        `Memory: before ${before.valueBytes ?? 'n/a'} / after ${after.valueBytes ?? 'n/a'} bytes (${after.source})`
      );
      return record;
    },
    [deviceLabel, buildMode]
  );

  const saveResult = useCallback(
    () => sampleMemoryRecord(approach, scenario, count),
    [sampleMemoryRecord, approach, scenario, count]
  );

  const exportResults = useCallback(async () => {
    const json = serializeResults(results);
    await Clipboard.setStringAsync(json);

    console.log(json);
    Alert.alert(
      'Results copied to clipboard',
      `${results.length} record(s). Paste into results/results.json (merge with the existing array, don't overwrite it).\n\n` +
        json.slice(0, 300) +
        (json.length > 300 ? '\n… (full JSON on the clipboard + console)' : '')
    );
  }, [results]);

  // Starts a new mount-benchmark session (bumping sessionRef invalidates any stray completion
  // still in flight from a previous, superseded run) and resolves once its summary is recorded.
  const runMountBenchmarkAsync = useCallback((): Promise<void> => {
    return new Promise((resolve) => {
      sessionRef.current += 1;
      mountResolveRef.current = resolve;
      mountSamplesRef.current = [];
      autoRunRemainingRef.current = MOUNT_SAMPLE_TARGET;
      setLastSummary(`Running ${MOUNT_SAMPLE_TARGET} mounts…`);
      setRunId((id) => id + 1);
    });
  }, []);

  const runMountBenchmark = () => {
    void runMountBenchmarkAsync();
  };

  // Same session-bump pattern for a single 5s frame recording.
  const recordFramesAsync = useCallback((): Promise<void> => {
    return new Promise((resolve) => {
      sessionRef.current += 1;
      frameResolveRef.current = resolve;
      setRecordingFrames(true);
    });
  }, []);

  const runFullSuite = useCallback(async () => {
    if (suite.running) {
      suiteCancelledRef.current = true; // ask the in-flight loop to stop after its current step
      return;
    }
    suiteCancelledRef.current = false;
    setSuite({ running: true, status: 'starting…' });

    for (const a of MEASURABLE_APPROACHES) {
      for (const s of SCENARIOS) {
        for (const c of SHAPE_COUNTS) {
          if (suiteCancelledRef.current) break;

          setSuite({ running: true, status: `${a}/${s}/${c} — mount` });
          setMode('static');
          setApproach(a);
          setScenario(s);
          setCount(c);
          await sleep(300); // let the new screen mount (and shaders/JIT warm up) before timing it
          await runMountBenchmarkAsync();

          // 'catalog' has no morph implementation (see SCENARIOS' comment above) — skip the
          // frame-recording step rather than re-measuring the same simple↔complex morph an extra
          // time under a misleading scenario label.
          if (s !== 'catalog') {
            if (suiteCancelledRef.current) break;
            setSuite({ running: true, status: `${a}/${s}/${c} — frames` });
            setMode('morph');
            await sleep(300);
            await recordFramesAsync();
          }

          if (suiteCancelledRef.current) break;
          setSuite({ running: true, status: `${a}/${s}/${c} — memory` });
          await sampleMemoryRecord(a, s, c);
        }
        if (suiteCancelledRef.current) break;
      }
      if (suiteCancelledRef.current) break;
    }

    setSuite({
      running: false,
      status: suiteCancelledRef.current
        ? 'cancelled'
        : 'done — all combinations recorded',
    });
  }, [
    suite.running,
    runMountBenchmarkAsync,
    recordFramesAsync,
    sampleMemoryRecord,
  ]);

  const busy = suite.running;

  if (screen !== 'benchmark') {
    const DemoComponent = {
      'fab-demo': FabFlowerDemo,
      'loading-demo': LoadingIndicatorDemo,
      'fab-rotate-demo': FabRotatingShapeDemo,
      'responsive-demo': ResponsiveShapeDemo,
      'flex-demo': FlexShapeDemo,
      'shape-picker-demo': ShapePickerDemo,
      'fab-demo-v1': FabFlowerDemoV1,
      'loading-demo-v1': LoadingIndicatorDemoV1,
      'fab-rotate-demo-v1': FabRotatingShapeDemoV1,
      'responsive-demo-v1': ResponsiveShapeDemoV1,
      'flex-demo-v1': FlexShapeDemoV1,
    }[screen];
    return (
      <View style={styles.root}>
        <StatusBar style="auto" />
        <DemoComponent />
        <View style={[styles.row, styles.bottomBar]}>
          <TouchableOpacity
            style={styles.button}
            onPress={() => setScreen('benchmark')}
          >
            <Text style={styles.buttonText}>← Back to benchmark</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <StatusBar style="auto" />
      <ScrollView contentContainerStyle={styles.controls}>
        <Text style={styles.heading}>Shapes benchmark — #4984</Text>
        <Text style={styles.subheading}>
          Example screens — custom-v2 (native-driven morph)
        </Text>
        <View style={styles.row}>
          <TouchableOpacity
            style={styles.button}
            onPress={() => setScreen('fab-demo')}
          >
            <Text style={styles.buttonText}>FAB round → flower demo</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.button}
            onPress={() => setScreen('loading-demo')}
          >
            <Text style={styles.buttonText}>Loading indicator demo</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.button}
            onPress={() => setScreen('fab-rotate-demo')}
          >
            <Text style={styles.buttonText}>FAB rotate demo</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.button}
            onPress={() => setScreen('responsive-demo')}
          >
            <Text style={styles.buttonText}>Responsive size demo</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.button}
            onPress={() => setScreen('flex-demo')}
          >
            <Text style={styles.buttonText}>Flex fill demo</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.button}
            onPress={() => setScreen('shape-picker-demo')}
          >
            <Text style={styles.buttonText}>Shape picker demo</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.subheading}>
          Same screens — custom (v1), same ShapeView-shaped API
        </Text>
        <View style={styles.row}>
          <TouchableOpacity
            style={styles.button}
            onPress={() => setScreen('fab-demo-v1')}
          >
            <Text style={styles.buttonText}>FAB round → flower demo (v1)</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.button}
            onPress={() => setScreen('loading-demo-v1')}
          >
            <Text style={styles.buttonText}>Loading indicator demo (v1)</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.button}
            onPress={() => setScreen('fab-rotate-demo-v1')}
          >
            <Text style={styles.buttonText}>FAB rotate demo (v1)</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.button}
            onPress={() => setScreen('responsive-demo-v1')}
          >
            <Text style={styles.buttonText}>Responsive size demo (v1)</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.button}
            onPress={() => setScreen('flex-demo-v1')}
          >
            <Text style={styles.buttonText}>Flex fill demo (v1)</Text>
          </TouchableOpacity>
        </View>
        {__DEV__ && (
          <Text style={styles.warning}>
            DEV build — numbers here are NOT valid for the results.json report.
            Run a Release build for real measurements.
          </Text>
        )}

        <Picker
          label="Approach"
          value={approach}
          options={APPROACHES}
          onChange={setApproach}
          disabled={busy}
        />
        <Picker
          label="Scenario"
          value={scenario}
          options={SCENARIOS}
          onChange={handleScenarioChange}
          disabled={busy}
        />
        <Picker
          label="Count"
          value={count}
          options={SHAPE_COUNTS}
          onChange={setCount}
          disabled={busy}
        />
        <Picker
          label="Mode"
          value={mode}
          options={MODES}
          onChange={setMode}
          disabled={busy || scenario === 'catalog'}
        />

        <View style={styles.row}>
          <TouchableOpacity
            style={styles.button}
            onPress={runMountBenchmark}
            disabled={busy}
          >
            <Text style={styles.buttonText}>Run mount benchmark (20x)</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.button}
            onPress={() => void recordFramesAsync()}
            disabled={busy || mode !== 'morph' || scenario === 'catalog'}
          >
            <Text style={styles.buttonText}>Record frames (5s)</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.button}
            onPress={saveResult}
            disabled={busy}
          >
            <Text style={styles.buttonText}>Sample memory</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.button} onPress={exportResults}>
            <Text style={styles.buttonText}>
              Copy results to clipboard ({results.length})
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.row}>
          <TouchableOpacity
            style={[styles.button, styles.suiteButton]}
            onPress={runFullSuite}
          >
            <Text style={styles.buttonText}>
              {suite.running
                ? `Stop suite (${suite.status})`
                : `Run full suite (${MEASURABLE_APPROACHES.length}×${SCENARIOS.length}×${SHAPE_COUNTS.length} combos)`}
            </Text>
          </TouchableOpacity>
        </View>
        {!suite.running && suite.status ? (
          <Text style={styles.summary}>Suite: {suite.status}</Text>
        ) : null}

        {lastSummary ? <Text style={styles.summary}>{lastSummary}</Text> : null}

        <View style={styles.stage} key={runId}>
        {approach === 'skia' && (
          <ShapeScreenSkia
            scenario={scenario}
            count={count}
            mode={mode}
            runId={String(runId)}
            sessionId={sessionRef.current}
            onMountResult={handleMountResult}
            frameRecordingActive={recordingFrames}
            onFrameDeltas={handleFrameDeltas}
          />
        )}
        {approach === 'svg' && (
          <ShapeScreenSvg
            scenario={scenario}
            count={count}
            mode={mode}
            runId={String(runId)}
            sessionId={sessionRef.current}
            onMountResult={handleMountResult}
            frameRecordingActive={recordingFrames}
            onFrameDeltas={handleFrameDeltas}
          />
        )}
        {approach === 'custom' && (
          <ShapeScreenCustom
            scenario={scenario}
            count={count}
            mode={mode}
            runId={String(runId)}
            sessionId={sessionRef.current}
            onMountResult={handleMountResult}
            frameRecordingActive={recordingFrames}
            onFrameDeltas={handleFrameDeltas}
          />
        )}
        {approach === 'custom-v2' && (
          <ShapeScreenCustomV2
            scenario={scenario}
            count={count}
            mode={mode}
            runId={String(runId)}
            sessionId={sessionRef.current}
            onMountResult={handleMountResult}
            frameRecordingActive={recordingFrames}
            onFrameDeltas={handleFrameDeltas}
          />
        )}
        {approach === 'skia-single' && (
          <ShapeScreenSkiaSingle
            scenario={scenario}
            count={count}
            mode={mode}
            runId={String(runId)}
            sessionId={sessionRef.current}
            onMountResult={handleMountResult}
            frameRecordingActive={recordingFrames}
            onFrameDeltas={handleFrameDeltas}
          />
        )}
        {approach === 'svg-single' && (
          <ShapeScreenSvgSingle
            scenario={scenario}
            count={count}
            mode={mode}
            runId={String(runId)}
            sessionId={sessionRef.current}
            onMountResult={handleMountResult}
            frameRecordingActive={recordingFrames}
            onFrameDeltas={handleFrameDeltas}
          />
        )}
      </View>
      </ScrollView>
    </View>
  );
}

function Picker<T extends string | number>({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: T;
  options: readonly T[];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <View style={styles.pickerRow}>
      <Text style={styles.pickerLabel}>{label}</Text>
      <View style={styles.row}>
        {options.map((opt) => (
          <TouchableOpacity
            key={String(opt)}
            style={[
              styles.chip,
              opt === value && styles.chipActive,
              disabled && styles.chipDisabled,
            ]}
            onPress={() => onChange(opt)}
            disabled={disabled}
          >
            <Text
              style={[styles.chipText, opt === value && styles.chipTextActive]}
            >
              {String(opt)}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#FFFBFE' },
  controls: { padding: 16, gap: 12 },
  heading: { fontSize: 18, fontWeight: '600' },
  subheading: {
    fontSize: 13,
    fontWeight: '600',
    color: '#49454F',
    marginTop: 4,
  },
  warning: { color: '#B3261E', fontSize: 12 },
  pickerRow: { gap: 4 },
  pickerLabel: { fontSize: 12, color: '#49454F' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  bottomBar: { padding: 16 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#E7E0EC',
  },
  chipActive: { backgroundColor: '#6750A4' },
  chipDisabled: { opacity: 0.4 },
  chipText: { color: '#1D1B20', fontSize: 12 },
  chipTextActive: { color: '#FFFFFF' },
  button: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#6750A4',
  },
  suiteButton: { backgroundColor: '#7D5260', flexGrow: 1 },
  buttonText: { color: '#FFFFFF', fontSize: 12 },
  summary: { fontSize: 12, color: '#1D1B20' },
  stage: { flex: 1 },
});
