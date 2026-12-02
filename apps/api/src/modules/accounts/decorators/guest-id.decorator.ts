import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export const GuestIdParam = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string | undefined =>
    context.switchToHttp().getRequest<{ cookies?: Record<string, string> }>().cookies?.guestId,
);
