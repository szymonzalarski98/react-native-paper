import React, { useCallback, useRef, useState } from 'react';
import {
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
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
import { detectDeviceLabel, newProcessRunId } from './shared/metrics/device';
import { summarizeFrameDeltas } from './shared/metrics/frame';
import { delayForGc, sampleMemory } from './shared/metrics/memory';
import { summarizeMountRuns, type MountResult } from './shared/metrics/mount';
import {
  buildResultRecord,
  serializeResults,
  type Approach,
  type BuildMode,
  type Isolation,
  type ResultRecord,
} from './shared/metrics/report';
import { FpsCounter } from './shared/metrics/FpsCounter';
import { UiFpsCounter } from './shared/metrics/UiFpsCounter';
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
// 'catalog' cycles all 34 real shapes from `shared/realShapes.ts` one-per-cell, both statically
// (one shape per grid cell) and, in 'morph' mode, each cell independently cycling through the
// whole catalog (see the variant screens' `CatalogMorphCell`/`CatalogMorphGroup`).
const SCENARIOS: ShapeScenarioName[] = ['simple', 'complex', 'catalog'];
const MODES: Array<'static' | 'morph'> = ['static', 'morph'];
const MOUNT_SAMPLE_TARGET = 20;
/** One id for every record written during this app process. */
const PROCESS_RUN_ID = newProcessRunId();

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
  const [suite, setSuite] = useState<{
    running: boolean;
    status: string;
    kind: 'idle' | 'isolated' | 'full';
  }>({
    running: false,
    status: '',
    kind: 'idle',
  });
  const [deviceLabel, setDeviceLabel] = useState(detectDeviceLabel);

  const mountSamplesRef = useRef<MountResult[]>([]);
  const autoRunRemainingRef = useRef(0);
  const mountResolveRef = useRef<(() => void) | null>(null);
  const frameResolveRef = useRef<(() => void) | null>(null);
  const suiteCancelledRef = useRef(false);
  const isolationRef = useRef<Isolation>('in-session');
  const resultsRef = useRef<ResultRecord[]>([]);
  resultsRef.current = results;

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

  const buildMode: BuildMode = __DEV__ ? 'dev' : 'release';
  const stamp = useCallback(
    () => ({
      device: deviceLabel.trim() || detectDeviceLabel(),
      buildMode,
      timestamp: new Date().toISOString(),
      runId: PROCESS_RUN_ID,
      isolation: isolationRef.current,
    }),
    [deviceLabel, buildMode]
  );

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
        setResults((prev) => {
          const next = [
            ...prev,
            buildResultRecord({
              approach: a,
              scenario: s,
              count: c,
              metric: 'mount',
              value: summary.medianLayoutMs,
              unit: 'ms',
              source: 'layout-commit-median',
              ...stamp(),
            }),
          ];
          resultsRef.current = next;
          return next;
        });
        mountResolveRef.current?.();
        mountResolveRef.current = null;
      }
    },
    [stamp]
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
      setResults((prev) => {
        const next = [
          ...prev,
          buildResultRecord({
            approach: a,
            scenario: s === 'catalog' ? 'catalog' : 'simple-to-complex-morph',
            count: c,
            metric: 'frame',
            value: summary.averageFps,
            unit: 'fps',
            source: summary.clockSource,
            ...stamp(),
          }),
        ];
        resultsRef.current = next;
        return next;
      });
      frameResolveRef.current?.();
      frameResolveRef.current = null;
    },
    [stamp]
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
        ...stamp(),
      });
      setResults((prev) => {
        const next = [...prev, record];
        resultsRef.current = next;
        return next;
      });
      setLastSummary(
        `Memory: before ${before.valueBytes ?? 'n/a'} / after ${after.valueBytes ?? 'n/a'} bytes (${after.source}) — JS heap, not process RAM`
      );
      return record;
    },
    [stamp]
  );

  const saveResult = useCallback(() => {
    isolationRef.current = 'in-session';
    return sampleMemoryRecord(approach, scenario, count);
  }, [sampleMemoryRecord, approach, scenario, count]);

  const exportResults = useCallback(async () => {
    if (__DEV__) {
      Alert.alert(
        'DEV build — export disabled',
        'These numbers are not valid. Run a Release build (yarn android:release / yarn ios:release).'
      );
      return;
    }
    const records = resultsRef.current;
    if (records.length === 0) {
      Alert.alert('Nothing to export', 'Run a suite or a manual measurement first.');
      return;
    }
    const json = serializeResults(records);
    await Clipboard.setStringAsync(json);
    console.log(json);
    const contaminated = records.some((r) => r.isolation === 'in-session');
    Alert.alert(
      contaminated
        ? 'Copied — in-session (not a ship decision)'
        : 'Copied — process-isolated',
      `${records.length} record(s), runId ${PROCESS_RUN_ID}. ` +
        (contaminated
          ? 'Full-suite / mixed-session data. For a ship decision use isolated catalog + force-stop per approach (see results/android/README.md).'
          : `Save as results/android/a12-${records[0].approach}.json then force-stop before the next approach.`)
    );
  }, []);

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
    isolationRef.current = 'in-session';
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

  const runOneCell = useCallback(
    async (a: Approach, s: ShapeScenarioName, c: ShapeCount) => {
      setSuite((prev) => ({
        ...prev,
        running: true,
        status: `${a}/${s}/${c} — mount`,
      }));
      setMode('static');
      setApproach(a);
      setScenario(s);
      setCount(c);
      await sleep(300);
      await runMountBenchmarkAsync();
      if (suiteCancelledRef.current) return;

      setSuite((prev) => ({
        ...prev,
        running: true,
        status: `${a}/${s}/${c} — frames`,
      }));
      setMode('morph');
      await sleep(300);
      await recordFramesAsync();
      if (suiteCancelledRef.current) return;

      setSuite((prev) => ({
        ...prev,
        running: true,
        status: `${a}/${s}/${c} — memory`,
      }));
      await sampleMemoryRecord(a, s, c);
    },
    [runMountBenchmarkAsync, recordFramesAsync, sampleMemoryRecord]
  );

  const finishSuite = (okStatus: string) => {
    setSuite({
      running: false,
      kind: 'idle',
      status: suiteCancelledRef.current ? 'cancelled' : okStatus,
    });
  };

  const runIsolatedCatalog = useCallback(async () => {
    if (suite.running) {
      suiteCancelledRef.current = true;
      return;
    }
    if (results.length > 0) {
      Alert.alert(
        'Process already has records',
        'Export if you need them, then force-stop the app and launch again. Isolated catalog is only valid as the first thing after a cold start.'
      );
      return;
    }

    suiteCancelledRef.current = false;
    isolationRef.current = 'process';
    setSuite({
      running: true,
      kind: 'isolated',
      status: `isolated ${approach}/catalog…`,
    });

    for (const c of SHAPE_COUNTS) {
      if (suiteCancelledRef.current) break;
      await runOneCell(approach, 'catalog', c);
    }

    const cancelled = suiteCancelledRef.current;
    finishSuite(
      cancelled
        ? 'cancelled'
        : `done — isolated ${approach}/catalog. Export, then force-stop before the next approach.`
    );
    if (!cancelled && !__DEV__) {
      void exportResults();
    }
  }, [suite.running, results.length, approach, runOneCell, exportResults]);

  const runFullSuite = useCallback(async () => {
    if (suite.running) {
      suiteCancelledRef.current = true; // ask the in-flight loop to stop after its current step
      return;
    }
    suiteCancelledRef.current = false;
    isolationRef.current = 'in-session';
    setSuite({ running: true, kind: 'full', status: 'starting…' });

    for (const a of MEASURABLE_APPROACHES) {
      for (const s of SCENARIOS) {
        for (const c of SHAPE_COUNTS) {
          if (suiteCancelledRef.current) break;
          await runOneCell(a, s, c);
        }
        if (suiteCancelledRef.current) break;
      }
      if (suiteCancelledRef.current) break;
    }

    finishSuite(
      'done — in-session full suite (not a ship decision). Use isolated catalog + force-stop per approach.'
    );
  }, [suite.running, runOneCell]);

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
        <FpsCounter />
        <UiFpsCounter />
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
      <FpsCounter />
      <UiFpsCounter />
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
            DEV build — export is disabled. Run a Release build for real
            measurements (yarn android:release).
          </Text>
        )}
        <Text style={styles.pickerLabel}>Device (edit if wrong)</Text>
        <TextInput
          style={styles.deviceInput}
          value={deviceLabel}
          onChangeText={setDeviceLabel}
          editable={!busy}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Text style={styles.hint}>
          Ship decision: pick one approach, Isolated catalog, export, force-stop,
          next approach. Full suite is smoke only (in-session / contaminated).
          Memory is JS heap, not RAM.
        </Text>
        {results.some((r) => r.isolation === 'in-session') ? (
          <Text style={styles.warning}>
            Current buffer is in-session — not a ship decision.
          </Text>
        ) : null}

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
          onChange={setScenario}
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
          disabled={busy}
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
            onPress={() => {
              isolationRef.current = 'in-session';
              void recordFramesAsync();
            }}
            disabled={busy || mode !== 'morph'}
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
            style={[styles.button, styles.isolatedButton]}
            onPress={() => void runIsolatedCatalog()}
            disabled={busy && suite.kind !== 'isolated'}
          >
            <Text style={styles.buttonText}>
              {suite.kind === 'isolated'
                ? `Stop isolated (${suite.status})`
                : `Run isolated catalog (${approach} × 1/20/100)`}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.button, styles.suiteButton]}
            onPress={() => void runFullSuite()}
            disabled={busy && suite.kind !== 'full'}
          >
            <Text style={styles.buttonText}>
              {suite.kind === 'full'
                ? `Stop suite (${suite.status})`
                : `Run full suite (in-session, not for ship)`}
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
  hint: { fontSize: 12, color: '#49454F', lineHeight: 16 },
  deviceInput: {
    borderWidth: 1,
    borderColor: '#CAC4D0',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: '#1D1B20',
    backgroundColor: '#FFFFFF',
  },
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
  isolatedButton: { backgroundColor: '#1D6B4F', flexGrow: 1 },
  suiteButton: { backgroundColor: '#7D5260', flexGrow: 1 },
  buttonText: { color: '#FFFFFF', fontSize: 12 },
  summary: { fontSize: 12, color: '#1D1B20' },
  stage: { flex: 1 },
});
