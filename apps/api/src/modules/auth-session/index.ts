export { AuthSessionModule } from './auth-session.module.js';
// The one mapping from a stored seat to a policy principal, for code that acts outside a request.
export { principalFor, type SeatPrincipal } from './domain/participation.js';
export { locationIdsOf } from './domain/role-conditions.js';
export { ParticipationRepository } from './repositories/participation.repository.js';
