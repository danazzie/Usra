/** Values for places that need a raw colour (SVG strokes, the tab bar). Keep in step with global.css. */
export const colors = {
  white: '#FFFFFF',
  ink: '#24121A',
  ink2: '#6B5A60',
  ink3: '#7A6A70',
  rule: '#EFE7E3',
  ring: '#E3D6D0',
  wine: '#7B1434',
  terracotta: '#D79D7D',
  okInk: '#33501C',
  waitInk: '#6A4210',
  chatGreen: '#2E7D46',
  live: '#3F8A4A',
  artBackground: '#F7F0E6',
} as const;

/** Each family member keeps one colour everywhere in the app. */
export const personColors = {
  sara: { fill: '#F3D9E2', dot: '#E2A9BC' },
  omar: { fill: '#F3D6C5', dot: '#D79D7D' },
  mama: { fill: '#DFE5CD', dot: '#A9B486' },
  /** Anyone without a portrait: shown by their initial. */
  other: { fill: '#DCDFF0', dot: '#9AA3CC' },
} as const;
