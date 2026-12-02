import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AuthController } from './auth/auth.controller';
import { AccountsService, AccountsDatabase } from './accounts.service';
import { AuthService } from './auth/auth.service';
import { AccountsDatabase as AuthDatabase } from './auth/accounts.database';

@Module({
  imports: [BullModule.registerQueue({ name: 'accounts', defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 1000 } } })],
  controllers: [AuthController],
  providers: [AccountsDatabase, AccountsService, AuthDatabase, AuthService],
  exports: [AuthService],
})
export class AccountsModule {}
