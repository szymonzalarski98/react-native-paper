import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

/**
 * Simple JS-thread FPS counter. It counts how many times `requestAnimationFrame` fires per second.
 * This is useful for spotting JS-thread work (Reanimated mappers, setState churn, etc.) but it does
 * NOT measure the native UI / render thread frame rate. For that, use `UiFpsCounter` on Android.
 */
export function FpsCounter() {
  const [fps, setFps] = useState(0);

  useEffect(() => {
    let frameCount = 0;
    let lastTime = performance.now();
    let rafId = 0;

    const tick = () => {
      frameCount++;
      const now = performance.now();
      if (now - lastTime >= 1000) {
        setFps(frameCount);
        frameCount = 0;
        lastTime = now;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <View style={styles.container} pointerEvents="none">
      <Text style={styles.text}>JS {fps} FPS</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 44,
    right: 8,
    backgroundColor: 'rgba(0,0,0,0.75)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
    zIndex: 9999,
    elevation: 9999,
  },
  text: { color: '#4ade80', fontSize: 12, fontFamily: 'monospace' },
});
