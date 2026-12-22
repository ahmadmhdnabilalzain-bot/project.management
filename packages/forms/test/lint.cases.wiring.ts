import { LINT_CODES } from '../src/index.js';
import { addField, label, mutate, type LintCase } from './lint.cases.helpers.js';
import { fieldOf, OPTIONS, sectionOf, validJson, type JsonObject } from './support.js';

/** Wiring, signature, location, commercial and field-consistency cases. */
export const WIRING_CASES: readonly LintCase[] = [
  {
    code: LINT_CODES.bindHostUnknown,
    name: 'an embedded form for an unregistered host',
    path: ['bind', 'host'],
    build: () =>
      mutate((d) => {
        d.bind = { mode: 'embedded', host: 'nonexistent', slots: ['a'] };
      }),
  },
  {
    code: LINT_CODES.audiencePartyUnknown,
    name: 'an unknown party in the audience',
    path: ['audience', 'parties', 3],
    build: () =>
      mutate((d) => {
        d.audience = { parties: ['contractor', 'subcontractor', 'consultant', 'martian'] };
      }),
  },
  {
    code: LINT_CODES.factUnknown,
    name: 'a fact that names no field',
    build: () =>
      mutate((d) => {
        d.facts = ['overall_result', 'ghost'];
      }),
  },
  {
    code: LINT_CODES.factType,
    name: 'free text flagged as a fact',
    build: () =>
      mutate((d) => {
        const f = fieldOf(d, 'location');
        f.type = 'text';
        delete f.primaryLocation;
        f.fact = true;
        d.facts = ['overall_result', 'location'];
      }),
  },
  {
    code: LINT_CODES.factMismatch,
    name: 'a listed fact without the field flag',
    build: () =>
      mutate((d) => {
        d.facts = ['overall_result', 'cover_ok'];
      }),
  },
  {
    code: LINT_CODES.factDuplicate,
    name: 'a fact listed twice',
    build: () =>
      mutate((d) => {
        d.facts = ['overall_result', 'overall_result'];
      }),
  },
  {
    code: LINT_CODES.signerPermissionUnknown,
    name: 'a signer permission outside the catalogue',
    build: () =>
      mutate((d) => {
        fieldOf(d, 'inspector_signature').signerPermission = 'wir:invent';
      }),
  },
  {
    code: LINT_CODES.workflowTemplateUnknown,
    name: 'a standalone form with an unregistered template',
    path: ['bind', 'workflowTemplateKey'],
    build: () =>
      mutate((d) => {
        d.bind = { mode: 'standalone', workflowTemplateKey: 'missing.template' };
      }),
  },
  {
    code: LINT_CODES.signatureTypedRequired,
    name: 'a drawn-only signature',
    build: () =>
      mutate((d) => {
        fieldOf(d, 'inspector_signature').methods = ['drawn'];
      }),
  },
  {
    code: LINT_CODES.sensitivityNotAllowed,
    name: 'an S2 field',
    build: () =>
      mutate((d) => {
        fieldOf(d, 'location').sensitivity = 'S2';
      }),
  },
  {
    code: LINT_CODES.computedDisabled,
    name: 'a computed field while computed fields are off',
    build: () => ({ input: validJson(), options: { ...OPTIONS, computedFieldsEnabled: false } }),
  },
  {
    code: LINT_CODES.primaryLocationMultiple,
    name: 'two primary locations',
    build: () =>
      mutate((d) => {
        addField(d, 'general', {
          key: 'second_location',
          type: 'location',
          label: label('Second'),
          primaryLocation: true,
        });
      }),
  },
  {
    code: LINT_CODES.geotagRequiresImage,
    name: 'a geotag on an attachment that accepts any file',
    build: () =>
      mutate((d) => {
        addField(d, 'general', {
          key: 'photo',
          type: 'attachment',
          label: label('Photo'),
          accept: 'any',
          requireGeotag: true,
        });
      }),
  },
  {
    code: LINT_CODES.moneyUnit,
    name: 'a money unit on a form with no commercial scope',
    build: () =>
      mutate((d) => {
        fieldOf(d, 'bar_dia_mm').unit = 'aed';
      }),
  },
  {
    code: LINT_CODES.moneyNamedField,
    name: 'a field called unit_price on a none form',
    build: () =>
      mutate((d) => {
        addField(d, 'general', { key: 'unit_price', type: 'text', label: label('Reference') });
      }),
  },
  {
    code: LINT_CODES.contractScopeUnavailable,
    name: 'a contract form where contract forms are not allowed yet',
    build: () => ({
      ...mutate((d) => {
        d.commercialScope = 'contract';
      }),
      options: { ...OPTIONS, contractFormsAllowed: false },
    }),
  },
  {
    code: LINT_CODES.requiredConflict,
    name: 'required and requiredWhen together',
    build: () =>
      mutate((d) => {
        fieldOf(d, 'bar_dia_mm').required = true;
      }),
  },
  {
    code: LINT_CODES.unitUnknown,
    name: 'a unit outside the catalogue',
    build: () =>
      mutate((d) => {
        fieldOf(d, 'bar_dia_mm').unit = 'furlong';
      }),
  },
  {
    code: LINT_CODES.boundsInvalid,
    name: 'a minimum above the maximum',
    build: () =>
      mutate((d) => {
        const f = fieldOf(d, 'bar_dia_mm');
        f.min = '50';
        f.max = '40';
      }),
  },
  {
    code: LINT_CODES.repeatRowLabelUnknown,
    name: 'a row label field the section does not have',
    build: () =>
      mutate((d) => {
        (sectionOf(d, 'lap_tests').repeat as JsonObject).rowLabelField = 'nope';
      }),
  },
];
