import type { ComponentType } from 'react';
import { withNamespace } from '../../i18n/lazy-namespace';
import { hseStrings } from './namespace';

/** A page of the feature with its words. */
export const withHseStrings = (Page: ComponentType) => withNamespace('hse', hseStrings, Page);
