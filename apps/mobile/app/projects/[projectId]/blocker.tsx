import {
  BLOCKER_IMPACT_LEVELS,
  BLOCKER_REASON_CATEGORIES,
  blockerDirectorySchema,
} from '@pm/contracts';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Image, View } from 'react-native';
import { type BlockerForm, EMPTY_FORM, toRequest } from '../../../src/core/blocker-form';
import { LIMITS, OutboxFullError, type Photo } from '../../../src/core/outbox';
import { takePhoto } from '../../../src/platform/photo';
import { newId, useSignedIn } from '../../../src/state/app';
import { useWords } from '../../../src/state/language';
import { useRead } from '../../../src/state/use-read';
import { Button, Choice, Field, Notice, Screen, Section } from '../../../src/ui/kit';

type Problem = 'incomplete' | 'full' | null;

export default function NewBlocker() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  const signedIn = useSignedIn();
  const { t, language } = useWords();
  const choices = useRead(`/v1/projects/${projectId}/blocker-choices`, blockerDirectorySchema);
  const [form, setForm] = useState<BlockerForm>(EMPTY_FORM);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [problem, setProblem] = useState<Problem>(null);
  const [saving, setSaving] = useState(false);
  const set = (change: Partial<BlockerForm>) => {
    setForm((current) => ({ ...current, ...change }));
  };

  const addPhoto = async (from: 'camera' | 'library') => {
    const photo = await takePhoto(from);
    if (photo !== null) setPhotos((current) => [...current, photo].slice(0, LIMITS.photos));
  };

  const save = async () => {
    if (signedIn?.writer == null || choices.state !== 'ready') return;
    const request = toRequest(form, {
      clientId: newId(),
      blockedOrgId: choices.value.me.organisationId,
      language,
    });
    if (request === null) {
      setProblem('incomplete');
      return;
    }
    setSaving(true);
    const { outbox, api } = signedIn.services;
    try {
      await outbox.add(signedIn.writer, projectId, request, photos);
    } catch (error) {
      setSaving(false);
      if (!(error instanceof OutboxFullError)) throw error;
      setProblem('full');
      return;
    }
    // Written first, then sent: a lost signal loses nothing.
    void outbox.send(api, signedIn.writer);
    router.replace('/unsent');
  };

  const name = (one: { nameEn?: string | null; nameAr?: string | null; code?: string | null }) =>
    (language === 'ar' ? one.nameAr : one.nameEn) ?? one.nameEn ?? one.nameAr ?? one.code ?? '';

  return (
    <Screen>
      <Stack.Screen options={{ title: t('newBlocker') }} />
      {choices.state === 'failed' ? <Notice tone="critical">{t('needSignalOnce')}</Notice> : null}
      {choices.state === 'ready' ? (
        <>
          <Field
            label={t('what')}
            value={form.title}
            onChangeText={(title) => {
              set({ title });
            }}
          />
          <Field
            label={t('details')}
            value={form.details}
            multiline
            onChangeText={(details) => {
              set({ details });
            }}
          />
          <Choice
            label={t('where')}
            value={form.locationId}
            onChange={(locationId) => {
              set({ locationId });
            }}
            options={choices.value.locations
              .filter((one) => one.canRaise)
              .map((one) => ({ value: one.id, label: name(one) }))}
          />
          <Choice
            label={t('who')}
            value={form.blockingOrgId}
            onChange={(blockingOrgId) => {
              set({ blockingOrgId });
            }}
            options={choices.value.companies
              .filter(
                (one) => one.canBeNamed && one.organisationId !== choices.value.me.organisationId,
              )
              .map((one) => ({ value: one.organisationId, label: name(one) }))}
          />
          <Choice
            label={t('reason')}
            value={form.reason}
            onChange={(reason) => {
              set({ reason });
            }}
            options={BLOCKER_REASON_CATEGORIES.map((value) => ({ value, label: t(value) }))}
          />
          <Choice
            label={t('impact')}
            value={form.impact}
            onChange={(impact) => {
              set({ impact });
            }}
            options={BLOCKER_IMPACT_LEVELS.map((value) => ({ value, label: t(value) }))}
          />
          <Field
            label={t('neededBy')}
            value={form.neededBy}
            onChangeText={(neededBy) => {
              set({ neededBy });
            }}
            keyboardType="numbers-and-punctuation"
          />
          <Section title={t('photos')}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {photos.map((photo) => (
                <Image
                  key={photo.id}
                  accessibilityLabel={t('photos')}
                  source={{ uri: `data:image/jpeg;base64,${photo.base64}` }}
                  style={{ width: 88, height: 88, borderRadius: 4 }}
                />
              ))}
            </View>
          </Section>
          <Button
            quiet
            label={t('addPhoto')}
            disabled={photos.length >= LIMITS.photos}
            onPress={() => void addPhoto('camera')}
          />
          <Button
            quiet
            label={t('pickPhoto')}
            disabled={photos.length >= LIMITS.photos}
            onPress={() => void addPhoto('library')}
          />
          {problem === null ? null : <Notice tone="critical">{t(problem)}</Notice>}
          <Button label={t('send')} disabled={saving} onPress={() => void save()} />
        </>
      ) : null}
    </Screen>
  );
}
