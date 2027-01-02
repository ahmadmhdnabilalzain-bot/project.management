import 'reflect-metadata';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { RequestMethod, type Type } from '@nestjs/common';
import { API_ROUTES, COMPANY_ROUTES } from '../api-routes.js';
import { COMPANY_ROUTE_KEY } from '../platform/authz/company-route.decorator.js';
import { toFrameworkPath } from '../platform/http/route.decorator.js';
import { z } from 'zod';
import { isStageGated } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { AUTHORISED_IN_SERVICE_KEY } from '../platform/authz/authorised-in-service.decorator.js';
import { IS_PUBLIC_KEY } from '../platform/authz/public.decorator.js';
import { OWN_DATA_KEY } from '../platform/authz/require-own-data.decorator.js';
import {
  type PermissionRequirement,
  REQUIRE_PERMISSION_KEY,
  TAKES_A_COPY_KEY,
} from '../platform/authz/require-permission.decorator.js';
import { REFERENCE_KEY } from '../platform/authz/require-reference.decorator.js';
import { allControllers as controllers } from '../../test/support/all-controllers.js';

/**
 * Every route a registry controller serves is either permission checked or public for a
 * written reason. The global guard refuses anything else, so an undeclared route is a
 * route nobody can use.
 */
const PUBLIC_ROUTES: Readonly<Record<string, string>> = {
  'DisabledIngestController.ingest':
    'Attendance is off: no user session, only a valid device signature gets 503 instead of 404.',
  'DisabledIngestController.quarantine': 'Attendance is off: as for ingest.',
  'ModuleSwitchesController.getDisabledModules':
    'Ids of switched-off modules only, which the refusing routes reveal anyway.',
  'BackchannelLogoutController.backchannelLogout':
    'The identity provider calls it: the signed logout token is the authority.',
  'AuthController.login': 'Starts sign-in, so there is no principal yet; rate limited.',
  'AuthController.stepUp':
    "Raises the caller's own session; requires an active one itself; rate limited.",
  'AuthController.callback':
    'The identity provider returns here; checked against the single-use login transaction.',
  'InvitationController.preview':
    'No principal yet: the invitation token is the proof; CSRF and rate limited.',
  'InvitationController.start':
    'No principal yet: the invitation token is the proof; CSRF and rate limited.',
  'AuthController.getSession': "Reports the caller's own session; checks the cookie itself.",
  'AuthController.logout': "Ends the caller's own session; checks cookie and CSRF itself.",
  'AuthController.listSessions': "The caller's own sessions only; checks the cookie itself.",
  'AuthController.revokeSession':
    "The caller's own sessions only; checks cookie, CSRF and a recent sign-in.",
  'AuthController.revokeOtherSessions':
    "The caller's own sessions only; checks cookie, CSRF and a recent sign-in.",
  'AccountController.list': "The caller's own projects only; requires an active session itself.",
  'AccountController.get': "The caller's own seat only; requires an active session itself.",
  'AccountController.draftKey':
    "The key of the caller's own drafts; requires an active session itself.",
  'AccountController.choose':
    "Chooses among the caller's own companies; checks cookie and CSRF itself.",
  'AttendanceIngestController.ingest':
    'Device request: no user session, the service verifies the signature.',
  'AttendanceIngestController.quarantine':
    'Device request: no user session, the service verifies the signature.',
  'HealthController.getHealth': 'Liveness probe, returns no tenant data.',
  'HealthController.getReady': 'Readiness probe, returns no tenant data.',
  'OpenApiController.getDocument': 'The published API description, no tenant data.',
};

