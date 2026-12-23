/** The area's pages with their words: one lazy chunk, so that none of it is in the first one. */
import type { ComponentType } from 'react';
import { withNamespace } from '../../../i18n/lazy-namespace';
import type { PageProps } from '../define-area';
import { BoardPage } from './board-page';
import { InspectionsPage } from './inspections-page';
import { authorityStrings } from './locales';
import { ReadinessPage } from './readiness-page';
import { RegisterPage } from './register-page';

const page = (Page: ComponentType<PageProps>) =>
  withNamespace('showcase-authority', authorityStrings, Page);

export const board = page(BoardPage);
export const register = page(RegisterPage);
export const inspections = page(InspectionsPage);
export const readiness = page(ReadinessPage);
