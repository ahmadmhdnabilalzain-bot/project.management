import type { ComponentType } from 'react';
import { withNamespace } from '../../i18n/lazy-namespace';
import { authorityStrings } from './namespace';

export const withAuthorityStrings = (Page: ComponentType) =>
  withNamespace('authority', authorityStrings, Page);