/** Signed-in routes whose permission depends on the record: where each one calls `decide()`. */
const SERVICE_AUTHORISED_ROUTES: Readonly<Record<string, string>> = {
  'SearchController.search':
    'SearchService: each module returns only the records its own register and page show the caller.',
  'WorkflowDecisionController.decide':
    'StepDecisionService.authorise: the permission of the step and outcome, 404 when hidden.',
  'SignatureChallengeController.create':
    'StepDecisionService.assertMaySign: the decision permission of the step, then signature:create.',
  'WorkflowDecisionController.reassign':
    "StepReassignService.assertMayReassign: approval_step:reassign on the step's company, 404 when hidden.",
  'ExportController.create':
    "ExportService.permitted: the module of the list is on, then the list's own right.",
  'ExportController.get':
    'ExportService.own: the job of the person who asked, 404 for anyone else.',
  'ExportController.download':
    "ExportService.download: the person's own job, then the list's right again, then an audit line.",
  'AuthorityController.saveProfile':
    'AuthorityProfileService.save: a host-company seat that may approve or accept; 403 without noc:view.',
  'AuthorityController.refresh':
    'AuthorityProfileService.refresh: a host-company seat that may approve or accept; 403 without noc:view.',
  'AuthorityController.patch':
    "AuthorityRegisterService.patch: the host's administrator sets the obtainer; the host or the obtaining company (noc:edit) answers applicability; 403 without noc:view.",
  'AuthorityController.requestWaiver':
    "AuthorityWaiverService.request: the host's administrator or the obtaining company (noc:edit); 403 without noc:view.",
  'TenderController.list':
    'TenderService.list: tender_package:view; the database shows members only.',
  'TenderController.get': 'TenderService.get: 404 unless on the tender, then tender_package:view.',
  'TenderController.create':
    'TenderService.assertMayCreate: tender_package:create and the party type that runs the kind.',
  'TenderController.change':
    'TenderService.change: 404 unless on the tender, then tender_package:edit.',
  'VariationController.list':
    'VariationReads.list: variation:view; row security hides the drafts of other companies.',
  'DeviationController.list': 'DeviationService.list: deviation:view; the register holds no money.',
  'DeviationController.get': 'DeviationService.get: deviation:view.',
  'DeviationController.create':
    'DeviationService.create: deviation:create, and the kinds the company may raise.',
  'DeviationController.edit':
    'DeviationService.edit: deviation:edit, and the company that raised it.',
  'DeviationController.withdraw':
    'DeviationService.withdraw: deviation:edit, and the company that raised it.',
  'DeviationController.supersede':
    'DeviationService.supersede: deviation:review; the database asks for a reviewer on the contract.',
  'DeviationController.startAssessment':
    'DeviationService.lock: deviation:review, and a consultant of the main contract.',
  'DeviationCostController.read':
    'DeviationCostService.read: the money side of the contract, deviation:view.',
  'DeviationCostController.put':
    'DeviationCostService.put: the money side, deviation:edit and the contractor.',
  'VariationController.get': 'VariationService.get: variation:view; 404 for a hidden draft.',
  'VariationController.create':
    'VariationService.create: variation:create, and the contractor of that main contract.',
  'VariationController.edit':
    'VariationService.edit: variation:edit, and the company that raised it.',
  'VariationController.serveEarlyWarning':
    'VariationService.serveEarlyWarning: variation:edit, and the company that raised it.',
  'VariationController.submit':
    'VariationService.submit: variation:submit, and the company that raised it.',
  'VariationController.recall':
    'VariationService.recall: variation:submit, and the company that raised it.',
  'VariationController.withdraw':
    'VariationService.withdraw: variation:edit, and the company that raised it.',
  'VariationMoneyController.price':
    'VariationMoneyService.mayOpenPrice: the money side of the contract with contract:view_value.',
  'VariationMoneyController.setPrice':
    'VariationMoneyService.setPrice: the money side, variation:edit and the raising contractor.',
  'VariationMoneyController.costEntries':
    'VariationMoneyService.mayOpenPrice: the money side of the contract with contract:view_value.',
  'VariationMoneyController.policy':
    'VariationMoneyService.mayOpenPolicy: the money side of the contract with contract:view_value.',
  'VariationMoneyController.setPolicy':
    'VariationMoneyService.setPolicy: the money side, the employer and contract:edit.',
  'InvitationController.list':
    'TenderService.requireReadable: 404 unless on the tender, then tender_invitation:view.',
  'InvitationController.invite':
    'InvitationService.assertMayInvite: 404 unless on the tender, then tender_invitation:create.',
  'InvitationController.remove':
    'TenderService.requireEditable: 404 unless on the tender, then tender_invitation:edit.',
  'IssueController.issue':
    'IssueService.issue: 404 unless on the tender, then tender_package:issue.',
  'PackageController.items':
    'PackageService.documents: 404 unless on the tender, then tender_package:view.',
  'PackageController.replaceItems':
    'TenderService.requireEditable: 404 unless on the tender, then tender_package:edit.',
  'PackageController.criteria':
    'PackageService.criteria: 404 unless on the tender, then tender_package:view.',
  'PackageController.replaceCriteria':
    'TenderService.requireEditable: 404 unless on the tender, then tender_package:edit.',
  'PackageController.boqItems':
    'PackageService.boqItems: 404 unless on the tender, then tender_package:view.',
  'PackageController.replaceBoqItems':
    'TenderService.requireEditable: 404 unless on the tender, then tender_package:edit.',
  'CloseoutItemController.list':
    'CloseoutItemService.list: closeout:view; the package is read by every company.',
  'BoqController.addItem':
    'BoqService.addItem: boq:edit; row security gives only the company’s own bills.',
  'BoqController.create':
    'BoqService.create: boq:create; a contract only one the company is a party to.',
  'BoqController.get': 'BoqService.get: boq:view.',
  'BoqController.importItems': 'BoqImportService.load: boq:edit.',
  'BoqController.importPrices': 'BoqPriceService.load: boq:edit_price.',
  'BoqController.items': 'BoqService.items: boq:view.',
  'BoqController.list':
    'BoqService.list: boq:view; row security gives only the company’s own bills.',
  'BoqController.listPrices': 'BoqPriceService.list: boq:view_price.',
  'BoqController.putPrice': 'BoqPriceService.put: boq:edit_price.',
  'BoqController.removeItem': 'BoqService.removeItem: boq:edit.',
  'BoqController.updateItem': 'BoqService.updateItem: boq:edit.',
  'CloseoutItemController.create':
    'CloseoutItemService.create: closeout:create; a contractor only for itself.',
  'CloseoutItemController.generate':
    'CloseoutItemService.generate: closeout:create; a contractor only for itself.',
  'CloseoutItemController.get': 'CloseoutItemService.get: closeout:view.',
  'CloseoutItemController.update':
    'CloseoutItemService.update: closeout:edit on the provider; required needs closeout:approve.',
  'CloseoutItemController.setApplicability':
    'CloseoutItemService.setApplicability: closeout:approve.',
  'CloseoutItemController.submit':
    'CloseoutSubmissionService.submit: closeout:submit, and only the providing company.',
  'HandoverController.getSettings': 'HandoverSettingsService.get: closeout:view.',
  'HandoverController.updateSettings': 'HandoverSettingsService.update: closeout:admin.',
  'HandoverController.list': 'HandoverAttestationService.list: toc:view.',
  'HandoverController.record': 'HandoverAttestationService.record: toc:approve.',
  'HandoverController.revoke': 'HandoverAttestationService.revoke: toc:approve.',
  'PaymentClaimController.list':
    'PaymentClaimService.list: ipc:view; row security gives only claims the company holds.',
  'PaymentClaimController.create':
    'PaymentClaimService.create: ipc:create, and the contractor of that main contract.',
  'PaymentClaimController.get':
    'PaymentClaimService.get: ipc:view; 404 unless the company holds the claim.',
  'PaymentClaimController.act':
    'PaymentClaimService.act: the permission of the step and the place on the contract.',
  'PaymentClaimController.changeDue':
    'PaymentClaimService.changeDue: ipc:submit, and the contractor that raised the claim.',
  'PaymentClaimController.amount':
    'PaymentClaimAmountService.mayOpen: ipc:view_amount, and the company that raised the claim.',
  'PaymentClaimController.setAmount':
    'PaymentClaimAmountService.write: ipc:edit, and the company that raised the claim.',
  'TermsController.list': 'TermsService.list: contract:view; 404 unless a party of the contract.',
  'TermsController.create': 'TermsService.create: contract:edit, and the money side.',
  'TermsController.listMoney':
    'TermsService.listMoney: the money side and the amounts right; each reading is audited.',
  'TermsController.createMoney': 'TermsService.createMoney: contract:edit, and the money side.',
  'NoticesController.list':
    'NoticesService.list: contract_notice:view; row security gives the caller’s contracts.',
  'NoticesController.create':
    'NoticesService.create: contract_notice:create, a party, served on other parties only.',
  'NoticesController.get':
    'NoticesService.get: contract_notice:view; 404 unless a party of its contract.',
  'NoticesController.close':
    'NoticesService.close: contract_notice:edit; a recipient records the reply, the sender withdraws.',
  'ContractEventsController.list':
    'ContractEventsService.list: contract_event:view; 404 unless a party of the contract.',
  'ContractEventsController.create':
    'ContractEventsService.create: contract_event:create, and a party of the contract.',
  'CertificateController.list':
    'CertificateService.list: ipc:view_amount; row security gives the company’s own only.',
  'CertificateController.create':
    'CertificateService.create: ipc:create, and the contractor of the main contract.',
  'CertificateController.get':
    'CertificateService.get: ipc:view_amount and boq:view_price; 404 unless the company’s own.',
  'CertificateController.save': 'CertificateService.save: ipc:edit, and the company’s own draft.',
  'CertificateController.issue':
    'CertificateService.issue: ipc:submit, and the company’s own draft.',
  'SubcontractController.list':
    'SubcontractService.list: subcontract:view; only the subcontracts the company employs.',
  'SubcontractController.get':
    'SubcontractService.get: subcontract:view; 404 unless the company employs it.',
  'SubcontractController.addTerms':
    'SubcontractService.addTerms: subcontract:edit, and the employer of the subcontract.',
  'SubcontractController.raise':
    'BackChargeService.raise: back_charge:create, and the employer of the subcontract.',
  'BackChargeController.get': 'BackChargeService.get: back_charge:view; 404 unless the employer.',
  'BackChargeController.change': 'BackChargeService.change: back_charge:edit, and the employer.',
  'BackChargeController.notify': 'BackChargeService.notify: back_charge:edit, and the employer.',
  'BackChargeController.answer': 'BackChargeService.answer: back_charge:approve, and the employer.',
  'BackChargeController.withdraw':
    'BackChargeService.withdraw: back_charge:close, and the employer.',
  'ContractController.list':
    'contractRequest: any participant of the project reads headers, which hold no amount.',
  'ContractController.get':
    'contractRequest: any participant of the project reads headers, which hold no amount.',
  'ContractController.parties':
    'contractRequest: any participant of the project reads headers, which hold no amount.',
  'ContractController.partyChoices':
    'register.partyChoices: decisions.may(contract:create or contract:edit), else 403',
  'ContractController.create':
    'ContractCommands.create: contract:create, then the register: whose employer, which stage.',
  'ContractController.update':
    'ContractRegisterService.writable: contract:edit as the active employer, 404 for no contract.',
  'ContractController.addParty':
    'ContractCommands.addParty: contract:edit, then ContractRegisterService.writable.',
  'ContractController.removeParty':
    'ContractRegisterService.writable: contract:edit as the active employer, 404 for no contract.',
  'ContractDateController.ofProject':
    'contractRequest: any participant of the project reads the completion date, no amount.',
  'ContractDateController.ofContract':
    'contractRequest: any participant of the project reads the completion date, no amount.',
  'ContractDateController.append':
    'ContractCommands.appendDate: contract:edit, then ContractRegisterService.writable.',
  'ContractMoneyController.value':
    'ContractMoneyService.assertShown: a contracting role and contract:view_value.',
  'ContractMoneyController.setValue':
    'ContractMoneyService.assertShown: a contracting role and contract:view_value.',
  'ContractMoneyController.authority':
    'ContractMoneyService.assertShown: a contracting role and contract:view_value.',
  'ContractMoneyController.setAuthority':
    'ContractMoneyService.assertShown: a contracting role and contract:view_value.',
};

