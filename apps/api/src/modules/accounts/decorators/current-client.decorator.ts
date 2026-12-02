import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export interface ClientPayload {
  id: string;
  email: string;
  isEmailVerified: boolean;
  sessionId: string;
}

/** Available after SessionGuard authenticates the request. */
export const CurrentClient = createParamDecorator(
  (_data: unknown, context: ExecutionContext): ClientPayload =>
    context.switchToHttp().getRequest<{ user: ClientPayload }>().user,
);
