import { I18nManager } from 'react-native';

/** iOS keeps text inputs left-aligned in right-to-left layouts unless told otherwise. */
export const inputAlign = { textAlign: I18nManager.isRTL ? 'right' : 'left' } as const;
