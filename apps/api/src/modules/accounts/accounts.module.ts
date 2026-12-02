import { BullModule } from '@nestjs/bullmq';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { JwtModule } from '@nestjs/jwt';
import cookieParser from 'cookie-parser';
import { GuestMiddleware } from './guest/guest.middleware';
import { JwtStrategy } from './auth/strategies/jwt.strategy';
import { GoogleCallbackGuard, GoogleStrategy } from './auth/strategies/google.strategy';
import { SessionGuard } from './auth/guards/session.guard';
import { OriginGuard } from './auth/guards/origin.guard';
import { AuthController } from './auth/auth.controller';
import { AccountsService, AccountsDatabase } from './accounts.service';
import { AuthService } from './auth/auth.service';
import { AccountsDatabase as AuthDatabase } from './auth/accounts.database';
import { MeController } from './me/me.controller';
import { MeService } from './me/me.service';

@Module({
  imports: [PassportModule, JwtModule.register({}), BullModule.registerQueue({ name: 'accounts', defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 1000 } } })],
  controllers: [AuthController, MeController],
  providers: [
    AccountsDatabase,
    AccountsService,
    AuthDatabase,
    AuthService,
    MeService,
    JwtStrategy,
    GoogleStrategy,
    GoogleCallbackGuard,
    SessionGuard,
    OriginGuard,
    GuestMiddleware,
  ],
  exports: [AuthService, SessionGuard, PassportModule],
})
export class AccountsModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void { consumer.apply(cookieParser(), GuestMiddleware).forRoutes('*'); }
}
