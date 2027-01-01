import { Platform } from 'react-native';

/** Spread on section headings: react-native-web makes every heading an h1 otherwise. Phones ignore it. */
export const section = { 'aria-level': 2 } as object;

// People using a keyboard see where they are, in the brand colour. React Native has no style for this.
if (Platform.OS === 'web' && typeof document !== 'undefined' && !document.getElementById('usra-focus')) {
  const style = document.createElement('style');
  style.id = 'usra-focus';
  style.textContent = ':focus-visible{outline:2px solid #7b1434 !important;outline-offset:2px}input:focus-visible,textarea:focus-visible{outline-offset:-2px}';
  document.head.appendChild(style);
}
