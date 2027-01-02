import {
  acceptCommentActionRoute,
  cancelInspectionRoute,
  completeCommentActionRoute,
  createInspectionRoute,
  editInspectionRoute,
  getInspectionRoute,
  inspectionChoicesRoute,
  inspectionSlotRoute,
  listInspectionsRoute,
  MATERIAL_INSPECTION,
  newInspectionAttemptRoute,
  putCommentActionsRoute,
  putInspectionChecklistRoute,
  submitInspectionRoute,
} from '@pm/contracts';
import { createContext, useContext, type ComponentType } from 'react';

/** The routes one kind of inspection is read and changed through. */
const WORK_ROUTES = {
  list: listInspectionsRoute,
  choices: inspectionChoicesRoute,
  get: getInspectionRoute,
  create: createInspectionRoute,
  edit: editInspectionRoute,
  checklist: putInspectionChecklistRoute,
  submit: submitInspectionRoute,
  book: inspectionSlotRoute,
  newAttempt: newInspectionAttemptRoute,
  cancel: cancelInspectionRoute,
  commentActions: putCommentActionsRoute,
  complete: completeCommentActionRoute,
  accept: acceptCommentActionRoute,
};

export type InspectionRoutes = typeof WORK_ROUTES;

/** What differs between work and material inspections on these screens. */
export interface InspectionKindUi {
  readonly isMaterial: boolean;
  readonly routes: InspectionRoutes;
  /** Keeps the two kinds apart in the query cache. */
  readonly cacheKey: 'inspections' | 'material-inspections';
  /** The block of `quality.json` with the words of the register. */
  readonly words: 'inspections' | 'materials';
  readonly newTitle: 'inspection.newTitle' | 'materials.newTitle';
  readonly listTo: '/projects/$projectId/quality' | '/projects/$projectId/quality/materials';
  readonly recordTo:
    | '/projects/$projectId/quality/inspections/$inspectionId'
    | '/projects/$projectId/quality/materials/$inspectionId';
}

export const WORK: InspectionKindUi = {
  isMaterial: false,
  routes: WORK_ROUTES,
  cacheKey: 'inspections',
  words: 'inspections',
  newTitle: 'inspection.newTitle',
  listTo: '/projects/$projectId/quality',
  recordTo: '/projects/$projectId/quality/inspections/$inspectionId',
};

export const MATERIAL: InspectionKindUi = {
  isMaterial: true,
  // Same answers under its own paths. A material body is a work body with the delivery added, and
  // the client sends a body as it is given one, so the types of the work routes serve both.
  routes: MATERIAL_INSPECTION as unknown as InspectionRoutes,
  cacheKey: 'material-inspections',
  words: 'materials',
  newTitle: 'materials.newTitle',
  listTo: '/projects/$projectId/quality/materials',
  recordTo: '/projects/$projectId/quality/materials/$inspectionId',
};

const KindContext = createContext(WORK);

export const useInspectionKind = (): InspectionKindUi => useContext(KindContext);

/** A page of these screens, showing material inspections. */
export const asMaterialPage = (Page: ComponentType) =>
  function MaterialPage() {
    return (
      <KindContext value={MATERIAL}>
        <Page />
      </KindContext>
    );
  };
