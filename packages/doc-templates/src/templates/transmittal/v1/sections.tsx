/** The blocks of the sheet. Every value is escaped by React; free text is isolated in `<bdi>`. */
import type { ReactElement } from 'react';
import type { RenderContext } from '../../../core/template.js';
import type { TransmittalMessages } from './messages.js';
import {
  DEFAULT_REVIEW_LETTERS,
  REVIEW_CODES,
  TRANSMITTAL_PURPOSES,
  type TransmittalModel,
} from './schema.js';

export interface SectionProps {
  readonly context: RenderContext<TransmittalModel>;
  readonly t: TransmittalMessages;
}

/** A machine token keeps its left-to-right order inside an Arabic sentence. */
export const Token = ({ children }: { children: string }): ReactElement => (
  <bdi dir="ltr">{children}</bdi>
);

export const Masthead = ({ context, t }: SectionProps): ReactElement => (
  <header className="masthead">
    <div className="brand">
      {context.logoName === undefined ? null : <img src={context.logoName} alt="" />}
      <div>
        <strong>
          <bdi>{context.theme.organisation}</bdi>
        </strong>
        {context.theme.addressLines.map((text, i) => (
          <span key={i}>
            <bdi>{text}</bdi>
          </span>
        ))}
      </div>
    </div>
    <div className="identity">
      <h1>{t.documentType}</h1>
      <p className="number">
        <span className="label">{t.number}</span>
        <Token>{context.data.transmittalNumber}</Token>
      </p>
    </div>
  </header>
);

const Party = ({
  heading,
  party,
}: {
  heading: string;
  party: TransmittalModel['from'];
}): ReactElement => (
  <section className="party">
    <h2>{heading}</h2>
    <strong>
      <bdi>{party.organisation}</bdi>
    </strong>
    {[party.contactName, ...party.addressLines].map((text, i) =>
      text === undefined ? null : (
        <span key={i}>
          <bdi>{text}</bdi>
        </span>
      ),
    )}
  </section>
);

export const Parties = ({ context, t }: SectionProps): ReactElement => (
  <div className="parties">
    <Party heading={t.from} party={context.data.from} />
    <Party heading={t.to} party={context.data.to} />
  </div>
);

const Fact = ({
  label,
  wide,
  children,
}: {
  label: string;
  wide?: boolean;
  children: ReactElement | string;
}): ReactElement => (
  <div className={wide === true ? 'wide' : undefined}>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);

export const Facts = ({ context: { data, format }, t }: SectionProps): ReactElement => (
  <dl className="facts">
    <Fact label={t.project}>
      <bdi>{data.project.name}</bdi>
    </Fact>
    <Fact label={t.projectCode}>
      <Token>{data.project.code}</Token>
    </Fact>
    <Fact label={t.contractReference}>
      <Token>{data.project.contractReference ?? t.notStated}</Token>
    </Fact>
    <Fact label={t.issueDate}>{format.date(data.issueDate)}</Fact>
    <Fact label={t.responseRequiredBy}>
      {data.responseRequiredBy === undefined ? t.notStated : format.date(data.responseRequiredBy)}
    </Fact>
    <Fact label={t.method}>{t.methods[data.method]}</Fact>
    {data.copyTo.length === 0 ? null : (
      <Fact label={t.copyTo} wide>
        <>
          {data.copyTo.map((name, i) => (
            <span key={i}>
              {i === 0 ? null : ' · '}
              <bdi>{name}</bdi>
            </span>
          ))}
        </>
      </Fact>
    )}
    <Fact label={t.subject} wide>
      <bdi>{data.subject}</bdi>
    </Fact>
  </dl>
);

export const Purposes = ({ context: { data }, t }: SectionProps): ReactElement => (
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
          {t.purposes[purpose]}
        </li>
      ))}
    </ul>
  </>
);

export const Items = ({ context: { data, format }, t }: SectionProps): ReactElement => (
  <>
    <table>
      <colgroup>
        <col className="c-index" />
        <col className="c-number" />
        <col />
        <col className="c-revision" />
        <col className="c-status" />
        <col className="c-copies" />
      </colgroup>
      <thead>
        <tr>
          <th scope="col">{t.itemNumber}</th>
          <th scope="col">{t.documentNumber}</th>
          <th scope="col">{t.title}</th>
          <th scope="col" className="center">
            {t.revision}
          </th>
          <th scope="col" className="center">
            {t.statusCode}
          </th>
          <th scope="col" className="center">
            {t.copies}
          </th>
        </tr>
      </thead>
      <tbody>
        {data.items.map((item, i) => (
          <tr key={i}>
            <td>{format.integer(i + 1)}</td>
            <td>
              <Token>{item.documentNumber}</Token>
            </td>
            <td>
              <bdi>{item.title}</bdi>
            </td>
            <td className="center">
              <Token>{item.revision}</Token>
            </td>
            <td className="center">
              <Token>{item.statusCode ?? t.notStated}</Token>
            </td>
            <td className="center">{format.integer(item.copies)}</td>
          </tr>
        ))}
      </tbody>
    </table>
    <div className="after-table">
      {data.items.some((item) => item.statusCode !== undefined) ? (
        <Legend t={t} own={data.reviewCodes} />
      ) : null}
      <p className="total">
        {t.totalDocuments}
        <strong>{format.integer(data.items.length)}</strong>
      </p>
    </div>
  </>
);

/** Printed when a row carries a code, so that a reader never has to know the scheme. */
const Legend = ({
  t,
  own,
}: {
  t: TransmittalMessages;
  own: TransmittalModel['reviewCodes'];
}): ReactElement => (
  <dl className="legend">
    <dt>{t.legend}</dt>
    {REVIEW_CODES.map((meaning) => (
      <div key={meaning}>
        <Token>{own?.[meaning].letter ?? DEFAULT_REVIEW_LETTERS[meaning]}</Token>
        <dd>
          <bdi>{own?.[meaning].label ?? t.reviewCodes[meaning]}</bdi>
        </dd>
      </div>
    ))}
  </dl>
);

const SignatureBlock = ({
  heading,
  t,
  name,
  position,
  date,
}: {
  heading: string;
  t: TransmittalMessages;
  name?: string;
  position?: string;
  date?: string;
}): ReactElement => (
  <section className="signature">
    <h2>{heading}</h2>
    <dl>
      <dt>{t.name}</dt>
      <dd>
        <bdi>{name}</bdi>
      </dd>
      <dt>{t.position}</dt>
      <dd>
        <bdi>{position}</bdi>
      </dd>
      <dt>{t.signature}</dt>
      <dd className="sign" />
      <dt>{t.date}</dt>
      <dd>{date}</dd>
    </dl>
  </section>
);

export const Signatures = ({ context: { data, format }, t }: SectionProps): ReactElement => (
  <div className="signatures">
    <SignatureBlock
      heading={t.issuedBy}
      t={t}
      name={data.issuedBy.name}
      position={data.issuedBy.position}
      date={format.date(data.issueDate)}
    />
    <SignatureBlock heading={t.receivedBy} t={t} />
  </div>
);