/** Routes whose answer holds a link through which no file leaves, each with why. */
const LINKS_THAT_HAND_OUT_NOTHING: Readonly<Record<string, string>> = {
  'AttachmentController.create': 'An upload slot: the link only takes a file in.',
};

/** Whether the answer has a `url` field anywhere in it. */
function holdsAUrl(schema: z.ZodType | undefined): boolean {
  if (schema === undefined) return false;
  const walk = (node: unknown): boolean => {
    if (typeof node !== 'object' || node === null) return false;
    const { properties } = node as { properties?: Record<string, unknown> };
    return properties?.['url'] !== undefined || Object.values(node).some(walk);
  };
  return walk(z.toJSONSchema(schema, { unrepresentable: 'any' }));
}

interface Route {
  readonly name: string;
  readonly isPublic: boolean;
  readonly hasPermission: boolean;
  readonly inService: boolean;
}

function routesOf(controller: Type<unknown>): Route[] {
  const prototype = controller.prototype as object;
  return Object.getOwnPropertyNames(prototype)
    .filter((key) => key !== 'constructor')
    .map((key) => ({ key, handler: Reflect.get(prototype, key) as object }))
    .filter(({ handler }) => Reflect.getMetadata('path', handler) !== undefined)
    .map(({ key, handler }) => ({
      name: `${controller.name}.${key}`,
      isPublic: Reflect.getMetadata(IS_PUBLIC_KEY, handler) === true,
      inService: Reflect.getMetadata(AUTHORISED_IN_SERVICE_KEY, handler) === true,
      hasPermission:
        Reflect.getMetadata(REQUIRE_PERMISSION_KEY, handler) !== undefined ||
        Reflect.getMetadata(REQUIRE_PERMISSION_KEY, controller) !== undefined ||
        Reflect.getMetadata(OWN_DATA_KEY, handler) !== undefined ||
        Reflect.getMetadata(REFERENCE_KEY, handler) !== undefined,
    }));
}

