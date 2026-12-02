import { BullModule } from '@nestjs/bullmq';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import cookieParser from 'cookie-parser';
import { AuthController } from './auth/auth.controller';
import { AccountsDatabase } from './auth/accounts.database';
import { AuthService } from './auth/auth.service';
import { GoogleCallbackGuard, GoogleStrategy } from './auth/strategies/google.strategy';
import { JwtStrategy } from './auth/strategies/jwt.strategy';
import { OriginGuard } from './auth/guards/origin.guard';
import { SessionGuard } from './auth/guards/session.guard';
import { GuestMiddleware } from './guest/guest.middleware';
import { AddressesController } from './addresses/addresses.controller';
import { AddressesService } from './addresses/addresses.service';
import { PreferencesController } from './preferences/preferences.controller';
import { PreferencesService } from './preferences/preferences.service';
import { AccountsDatabase as AccountsDatabaseAlias, AccountsService } from './accounts.service';
import { MeController } from './me/me.controller';
import { MeService } from './me/me.service';

@Module({
  imports: [
    PassportModule,
    JwtModule.register({}),
    BullModule.registerQueue({
      name: 'accounts',
      defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 1000 } },
    }),
  ],
  controllers: [AuthController, MeController, AddressesController, PreferencesController],
  providers: [
    AccountsDatabase,
    AccountsDatabaseAlias,
    AccountsService,
    AddressesService,
    PreferencesService,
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
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(cookieParser(), GuestMiddleware).forRoutes('*');
  }
}
