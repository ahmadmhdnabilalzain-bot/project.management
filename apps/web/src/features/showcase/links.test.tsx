/**
 * Walks every link of every area, as each of the three parties: a link must open a page that
 * exists and that the reader may open. An area answers an unknown or hidden record with its list or
 * with "not found", so a record page under its list's heading counts as broken.
 */
import { act, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TEST_PROJECT } from '../../test/fake-api';
import { renderApp } from '../../test/render-app';
import { AREAS, pagesFor } from './areas';
import { sideOf } from './party';

vi.mock('virtual:showcase', () => import('./shell'));

const base = `/projects/${TEST_PROJECT.projectId}/preview/`;
const MISSING = /page not found|not found|no such|no record|not in the example/i;
const WAIT = { timeout: 20_000, interval: 20 };

const headingsOf = () =>
  [...document.querySelectorAll('main h1, main h2')].map((h) => h.textContent);

describe.each(['developer', 'lead_consultant', 'main_contractor'] as const)(
  'every link a %s is offered',
  (partyType) => {
    it('opens_a_page_that_exists', { timeout: 900_000 }, async () => {
      const party = { side: sideOf(partyType), partyType };
      const starts = AREAS.flatMap((area) =>
        pagesFor(area, party).map((page) => `${base}${area.id}/${page.slug}`),
      );
      const { router } = await renderApp({
        path: starts[0] ?? base,
        projects: [{ ...TEST_PROJECT, partyType }],
      });

      const foundOn = new Map<string, string>(starts.map((path) => [path, 'the menu']));
      const listHeading = new Map<string, string>();
      const broken: string[] = [];
      // A Map grows while it is walked, so the walk reaches what each page links to.
      for (const [path, from] of foundOn) {
        await act(() => router.navigate({ href: path }));
        const where = path.slice(base.length);
        try {
          await waitFor(() => {
            expect(router.state.status).toBe('idle');
            expect(document.querySelector('main h1')).not.toBeNull();
            expect(document.querySelector('main [aria-busy="true"]')).toBeNull();
          }, WAIT);
        } catch {
          broken.push(`${where} (from ${from}): never showed a heading`);
          continue;
        }
        const [area, page, ...record] = where.split('?')[0]!.split('/');
        const heading = document.querySelector('main h1')?.textContent ?? '';
        const list = `${area ?? ''}/${page ?? ''}`;
        if (headingsOf().some((text) => MISSING.test(text ?? ''))) {
          broken.push(`${where} (from ${from}): not found`);
        } else if (record.length === 0) {
          listHeading.set(list, heading);
          // The chat keeps one title over the list and the open conversation side by side.
        } else if (area !== 'chat' && listHeading.get(list) === heading) {
          broken.push(`${where} (from ${from}): shows the list, not a record`);
        }
        // "Linked records" arrive a moment after their page.
        await act(() => Promise.resolve());
        for (const anchor of document.querySelectorAll('main a[href]')) {
          const href = (anchor.getAttribute('href') ?? '').split('#')[0]!;
          if (href.startsWith(base) && !foundOn.has(href)) foundOn.set(href, where);
          // An address that lost its project, or carries it twice, leads nowhere.
          else if (href.includes('/preview/') && !href.startsWith(base))
            broken.push(`${href} (from ${where}): outside the project`);
        }
      }

      console.info(`${partyType}: ${String(foundOn.size)} pages walked`);
      expect(broken).toEqual([]);
    });
  },
);
