import {
  addContractPartyRoute,
  appendContractDateRoute,
  createContractRoute,
  getContractDatesRoute,
  getContractRoute,
  getContractValueRoute,
  listContractPartiesRoute,
  listContractPartyChoicesRoute,
  listContractsRoute,
  putContractValueRoute,
  removeContractPartyRoute,
  updateContractRoute,
  type ContractDatesView,
  type ContractListItem,
  type ContractPartyChoice,
  type ContractValueView,
  type RouteContract,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal } from './fake-api';

export interface FakeContracts {
  contracts?: readonly ContractListItem[];
  choices?: readonly ContractPartyChoice[];
  dates?: ContractDatesView;
  /** What the value route says of a contract: its value, `'not-entered'`, else a refusal. */
  values?: Record<string, ContractValueView | 'not-entered'>;
  /** Makes every change fail; reading still works. */
  refuseChanges?: Error;
  /** Errors answered once each, in order, by the named operation; after them it works. */
  failOnce?: Record<string, Error[]>;
}

export const NO_DATES: ContractDatesView = {
  contractId: null,
  lastSeq: 0,
  initialCompletionDate: null,
  currentCompletionDate: null,
  adjustments: [],
};

const header = ({ parties: _parties, ...contract }: ContractListItem) => contract;

/** The contract routes at the client's edge, following the contracts of `@pm/contracts`. */
export function fakeContracts(server: FakeContracts = {}) {
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    const { operationId } = route;
    const ok = (data: unknown, status = 200) => Promise.resolve({ status, data });
    const contracts = server.contracts ?? [];
    const contractId = options.params?.['contractId'] ?? '';
    const record = contracts.find((one) => one.id === contractId);
    const notFound = () => Promise.reject(refusal(404, 'NOT_FOUND', operationId));
    const failure = server.failOnce?.[operationId]?.shift();
    if (failure) return Promise.reject(failure);
    switch (operationId) {
      case listContractsRoute.operationId:
        return ok({ items: contracts, nextCursor: null });
      case getContractRoute.operationId:
        return record ? ok(header(record)) : notFound();
      case listContractPartiesRoute.operationId:
        return record ? ok({ items: record.parties }) : notFound();
      case listContractPartyChoicesRoute.operationId:
        return ok({ items: server.choices ?? [] });
      case getContractDatesRoute.operationId:
        return ok(server.dates ?? { ...NO_DATES, contractId });
      case getContractValueRoute.operationId: {
        const value = server.values?.[contractId];
        if (value === 'not-entered') return notFound();
        return value
          ? ok(value)
          : Promise.reject(refusal(403, 'CONTRACT_VALUE_NOT_SHOWN', operationId));
      }
      case createContractRoute.operationId:
      case updateContractRoute.operationId:
      case addContractPartyRoute.operationId:
      case removeContractPartyRoute.operationId:
      case putContractValueRoute.operationId:
      case appendContractDateRoute.operationId:
        if (server.refuseChanges) return Promise.reject(server.refuseChanges);
        return ok(contracts[0] ? header(contracts[0]) : {}, 201);
      default:
        return Promise.reject(new Error(`Not faked: ${operationId}`));
    }
  });
  return { client: { call } as unknown as ApiClient, call };
}