const routes = controllers.flatMap(routesOf);

describe('company routes', () => {
  // A route without a project is closed unless it is declared here (RULINGS 15).
  it('are exactly the ones listed, each also permission checked', () => {
    const declared = controllers.flatMap((controller) => {
      const prototype = controller.prototype as object;
      return Object.getOwnPropertyNames(prototype)
        .map((key) => Reflect.get(prototype, key) as object)
        .filter(
          (handler) =>
            typeof handler === 'function' &&
            Reflect.getMetadata(COMPANY_ROUTE_KEY, handler) === true,
        )
        .map((handler) => ({
          path: String(Reflect.getMetadata('path', handler)),
          method: Number(Reflect.getMetadata('method', handler)),
          hasPermission: Reflect.getMetadata(REQUIRE_PERMISSION_KEY, handler) !== undefined,
        }));
    });

    expect(declared.filter((route) => !route.hasPermission)).toEqual([]);
    expect(
      declared.map((route) => `${RequestMethod[route.method] ?? ''} ${route.path}`).sort(),
    ).toEqual(
      COMPANY_ROUTES.map(
        (route) => `${route.method.toUpperCase()} ${toFrameworkPath(route.path)}`,
      ).sort(),
    );
  });
});

/**
 * Routes whose service authorises cannot carry the copy mark (the two exclude each other), so each
 * one under a copy's path says here what it records itself, or that it hands nothing out.
 */
