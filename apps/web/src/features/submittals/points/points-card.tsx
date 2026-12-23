/**
 * The points of the last review: what the submitter did about each comment and mark, and what the
 * next reviewer says of it.
 */
import type { Point, PointAnswer, SubmittalDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, ErrorState, Heading, type BadgeTone } from '../../../components/ui';
import { CommandError } from '../command-error';
import { AnswerForm } from './answer-form';
import { hasPoints, type Points, usePoints } from './queries';
import { useTyped } from './typed';
import { VerdictControls } from './verdict-controls';

const TONE: Readonly<Record<Point['state'], BadgeTone>> = {
  open: 'warning',
  answered: 'info',
  closed: 'success',
};

export function PointsCard({
  projectId,
  submittal,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
}) {
  const { t } = useTranslation('document-control');
  const points = usePoints(projectId, submittal);
  const [isAll, setAll] = useState(false);
  if (!hasPoints(submittal)) return null;
  if (points.error) {
    return (
      <ErrorState
        title={t('points.failed')}
        error={points.error}
        headingLevel={2}
        onRetry={() => void points.refetch()}
      />
    );
  }
  const data = points.data;
  if (!data || data.data.length === 0) return null;
  const waiting = data.data.filter((point) => point.needsAnswer);
  const failed =
    points.answer.error ??
    points.answerMany.error ??
    points.removeAnswer.error ??
    points.judge.error ??
    points.unjudge.error;

  return (
    <Card>
      <Heading level={2} className="text-lg">
        {t('points.title')}
      </Heading>
      {data.unanswered > 0 && (
        <p role="status" className="mt-1 font-medium text-attention">
          {t('points.unanswered', { count: data.unanswered })}
        </p>
      )}
      {failed && <CommandError error={failed} />}
      {data.canAnswer && waiting.length > 1 && (
        <div className="mt-2">
          {isAll ? (
            <AnswerForm
              projectId={projectId}
              submittal={submittal}
              at={`all:${submittal.revisionId}`}
              isSaving={points.answerMany.isPending}
              onSave={(answer, done) => {
                points.answerMany.mutate(
                  { ...answer, pointIds: waiting.map((point) => point.pointId) },
                  {
                    onSuccess: () => {
                      done();
                      setAll(false);
                    },
                  },
                );
              }}
              onCancel={() => {
                setAll(false);
              }}
            />
          ) : (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setAll(true);
              }}
            >
              {t('points.answerRest', { count: waiting.length })}
            </Button>
          )}
        </div>
      )}
      <ol className="mt-3 flex flex-col gap-3">
        {data.data.map((point, index) => (
          <PointItem
            key={point.pointId}
            number={index + 1}
            projectId={projectId}
            submittal={submittal}
            point={point}
            points={points}
          />
        ))}
      </ol>
    </Card>
  );
}

function PointItem({
  number,
  projectId,
  submittal,
  point,
  points,
}: {
  readonly number: number;
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
  readonly point: Point;
  readonly points: Points;
}) {
  const { t } = useTranslation('document-control');
  const here = point.answers.find((answer) => answer.revisionNo === submittal.revisionNo);
  // A point asked again starts from what was said before. The file was the earlier revision's.
  const earlier = point.needsAnswer
    ? point.answers.findLast((answer) => answer.revisionNo < submittal.revisionNo)
    : undefined;
  const initial =
    here ??
    (earlier && { response: earlier.response, body: earlier.body, fileId: null, page: null });
  const at = `answer:${submittal.revisionId}:${point.pointId}`;
  const words = useTyped(at, '');
  const [isWriting, setWriting] = useState(words.isKept);
  const mayAnswer =
    points.data?.canAnswer === true &&
    point.revisionNo < submittal.revisionNo &&
    point.state !== 'closed';
  const mayJudge =
    points.data?.canJudge === true &&
    point.revisionNo < submittal.revisionNo &&
    point.state === 'answered';
  const mark = point.markKind === 'callout' ? 'text' : point.markKind;

  return (
    <li
      aria-label={t('points.named', { number })}
      className="flex flex-col gap-2 rounded-control border border-border p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{number}</span>
        <Badge tone={TONE[point.state]}>{t(`points.state.${point.state}`)}</Badge>
        <span className="text-sm text-text-muted">
          <bdi>{point.organisationName}</bdi>
          {' · '}
          {t('submittals.revisionNo', { number: point.revisionNo })}
          {point.anchor && ` · ${t('points.sheet', { page: point.anchor.page })}`}
        </span>
      </div>
      <p dir="auto" className="break-words">
        {point.text ?? (mark && t(`markup.tool.${mark as 'pen'}`))}
      </p>
      {point.answers.map((answer) => (
        <AnswerLine key={answer.revisionNo} submittal={submittal} answer={answer} />
      ))}
      {point.verdicts.map((verdict) => (
        <p key={`${String(verdict.revisionNo)}:${verdict.organisationName}`} className="text-sm">
          <span className="font-medium">
            {t(`points.verdict.${verdict.verdict}`, { name: verdict.organisationName })}
          </span>
          {verdict.note && <bdi className="block">{verdict.note}</bdi>}
        </p>
      ))}
      {mayAnswer &&
        (isWriting ? (
          <AnswerForm
            projectId={projectId}
            submittal={submittal}
            at={at}
            {...(initial && { initial })}
            isSaving={points.answer.isPending}
            onSave={(answer, done) => {
              points.answer.mutate(
                {
                  pointId: point.pointId,
                  body: answer,
                  rowVersion: here?.rowVersion ?? undefined,
                },
                {
                  onSuccess: () => {
                    done();
                    setWriting(false);
                  },
                },
              );
            }}
            onCancel={() => {
              setWriting(false);
            }}
          />
        ) : (
          <div className="flex gap-2">
            <Button
              size="sm"
              variant={here ? 'ghost' : 'secondary'}
              onClick={() => {
                setWriting(true);
              }}
            >
              {t(here ? 'points.change' : 'points.answer')}
            </Button>
            {here?.rowVersion != null && (
              <Button
                size="sm"
                variant="ghost"
                disabled={points.removeAnswer.isPending}
                onClick={() => {
                  points.removeAnswer.mutate({
                    pointId: point.pointId,
                    rowVersion: here.rowVersion ?? 0,
                  });
                }}
              >
                {t('points.remove')}
              </Button>
            )}
          </div>
        ))}
      {mayJudge && <VerdictControls point={point} points={points} />}
    </li>
  );
}

function AnswerLine({
  submittal,
  answer,
}: {
  readonly submittal: SubmittalDetail;
  readonly answer: PointAnswer;
}) {
  const { t } = useTranslation('document-control');
  return (
    <div className="border-s-2 border-border ps-3 text-sm">
      <p className="font-medium">
        {t(`points.responses.${answer.response}`)}
        <span className="font-normal text-text-muted">
          {' · '}
          {t('submittals.revisionNo', { number: answer.revisionNo })}
          {' · '}
          <bdi>{answer.organisationName}</bdi>
          {answer.authorName !== null && (
            <>
              {' · '}
              <bdi>{answer.authorName}</bdi>
            </>
          )}
          {answer.page !== null &&
            answer.revisionNo === submittal.revisionNo &&
            ` · ${t('points.sheet', { page: answer.page })}`}
        </span>
      </p>
      <p dir="auto" className="break-words">
        {answer.body}
      </p>
    </div>
  );
}
