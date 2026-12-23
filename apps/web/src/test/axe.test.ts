import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seriousViolations } from './axe';

const LATE_MS = 60;

describe('seriousViolations', () => {
  beforeEach(() => {
    document.title = '';
    document.documentElement.lang = 'en';
    document.body.innerHTML = '<main><h1>Quality overview</h1></main>';
  });
  afterEach(() => {
    document.title = '';
    document.body.innerHTML = '';
  });

  it('waits_for_a_title_that_the_page_sets_after_its_heading', async () => {
    setTimeout(() => {
      document.title = 'Quality overview';
    }, LATE_MS);

    expect(await seriousViolations()).toEqual([]);
  });

  it('refuses_a_page_that_never_sets_a_title', async () => {
    await expect(seriousViolations()).rejects.toThrow('The page has no title');
  });
});
