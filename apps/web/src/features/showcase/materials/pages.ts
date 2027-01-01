/** Every page of the area with its words registered. Loaded when one of them is opened. */
import './locale-types';
import { withNamespace } from '../../../i18n/lazy-namespace';
import { DeliveriesPage } from './deliveries-page';
import ar from './locales/ar.json';
import en from './locales/en.json';
import { LongLeadPage } from './long-lead-page';
import { RegisterPage } from './register-page';
import { SamplesPage } from './samples-page';
import { StockPage } from './stock-page';

const strings = { en, ar };
const NAMESPACE = 'showcase-materials';

export const Samples = withNamespace(NAMESPACE, strings, SamplesPage);
export const MaterialRegister = withNamespace(NAMESPACE, strings, RegisterPage);
export const Deliveries = withNamespace(NAMESPACE, strings, DeliveriesPage);
export const Stock = withNamespace(NAMESPACE, strings, StockPage);
export const LongLead = withNamespace(NAMESPACE, strings, LongLeadPage);
