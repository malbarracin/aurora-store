import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AccountsService, AccountsDatabase } from './accounts.service';

@Module({
  imports: [BullModule.registerQueue({ name: 'accounts', defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 1000 }, removeOnFail: false } })],
  controllers: [AuthController],
  providers: [AccountsDatabase, AccountsService],
})
export class AccountsModule {}
