import { SetMetadata } from '@nestjs/common';

export const READ_BY_POST_KEY = 'authz:read-by-post';

/**
 * A read that travels by POST, so that what it names stays out of the address and of every log. A
 * suspended company may make it, as it may any other read. Never for a route that gives or changes
 * anything: an audit line is all it may write. Method level only.
 */
export const ReadByPost = (): MethodDecorator => SetMetadata(READ_BY_POST_KEY, true);
