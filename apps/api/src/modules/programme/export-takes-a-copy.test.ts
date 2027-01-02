/** A suspended party's copy is audited, so every route that hands out a file is marked. */
import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { TAKES_A_COPY_KEY } from '../../platform/authz/require-permission.decorator.js';
import { ProgrammeImportController } from './import.controller.js';
import { ProgrammeExportController } from './programme-export.controller.js';

describe('the routes that hand out a programme file', () => {
  it.each([
    ['the XER export', ProgrammeExportController.prototype, 'xer'],
    ['the Project export', ProgrammeExportController.prototype, 'msp'],
    ['the baseline file', ProgrammeExportController.prototype, 'baseline'],
    ['the written-back import', ProgrammeImportController.prototype, 'export'],
  ])('marks %s as taking a copy', (_, controller, method) => {
    const handler = Object.getOwnPropertyDescriptor(controller, method)?.value as object;

    expect(Reflect.getMetadata(TAKES_A_COPY_KEY, handler)).toBe(true);
  });
});
