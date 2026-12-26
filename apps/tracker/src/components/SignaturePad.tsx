import { useRef, useState } from 'react';
import { PanResponder, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Button } from '@/components/ui';
import { JS } from '@/lib/jobs';
import { useColors } from '@/lib/theme';

/**
 * Finger signature. Strokes are kept as SVG paths; `onSave` gets a complete SVG document (black ink on white), which
 * the server turns into a JPEG like any photo.
 */
export function SignaturePad({ onSave, busy }: { onSave: (svg: string) => void; busy?: boolean }) {
  const c = useColors();
  const [paths, setPaths] = useState<string[]>([]);
  const current = useRef<string>('');
  const [, force] = useState(0);
  const size = useRef({ w: 320, h: 180 });

  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        const { locationX: x, locationY: y } = e.nativeEvent;
        current.current = `M${x.toFixed(1)} ${y.toFixed(1)}`;
        force((n) => n + 1);
      },
      onPanResponderMove: (e) => {
        const { locationX: x, locationY: y } = e.nativeEvent;
        current.current += ` L${x.toFixed(1)} ${y.toFixed(1)}`;
        force((n) => n + 1);
      },
      onPanResponderRelease: () => {
        const p = current.current;
        current.current = '';
        if (p.includes('L')) setPaths((list) => [...list, p]);
        force((n) => n + 1);
      },
    }),
  ).current;

  const onLayout = (e: LayoutChangeEvent) => {
    size.current = { w: Math.round(e.nativeEvent.layout.width), h: Math.round(e.nativeEvent.layout.height) };
  };

  const svg = () => {
    const { w, h } = size.current;
    const body = paths.map((d) => `<path d="${d}" stroke="#111111" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w * 2}" height="${h * 2}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#ffffff"/>${body}</svg>`;
  };

  return (
    <View style={{ gap: 8 }}>
      <View onLayout={onLayout} style={[styles.pad, { borderColor: c.border }]} {...responder.panHandlers} accessibilityLabel={JS.signHere}>
        <Svg width="100%" height="100%">
          {paths.map((d, i) => (
            <Path key={i} d={d} stroke="#111111" strokeWidth={2.6} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          ))}
          {current.current ? <Path d={current.current} stroke="#111111" strokeWidth={2.6} fill="none" strokeLinecap="round" strokeLinejoin="round" /> : null}
        </Svg>
      </View>
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Button title={JS.clear} variant="outline" onPress={() => setPaths([])} disabled={!paths.length || busy} />
        </View>
        <View style={{ flex: 1 }}>
          <Button title={JS.saveSignature} onPress={() => onSave(svg())} disabled={!paths.length} busy={busy} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pad: { height: 180, borderWidth: 1, borderStyle: 'dashed', borderRadius: 12, backgroundColor: '#ffffff', overflow: 'hidden' },
  row: { flexDirection: 'row', gap: 8 },
});
