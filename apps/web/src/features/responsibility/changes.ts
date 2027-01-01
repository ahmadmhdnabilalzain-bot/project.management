import type { ChangeResponsibilityRequest, CreateResponsibilityRequest } from '@pm/contracts';

/** What a person can ask for on the page. */
export type Change =
  | { readonly type: 'add'; readonly body: CreateResponsibilityRequest }
  | {
      readonly type: 'edit';
      readonly rowId: string;
      readonly rowVersion: number;
      readonly body: ChangeResponsibilityRequest;
    }
  | {
      readonly type: 'retire';
      readonly rowId: string;
      readonly rowVersion: number;
      readonly reason: string;
    };
