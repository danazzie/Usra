import { I18nManager } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { colors } from '@/theme/colors';

const shapes = {
  today: (
    <>
      <Rect x="3.5" y="5" width="17" height="15" rx="3" />
      <Path d="M3.5 10h17M8 3v4M16 3v4" />
    </>
  ),
  inbox: (
    <>
      <Path d="M4 13.5l2.2-7.1A2 2 0 0 1 8.1 5h7.8a2 2 0 0 1 1.9 1.4l2.2 7.1V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
      <Path d="M4 13.5h4.5l1 2h5l1-2H20" />
    </>
  ),
  family: (
    <>
      <Circle cx="8" cy="8" r="3" />
      <Circle cx="17" cy="9.5" r="2.3" />
      <Path d="M2.8 19.5c.6-3.3 2.6-5 5.2-5s4.6 1.7 5.2 5M13.8 15.2c.9-.9 2-1.4 3.2-1.4 2.1 0 3.6 1.4 4.2 4.2" />
    </>
  ),
  back: <Path d="M15 5l-7 7 7 7" />,
  close: <Path d="M6 6l12 12M18 6L6 18" />,
  clock: (
    <>
      <Circle cx="12" cy="12" r="8.5" />
      <Path d="M12 7.5V12l3 2" />
    </>
  ),
  doc: (
    <>
      <Path d="M7 3h7l4 4v14H7z" />
      <Path d="M14 3v4h4M10 12h5M10 16h5" />
    </>
  ),
  camera: (
    <>
      <Path d="M4 8.5h3.2L9 6h6l1.8 2.5H20a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.5a1 1 0 0 1 1-1z" />
      <Circle cx="12" cy="13.5" r="3.4" />
    </>
  ),
  image: (
    <>
      <Rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <Circle cx="8.8" cy="9.8" r="1.6" />
      <Path d="M4 17l5-4.5 3.5 3 3-2.5 5 4" />
    </>
  ),
  card: (
    <>
      <Rect x="3" y="5.5" width="18" height="13" rx="2.5" />
      <Path d="M3 10h18M7 14.5h4" />
    </>
  ),
  chat: <Path d="M12 3.8a8.2 8.2 0 0 0-7.1 12.3L3.8 20.2l4.2-1.1A8.2 8.2 0 1 0 12 3.8z" />,
  lock: (
    <>
      <Rect x="5" y="10.5" width="14" height="10" rx="2" />
      <Path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </>
  ),
  chevron: <Path d="M9 5l7 7-7 7" />,
  down: <Path d="M5 9l7 7 7-7" />,
  up: <Path d="M5 15l7-7 7 7" />,
  check: <Path d="M5 12.5l4.5 4.5L19 7.5" />,
  send: <Path d="M5 12h13M13 6l6 6-6 6" />,
  attach: <Path d="M19 11.5l-7.4 7.4a4.6 4.6 0 0 1-6.5-6.5l7.8-7.8a3.1 3.1 0 0 1 4.4 4.4l-7.8 7.8a1.6 1.6 0 0 1-2.2-2.2l7-7" />,
  mic: (
    <>
      <Rect x="9" y="3.5" width="6" height="11" rx="3" />
      <Path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
    </>
  ),
  stop: <Rect x="7" y="7" width="10" height="10" rx="1.5" />,
  search: (
    <>
      <Circle cx="11" cy="11" r="6.5" />
      <Path d="M16 16l4.5 4.5" />
    </>
  ),
  bell: <Path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5zM10 20.5h4" />,
  syringe: <Path d="M17 3l4 4M19 5l-3 3M13 5.5l5.5 5.5M15 7.5l-8.5 8.5v1.5H8l8.5-8.5M6.5 17.5L3 21M10 12.5l1.5 1.5M12.5 10l1.5 1.5" />,
  flask: <Path d="M9 3.5h6M10 3.5v6L5.2 17.6A2 2 0 0 0 7 20.5h10a2 2 0 0 0 1.8-2.9L14 9.5v-6M7.6 14.5h8.8" />,
  pill: <Path d="M10.2 19.1a4.4 4.4 0 0 1-6.3-6.3l8.9-8.9a4.4 4.4 0 0 1 6.3 6.3zM8.4 8.4l6.3 6.3" />,
  plus: <Path d="M12 5v14M5 12h14" />,
  phone: (
    <Path d="M6.6 3.8h2.6l1.4 4.2-1.9 1.3a10.5 10.5 0 0 0 5.9 5.9l1.3-1.9 4.2 1.4v2.6a2 2 0 0 1-2.2 2A16.4 16.4 0 0 1 4.6 6a2 2 0 0 1 2-2.2z" />
  ),
};

export type IconName = keyof typeof shapes | 'usra';

type IconProps = { name: IconName; color: string; size?: number; strokeWidth?: number };

export function Icon({ name, color, size = 22, strokeWidth = 1.8 }: IconProps) {
  const mirrored = (name === 'chevron' || name === 'back' || name === 'send') && I18nManager.isRTL;
  return (
    <Svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth}
      strokeLinecap="round" strokeLinejoin="round" style={mirrored && { transform: [{ scaleX: -1 }] }}
    >
      {name === 'usra' ? (
        <>
          <Path d="M7 7.5v5a5 5 0 0 0 10 0v-5" strokeWidth={2.2} />
          <Circle cx="12" cy="9.1" r="2.2" fill={color} stroke="none" />
        </>
      ) : (
        shapes[name]
      )}
    </Svg>
  );
}

export function UsraMark({ size = 34 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120" fill="none">
      <Path d="M36 42v22a24 24 0 0 0 48 0V42" stroke={colors.wine} strokeWidth={12} strokeLinecap="round" />
      <Circle cx="60" cy="49" r="10" fill={colors.terracotta} />
    </Svg>
  );
}
