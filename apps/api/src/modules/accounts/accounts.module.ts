import { BullModule } from '@nestjs/bullmq';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AuthController } from './auth/auth.controller';
import { AccountsService, AccountsDatabase } from './accounts.service';
import { AuthService } from './auth/auth.service';
import { AccountsDatabase as AuthDatabase } from './auth/accounts.database';
import { GuestCookieMiddleware, SessionGuard } from './session';

@Module({
  imports: [BullModule.registerQueue({ name: 'accounts', defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 1000 } } })],
  controllers: [AuthController],
  providers: [AccountsDatabase, AccountsService, AuthDatabase, AuthService, SessionGuard, GuestCookieMiddleware],
  exports: [AuthService, SessionGuard, GuestCookieMiddleware],
})
export class AccountsModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(GuestCookieMiddleware).forRoutes(AuthController);
  }
}
