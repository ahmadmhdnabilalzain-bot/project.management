/** The blocks of the sheet. Every value is escaped by React; free text is isolated in `<bdi>`. */
import type { ReactElement } from 'react';
import {
  DEFAULT_REVIEW_LETTERS,
  REVIEW_CODES,
  type ReviewCode,
} from '../../../core/review-codes.js';
import type { RenderContext } from '../../../core/template.js';
import { Words } from '../../../core/words.js';
import { commentNumber } from './layout.js';
import type { ReviewSheetMessages } from './messages.js';
import type { ReviewSheetModel } from './schema.js';

export interface SectionProps {
  readonly context: RenderContext<ReviewSheetModel>;
  readonly t: ReviewSheetMessages;
}

/** A machine token keeps its left-to-right order inside an Arabic sentence. */
const Token = ({ children }: { children: string }): ReactElement => <bdi dir="ltr">{children}</bdi>;

const codeOf = (
  { context: { data }, t }: SectionProps,
  meaning: ReviewCode,
): { letter: string; label: string } =>
  data.reviewCodes?.[meaning] ?? {
    letter: DEFAULT_REVIEW_LETTERS[meaning],
    label: t.reviewCodes[meaning],
  };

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
        <Token>{context.data.submittal.number}</Token>
      </p>
      <p>
        <span className="label">{t.revision}</span>
        <Token>{context.data.submittal.revision}</Token>
      </p>
    </div>
  </header>
);

const Fact = ({
  label,
  span,
  children,
}: {
  label: string;
  span?: 'two' | 'row' | undefined;
  children: ReactElement | string;
}): ReactElement => (
  <div className={span}>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);

/** A cell with nothing to say is left out, and its neighbour takes its room. */
export const Facts = ({ context: { data, format, locale }, t }: SectionProps): ReactElement => {
  const { contractReference } = data.project;
  return (
    <dl className="facts">
      <Fact label={t.project} span={contractReference === undefined ? 'two' : undefined}>
        <bdi>{data.project.name}</bdi>
      </Fact>
      {contractReference === undefined ? null : (
        <Fact label={t.contractReference}>
          <Token>{contractReference}</Token>
        </Fact>
      )}
      <Fact label={t.kind}>{t.kinds[data.submittal.kind]}</Fact>
      <Fact label={t.submittedBy} span={data.subcontractor === undefined ? 'two' : undefined}>
        <bdi>{data.submittedBy}</bdi>
      </Fact>
      {data.subcontractor === undefined ? null : (
        <Fact label={t.subcontractor}>
          <bdi>{data.subcontractor}</bdi>
        </Fact>
      )}
      <Fact label={t.submittedOn}>{format.date(data.submittal.submittedOn)}</Fact>
      {data.submittal.specSection === undefined ? null : (
        <Fact label={t.specSection} span="row">
          <bdi>{data.submittal.specSection}</bdi>
        </Fact>
      )}
      <Fact label={t.subject} span="row">
        <Words locale={locale}>{data.submittal.title}</Words>
      </Fact>
    </dl>
  );
};

export const Documents = ({ context: { data, locale }, t }: SectionProps): ReactElement => (
  <section>
    <h2>{t.documents}</h2>
    <ul className="documents">
      {data.documents.map((document, i) => (
        <li key={i}>
          <Token>{document.number}</Token>
          <Words locale={locale}>{document.title}</Words>
          <span className="rev">
            {t.revision} <Token>{document.revision}</Token>
          </span>
        </li>
      ))}
    </ul>
  </section>
);

/** What the contractor may do now. */
const Condition = ({ context: { data }, t }: SectionProps): ReactElement => {
  const { outcome, chain } = data.review;
  const stopped = outcome === 'revise_and_resubmit' || outcome === 'rejected';
  return (
    <p className="condition">
      {chain.complete || stopped ? (
        t.conditions[outcome]
      ) : (
        <>
          {t.pendingApproval} <bdi>{chain.awaiting}</bdi>
          {t.pendingApprovalTail[outcome]}
        </>
      )}
    </p>
  );
};

