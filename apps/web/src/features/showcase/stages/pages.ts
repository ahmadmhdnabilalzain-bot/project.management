/** The area's pages with their words: one lazy chunk. */
import type { ComponentType } from 'react';
import { withNamespace } from '../../../i18n/lazy-namespace';
import type { PageProps } from '../define-area';
import { DesignPage } from './design-page';
import { stagesStrings } from './locales';
import { OverviewPage } from './overview-page';
import { TenderPage } from './tender-page';

const page = (Page: ComponentType<PageProps>) =>
  withNamespace('showcase-stages', stagesStrings, Page);

export const overview = page(OverviewPage);
export const design = page(DesignPage);
export const tender = page(TenderPage);