const COPIES_RECORDED_IN_SERVICE: Readonly<Record<string, string>> = {
  'ExportController.create': 'Hands out nothing: it asks for a file and writes export.requested.',
  'ExportController.get': 'Hands out nothing: the state of the job, no rows and no link.',
  'ExportController.download':
    'ExportService.download writes export.downloaded, noting a suspended reader, before signing.',
};

describe('route authorisation', () => {
  // The session reads a seat from the project of the path (RULINGS 15): a permission checked
  // route without one, and not declared otherwise, refuses every signed-in person.
  it('leaves no permission checked route without a way to a principal', () => {
    const unreachable = controllers.flatMap((controller) => {
      const prototype = controller.prototype as object;
      const base = String(Reflect.getMetadata('path', controller) ?? '');
      return Object.getOwnPropertyNames(prototype)
        .map((key) => ({ key, handler: Reflect.get(prototype, key) as object }))
        .filter(
          ({ handler }) =>
            typeof handler === 'function' &&
            Reflect.getMetadata(REQUIRE_PERMISSION_KEY, handler) !== undefined &&
            ![COMPANY_ROUTE_KEY, OWN_DATA_KEY, REFERENCE_KEY, IS_PUBLIC_KEY].some(
              (marker) => Reflect.getMetadata(marker, handler) !== undefined,
            ) &&
            !`${base}/${String(Reflect.getMetadata('path', handler))}`.includes(':projectId'),
        )
        .map(({ key }) => `${controller.name}.${key}`);
    });

    expect(unreachable).toEqual([]);
  });

  it('walks every controller file of the application', () => {
    const files = readdirSync(fileURLToPath(new URL('..', import.meta.url)), {
      recursive: true,
      encoding: 'utf8',
    }).filter((file) => file.endsWith('.controller.ts'));

    expect(controllers).toHaveLength(files.length);
  });

  it('gives every route a permission or a reasoned public marker', () => {
    const undeclared = routes
      .filter((route) => !route.hasPermission && !route.isPublic && !route.inService)
      .map((route) => route.name);

    expect(undeclared).toEqual([]);
  });

  it('lists exactly the routes their service authorises, each with where it decides', () => {
    const inService = routes.filter((route) => route.inService).map((route) => route.name);

    expect(inService.sort()).toEqual(Object.keys(SERVICE_AUTHORISED_ROUTES).sort());
  });

  it('has every route that hands out a copy say so, by its permission or a mark', () => {
    const unmarked = controllers.flatMap((controller) => {
      const prototype = controller.prototype as object;
      return Object.getOwnPropertyNames(prototype)
        .filter((key) => key !== 'constructor')
        .map((key) => ({ key, handler: Reflect.get(prototype, key) as object }))
        .filter(({ handler }) =>
          /(download|export)/.test(String(Reflect.getMetadata('path', handler))),
        )
        .filter(({ handler }) => {
          const requirement = Reflect.getMetadata(REQUIRE_PERMISSION_KEY, handler) as
            { permission: string } | undefined;
          return (
            Reflect.getMetadata(TAKES_A_COPY_KEY, handler) !== true &&
            !/:(download|export)$/.test(requirement?.permission ?? '')
          );
        })
        .map(({ key }) => `${controller.name}.${key}`)
        .filter((name) => !(name in COPIES_RECORDED_IN_SERVICE));
    });

    expect(unmarked).toEqual([]);
    // Only a route its service authorises may be recorded there.
    const inService = new Set(routes.filter((route) => route.inService).map((route) => route.name));
    expect(Object.keys(COPIES_RECORDED_IN_SERVICE).filter((name) => !inService.has(name))).toEqual(
      [],
    );
  });

  // By what the answer holds, not by the path: a link can be handed out under any name.
  it('has every route that answers with a file link say so too', () => {
    const handlers = new Map(
      controllers.flatMap((controller) => {
        const prototype = controller.prototype as object;
        return Object.getOwnPropertyNames(prototype)
          .map((key) => ({ key, handler: Reflect.get(prototype, key) as object }))
          .filter(
            ({ key, handler }) =>
              key !== 'constructor' && Reflect.getMetadata('path', handler) !== undefined,
          )
          .map(({ key, handler }) => [
            `${RequestMethod[Number(Reflect.getMetadata('method', handler))] ?? ''} ${String(Reflect.getMetadata('path', handler))}`,
            { name: `${controller.name}.${key}`, handler },
          ]);
      }),
    );
    const answersWithALink = API_ROUTES.filter((route) =>
      Object.entries(route.responses).some(
        ([status, { schema }]) => status.startsWith('2') && holdsAUrl(schema),
      ),
    ).map((route) => {
      const found = handlers.get(`${route.method.toUpperCase()} ${toFrameworkPath(route.path)}`);
      if (found === undefined) throw new Error(`No handler serves ${route.operationId}.`);
      return found;
    });

    const unmarked = answersWithALink
      .filter(({ name, handler }) => {
        const requirement = Reflect.getMetadata(REQUIRE_PERMISSION_KEY, handler) as
          { permission: string } | undefined;
        return (
          !(name in LINKS_THAT_HAND_OUT_NOTHING) &&
          !(name in COPIES_RECORDED_IN_SERVICE) &&
          Reflect.getMetadata(TAKES_A_COPY_KEY, handler) !== true &&
          !/:(download|export)$/.test(requirement?.permission ?? '')
        );
      })
      .map(({ name }) => name);

    expect(answersWithALink.length).toBeGreaterThan(
      Object.keys(LINKS_THAT_HAND_OUT_NOTHING).length,
    );
    expect(unmarked).toEqual([]);
  });

  it('lists exactly the public routes, each with its reason', () => {
    const publicRoutes = routes.filter((route) => route.isPublic).map((route) => route.name);

    expect(publicRoutes.sort()).toEqual(Object.keys(PUBLIC_ROUTES).sort());
  });
});

