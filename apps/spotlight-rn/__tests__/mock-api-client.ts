import {
  MockSpotlightRepository,
} from '../../../packages/api-client/src/spotlight/repository';

export * from '../../../packages/api-client/src/spotlight/mock-data';
export * from '../../../packages/api-client/src/spotlight/types';
export * from '../../../packages/api-client/src/spotlight/meta-feed-mock-data';
export * from '../../../packages/api-client/src/spotlight/meta-feed-wire';
export * from '../../../packages/api-client/src/spotlight/spotlight-events';
export * from '../../../packages/api-client/src/spotlight/assistant-wire';
export * from '../../../packages/api-client/src/spotlight/smart-search-wire';
export * from '../../../packages/api-client/src/spotlight/assistant-mock-data';
export * from '../../../packages/api-client/src/spotlight/vendor-wire';
export * from '../../../packages/api-client/src/spotlight/grading-analysis-mock-data';
export * from '../../../packages/api-client/src/spotlight/grading-plan-mock-data';
export * from '../../../packages/api-client/src/spotlight/grading-plan-wire';
export {
  MockSpotlightRepository,
  SpotlightRepositoryRequestError,
  buildWatchKey,
  isServerBusyError,
  isSpotlightRepositoryRequestError,
} from '../../../packages/api-client/src/spotlight/repository';
export type { SpotlightRepository } from '../../../packages/api-client/src/spotlight/repository';

export class HttpSpotlightRepository extends MockSpotlightRepository {
  constructor(_baseUrl: string) {
    super();
  }
}
