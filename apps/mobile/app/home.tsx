import { workItemListSchema } from '@pm/contracts';
import { router, Stack } from 'expo-router';
import { useApp, useSignedIn } from '../src/state/app';
import { useWords } from '../src/state/language';
import { useList } from '../src/state/use-read';
import { useUnsent } from '../src/state/use-sync';
import { Button, Row, Screen, Section, Words } from '../src/ui/kit';
import { Freshness } from '../src/ui/stale';
import { WorkRow } from '../src/ui/work-row';

const SHOWN = 3;

export default function Home() {
  const signedIn = useSignedIn();
  const { chooseCompany } = useApp();
  const { t, language } = useWords();
  const { entries, unreadable } = useUnsent();
  const work = useList(`/v1/me/work-items?limit=20&language=${language}`, workItemListSchema);
  if (signedIn === null) return null;
  const { me } = signedIn;

  if (me.organisationId === null) {
    return (
      <Screen>
        <Words kind="title">{t('chooseCompany')}</Words>
        <Section title="">
          {me.companies.map((company) => (
            <Row
              key={company.organisationId}
              title={company.name}
              onPress={() => void chooseCompany(company.organisationId)}
            />
          ))}
        </Section>
        {/* The way out, for a person with no company left or on somebody else's phone. */}
        <Button
          quiet
          label={t('settings')}
          onPress={() => {
            router.push('/settings');
          }}
        />
      </Screen>
    );
  }

  const company = me.companies.find((one) => one.organisationId === me.organisationId)?.name;
  const waiting = work.state === 'ready' ? work.value.data : [];
  return (
    <Screen>
      <Stack.Screen options={{ title: company ?? '' }} />
      <Words kind="title">{me.displayName}</Words>
      <Freshness loaded={work} />

      <Section title={t('waiting')}>
        {waiting.slice(0, SHOWN).map((item) => (
          <WorkRow key={item.id} item={item} />
        ))}
        {work.state === 'ready' && waiting.length === 0 && work.more === undefined ? (
          <Words tone="textMuted">{t('nothingWaits')}</Words>
        ) : null}
        <Row
          title={t('myWork')}
          onPress={() => {
            router.push('/work');
          }}
        />
        <Row
          title={t('bell')}
          onPress={() => {
            router.push('/bell');
          }}
        />
      </Section>

      {entries.length + unreadable.length === 0 ? null : (
        <Section title={t('unsent')}>
          <Row
            title={`${t('unsent')} · ${String(entries.length + unreadable.length)}`}
            mark={
              unreadable.length > 0 || entries.some((entry) => entry.refused !== null)
                ? 'critical'
                : 'now'
            }
            onPress={() => {
              router.push('/unsent');
            }}
          />
        </Section>
      )}

      <Section title={t('projects')}>
        {me.projects.map((project) => (
          <Row
            key={project.projectId}
            title={project.name}
            note={project.code ?? undefined}
            onPress={() => {
              router.push({
                pathname: '/projects/[projectId]',
                params: { projectId: project.projectId },
              });
            }}
          />
        ))}
        {me.projects.length === 0 ? <Words tone="textMuted">{t('noProjects')}</Words> : null}
      </Section>

      <Button
        quiet
        label={t('settings')}
        onPress={() => {
          router.push('/settings');
        }}
      />
    </Screen>
  );
}