/**
 * Tender design section 2.2: the routes the project stage can refuse. A new write route either
 * appears here, after checking that its family in `stage-gate.ts` is right, or needs no gate.
 */
const STAGE_GATED_ROUTES: readonly string[] = [
  // Planned progress: a baseline, its import and its approval.
  'BaselineController.acknowledge',
  'BaselineController.approve',
  'BaselineController.lock',
  'BaselineController.sendBack',
  'BaselineController.submit',
  'BaselineImportController.commit',
  'BaselineImportController.create',
  'BaselineImportController.get',
  'BaselineImportController.validate',
  // Blockers are site records: raising one, editing it and every step of its life cycle.
  'BlockerController.acknowledge',
  'BlockerController.cancel',
  'BlockerController.choices',
  'BlockerController.confirm',
  'BlockerController.edit',
  'BlockerController.escalate',
  'BlockerController.raise',
  'BlockerController.reassign',
  'BlockerController.redate',
  'BlockerController.reopen',
  'BlockerController.resolve',
  // Drawings are design work: registering and every move, from the design stage.
  'DrawingController.confirmConversion',
  'DrawingController.create',
  'DrawingController.createRevision',
  'DrawingController.issue',
  // What the add form offers: read with the right to add, so refused when adding is.
  'DrawingController.options',
  'DrawingController.publish',
  'DrawingController.share',
  'DrawingController.withdraw',
  'DrawingController.withdrawToWip',
  // A note is written on a drawing: the same stages as the drawing.
  'DrawingNotesController.remove',
  'DrawingNotesController.save',
  'DrawingNotesController.share',
  'DrawingNotesController.start',
  // As the work package choices: a read under `submittal:create`.
  // Work inspections are site records: raising, answering, sending, booking and cancelling.
  'InspectionController.accept',
  'InspectionController.cancel',
  'InspectionController.commentActions',
  'InspectionController.complete',
  'InspectionController.create',
  'InspectionController.edit',
  'InspectionController.newAttempt',
  'InspectionController.submit',
  'LocationController.list',
  // Non-conformance reports are site records, as inspections are.
  'NcrController.acknowledge',
  'NcrController.close',
  'NcrController.create',
  'NcrController.edit',
  'NcrController.effectiveness',
  'NcrController.issue',
  'NcrController.rectified',
  'NcrController.reinspection',
  'NcrController.respond',
  'NcrController.withdraw',
  'NcrCostController.decide',
  'NcrCostController.decideWithoutContract',
  // Checking a draft's files is a step of sending it.
  'PrecheckController.run',
  // Progress is a site record: from construction, or from early works.
  'ProgressController.record',
  'ProgressController.verify',
  // Requests for information are submissions too.
  'RfiController.answer',
  'RfiController.close',
  'RfiController.create',
  'RfiController.issue',
  // A read under `rfi:create`: at a stage that accepts no request there is nobody to pick.
  'RfiController.openAnswerFiles',
  'RfiController.parties',
  'RfiController.redirect',
  'RfiController.removeAnswerFile',
  'RfiController.reopen',
  'RfiController.reply',
  'RfiController.requestClarification',
  'RfiController.update',
  'RfiController.void',
  // Its permission (`dsr:edit`) is gated, but it writes typed weather only, which the gate exempts
  // by record type. `site-weather-entries.integration.test.ts` writes at `appointment`.
  'SiteController.putEntry',
  // Submittals are submissions: from award, or from design with early works (tender design 2.2).
  // Contacts and sends belong to the submissions of a project.
  'SubcontractorSendController.addContact',
  'SubcontractorSendController.confirmContact',
  'SubcontractorSendController.retireContact',
  'SubcontractorSendController.send',
  'SubmittalController.confirmDrawing',
  'SubmittalController.create',
  'SubmittalController.recall',
  'SubmittalController.removeFile',
  'SubmittalController.setFile',
  'SubmittalController.startRevision',
  'SubmittalController.submit',
  'SubmittalController.update',
  'SubmittalController.withdraw',
  // A read under `submittal:create`: at a stage that accepts no submittal there is none to prepare.
  'WorkPackageController.list',
];

describe('the stage gate over the routes', () => {
  const gated = controllers.flatMap((controller) =>
    routesOf(controller)
      .filter(({ name }) => {
        const handler = Reflect.get(
          controller.prototype as object,
          name.split('.')[1] ?? '',
        ) as object;
        const requirement = (Reflect.getMetadata(REQUIRE_PERMISSION_KEY, handler) ??
          Reflect.getMetadata(REQUIRE_PERMISSION_KEY, controller)) as
          PermissionRequirement | undefined;
        return requirement !== undefined && isStageGated(requirement.permission);
      })
      .map(({ name }) => name),
  );

  it('lists every route the stage can refuse', () => {
    expect([...gated].sort()).toEqual(STAGE_GATED_ROUTES);
  });
});
