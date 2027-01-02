/** What version 2 adds to the blocks of version 1. */
import type { ReactElement } from 'react';
import type { RenderContext } from '../../../core/template.js';
import type { DocumentLocale } from '../../../core/types.js';
import { TRANSMITTAL_MESSAGES } from '../v1/messages.js';
import type { TransmittalModel } from '../v1/schema.js';
import { TRANSMITTAL_PURPOSES, type TransmittalModelV2 } from './schema.js';

const WORDS: Readonly<Record<DocumentLocale, { alsoTo: string; forRecord: string }>> = {
  en: { alsoTo: 'Also to', forRecord: 'Record' },
  ar: { alsoTo: 'وإلى', forRecord: 'للحفظ' },
};

/** The context as the blocks of version 1 take it: none of them reads the purposes. */
export const asVersionOne = (
  context: RenderContext<TransmittalModelV2>,
): RenderContext<TransmittalModel> => ({
  ...context,
  data: { ...context.data, purposes: [] },
});

export const AlsoTo = ({
  context: { data, locale },
}: {
  context: RenderContext<TransmittalModelV2>;
}): ReactElement | null =>
  data.alsoTo.length === 0 ? null : (
    <dl className="facts">
      <div className="wide">
        <dt>{WORDS[locale].alsoTo}</dt>
        <dd>
          {data.alsoTo.map((name, i) => (
            <span key={i}>
              {i === 0 ? null : ' · '}
              <bdi>{name}</bdi>
            </span>
          ))}
        </dd>
      </div>
    </dl>
  );

export const Purposes = ({
  context: { data, locale },
}: {
  context: RenderContext<TransmittalModelV2>;
}): ReactElement => {
  const t = TRANSMITTAL_MESSAGES[locale];
  return (
    <>
      <h2 style={{ marginBlockStart: '5mm', marginBlockEnd: 0 }}>{t.issuedFor}</h2>
      <ul className="purposes">
        {TRANSMITTAL_PURPOSES.map((purpose) => (
          <li
            key={purpose}
            className={data.purposes.includes(purpose) ? 'checked' : undefined}
            data-purpose={purpose}
          >
            <span className="box" aria-hidden="true" />
            {purpose === 'for_record' ? WORDS[locale].forRecord : t.purposes[purpose]}
          </li>
        ))}
      </ul>
    </>
  );
};
