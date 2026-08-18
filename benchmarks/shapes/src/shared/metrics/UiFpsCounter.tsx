import React, { useEffect, useState } from 'react';
import {
  NativeEventEmitter,
  NativeModules,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';

const FpsModule = NativeModules.FpsModule;
const fpsEmitter = FpsModule ? new NativeEventEmitter(FpsModule) : null;

/**
 * Android-only UI-thread FPS counter backed by a tiny native module that listens to the platform
 * Choreographer. This measures the real frame rate the user sees, including time spent in native
 * drawing (`onDraw`, RenderThread, GPU composition). On iOS / web it renders nothing.
 */
export function UiFpsCounter() {
  const [fps, setFps] = useState(0);

  useEffect(() => {
    if (Platform.OS !== 'android' || !FpsModule || !fpsEmitter) return;

    FpsModule.start();
    const sub = fpsEmitter.addListener('fpsUpdate', (value: number) => {
      setFps(value);
    });

    return () => {
      sub.remove();
      FpsModule.stop();
    };
  }, []);

  if (Platform.OS !== 'android' || !FpsModule) return null;

  return (
    <View style={styles.container} pointerEvents="none">
      <Text style={styles.text}>UI {fps.toFixed(1)} FPS</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 72,
    right: 8,
    backgroundColor: 'rgba(0,0,0,0.75)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
    zIndex: 9999,
    elevation: 9999,
  },
  text: { color: '#22d3ee', fontSize: 12, fontFamily: 'monospace' },
});
