import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { problemTextKey } from '../../api/problem-text';
import { Button } from './button';
import { cx } from './class-names';
import { Heading, SECTION_HEADING_LEVEL, type HeadingLevel } from './heading';
import { AlertIcon } from './icons';

export interface ErrorStateProps {
  /** Heading; defaults to a generic title. */
  readonly title?: string;
  /** Body; defaults to a generic, safe message. */
  readonly description?: string;
  /**
   * The failure. For an {@link ApiError} the words for its problem code (in the reader's
   * language) and the request id are shown. Nothing else about the error is rendered: messages, causes and stacks stay in the logs.
   */
  readonly error?: unknown;
  /** Overrides the id taken from `error`. */
  readonly correlationId?: string;
  readonly onRetry?: () => void;
  readonly headingLevel?: HeadingLevel;
  readonly className?: string;
  /** Extra detail, such as a stable error code, shown above the retry button. */
  readonly children?: ReactNode;
}

export function ErrorState({
  title,
  description,
  error,
  correlationId,
  onRetry,
  headingLevel = SECTION_HEADING_LEVEL,
  className,
  children,
}: ErrorStateProps) {
  const { t } = useTranslation(['common', 'errors']);
  const textKey = problemTextKey(error);
  // Codes and names the server sends for the sentence's placeholders.
  const params = error instanceof ApiError ? error.problem?.params : undefined;
  const reference = correlationId ?? (error instanceof ApiError ? error.requestId : undefined);

  return (
    <div
      role="alert"
      className={cx(
        'flex flex-col items-start gap-3 rounded-card border border-critical-line bg-critical-tint p-4 text-text',
        className,
      )}
    >
      <span className="text-critical">
        <AlertIcon className="size-6 shrink-0" />
      </span>
      <Heading level={headingLevel} className="text-lg">
        {title ?? t('error.title')}
      </Heading>
      <p>{description ?? t('error.body')}</p>
      {textKey && <p className="text-sm">{t(textKey, { ns: 'errors', replace: params })}</p>}
      {reference && (
        <p className="text-sm text-text-muted">{t('error.reference', { requestId: reference })}</p>
      )}
      {children}
      {onRetry && (
        <Button variant="secondary" onClick={onRetry}>
          {t('retry')}
        </Button>
      )}
    </div>
  );
}
