import { INSPECTION_PAGES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { createAppRouter } from '../../app/router';

describe('the link a notice of an inspection carries', () => {
  it.each(Object.entries(INSPECTION_PAGES))('opens a screen for a %s inspection', (_kind, page) => {
    expect(Object.keys(createAppRouter().routesByPath)).toContain(
      `/projects/$projectId/quality/${page}/$inspectionId`,
    );
  });
});