/** The result, drawn as the reviewing organisation's stamp. */
export const Stamp = (props: SectionProps): ReactElement => {
  const {
    context: { data, format },
    t,
  } = props;
  const { review, stamp } = data;
  const code = codeOf(props, review.outcome);
  return (
    <section>
      <h2>{t.result}</h2>
      <div className="stamp" data-outcome={review.outcome}>
        <p className="letter">
          <Token>{code.letter}</Token>
        </p>
        <div className="verdict">
          <h3>
            <bdi>{code.label}</bdi>
          </h3>
          <Condition {...props} />
          {review.resubmitBy !== undefined &&
          (review.outcome === 'revise_and_resubmit' || review.outcome === 'rejected') ? (
            <p className="again">
              {t.sendAgainBy} <strong>{format.longDate(review.resubmitBy)}</strong>
            </p>
          ) : null}
          {review.resubmitForRecord ? <p className="condition">{t.resubmitForRecord}</p> : null}
          <dl>
            <dt>{t.reviewedBy}</dt>
            <dd>
              <bdi>{review.reviewerName}</bdi> · <bdi>{review.reviewerPosition}</bdi>
            </dd>
            {review.receivedOn === undefined ? null : (
              <>
                <dt>{t.receivedOn}</dt>
                <dd>{format.date(review.receivedOn)}</dd>
              </>
            )}
            {review.dueOn === undefined ? null : (
              <>
                <dt>{t.dueOn}</dt>
                <dd>{format.date(review.dueOn)}</dd>
              </>
            )}
            <dt>{review.receivedOn === undefined ? t.reviewedOn : t.answeredOn}</dt>
            <dd>{format.date(review.reviewedOn)}</dd>
          </dl>
        </div>
        <div className="seal">
          {stamp.image === undefined ? (
            <div className="mark">
              <p>
                <bdi>{review.organisation}</bdi>
              </p>
              <p className="mark-word">{t.reviewed}</p>
              <p className="mark-code">
                <Token>{code.letter}</Token>
              </p>
              <p>{format.date(review.reviewedOn)}</p>
            </div>
          ) : (
            <img src="stamp.png" alt={stamp.name} />
          )}
        </div>
        <p className="disclaimer">{t.disclaimer}</p>
      </div>
    </section>
  );
};

/**
 * The comments, then whatever closes the sheet. The totals and the closing block are the last
 * row of the table because a renderer keeps a row with the row above it, and nothing else: so
 * the signature place never stands on a page without the last comment.
 */
export const Comments = ({
  context: { data, format, locale },
  t,
  closing,
}: SectionProps & { closing: ReactElement }): ReactElement => (
  <section>
    <h2>{t.comments}</h2>
    {data.comments.length === 0 ? (
      <>
        <p>{t.noComments}</p>
        {closing}
      </>
    ) : (
      <>
        <table>
          <colgroup>
            <col className="c-number" />
            <col />
            <col className="c-action" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">{t.commentNumber}</th>
              <th scope="col">{t.comment}</th>
              <th scope="col">{t.action}</th>
            </tr>
          </thead>
          <tbody>
            {data.comments.map((comment, i) => (
              <tr key={i}>
                <td>
                  <Token>{commentNumber(i)}</Token>
                </td>
                <td>
                  <p className="text">
                    <Words locale={locale}>{comment.text}</Words>
                  </p>
                  {comment.reference === undefined ? null : (
                    <span className="reference">
                      <Words locale={locale}>{comment.reference}</Words>
                    </span>
                  )}
                </td>
                <td className={comment.requiresAction ? 'required' : undefined}>
                  {comment.requiresAction ? t.actionRequired : t.noAction}
                </td>
              </tr>
            ))}
            <tr className="tail">
              <td colSpan={3}>
                <div className="totals">
                  <p>
                    {t.totalComments}
                    <strong>{format.integer(data.comments.length)}</strong>
                  </p>
                  <p>
                    {t.totalActions}
                    <strong>
                      {format.integer(data.comments.filter((item) => item.requiresAction).length)}
                    </strong>
                  </p>
                </div>
                {closing}
              </td>
            </tr>
          </tbody>
        </table>
      </>
    )}
  </section>
);

/**
 * The place the electronic signature record goes (signatures design §5.4). This template signs
 * nothing. The second half is the key to the codes, so that a reader never has to know them.
 */
export const Closing = (props: SectionProps): ReactElement => {
  const { submittal, review, signature } = props.context.data;
  const signed = codeOf(props, review.outcome);
  return (
    <div className="closing">
      {/* Restated here: this block can fall alone on the last page. */}
      <div className="signature-slot" data-slot="electronic-signature">
        {signature === undefined ? (
          <p>{props.t.signatureSlot}</p>
        ) : (
          <p>
            {props.t.signed.by} <bdi>{signature.signerName}</bdi>,{' '}
            <bdi>{signature.signerPosition}</bdi>, {props.context.format.date(signature.signedOn)}{' '}
            <bdi dir="ltr">{signature.signedAt}</bdi> {props.t.timeZone}. {props.t.signed.kept}{' '}
            {props.t.signed.code} <bdi dir="ltr">{signature.reference}</bdi>
          </p>
        )}
        <p>
          <Token>{`${submittal.number} · ${submittal.revision} · ${signed.letter}`}</Token>{' '}
          <bdi>{signed.label}</bdi>
        </p>
      </div>
      <dl className="legend">
        <dt>{props.t.legend}</dt>
        {REVIEW_CODES.map((meaning) => {
          const code = codeOf(props, meaning);
          return (
            <div key={meaning}>
              <Token>{code.letter}</Token>
              <dd>
                <bdi>{code.label}</bdi>
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
};
