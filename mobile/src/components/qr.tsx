import { useMemo } from 'react';
import { View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { toQR } from 'toqr';

/** A QR code, drawn here: the link never goes to another service. */
export function QrCode({ value, size = 232 }: { value: string; size?: number }) {
  const { side, path } = useMemo(() => {
    const cells = toQR(value);
    const n = Math.sqrt(cells.length);
    let d = '';
    cells.forEach((dark, i) => { if (dark) d += `M${(i % n) + 4} ${Math.floor(i / n) + 4}h1v1h-1z`; });   // 4 blank cells all round
    return { side: n + 8, path: d };
  }, [value]);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel="QR code for the doctor to scan">
      <Svg width={size} height={size} viewBox={`0 0 ${side} ${side}`}>
        <Rect width={side} height={side} fill="#FFFFFF" />
        <Path d={path} fill="#000000" />
      </Svg>
    </View>
  );
}
