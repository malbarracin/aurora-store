import { BullModule, InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Module, OnApplicationBootstrap } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { Job, Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';

interface ExampleData { correlationId: string }

@Processor('example')
class ExampleProcessor extends WorkerHost {
  constructor(@Inject(PinoLogger) private readonly logger: PinoLogger) { super(); }
  async process(job: Job<ExampleData>): Promise<void> {
    this.logger.info({ correlationId: job.data.correlationId, jobId: job.id }, 'Example job completed');
  }
}

@Injectable()
class ExampleProducer implements OnApplicationBootstrap {
  constructor(@InjectQueue('example') private readonly queue: Queue<ExampleData>) {}
  async onApplicationBootstrap(): Promise<void> {
    await this.queue.add('example', { correlationId: randomUUID() });
  }
}

@Module({ imports: [BullModule.registerQueue({ name: 'example', defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 1000 }, removeOnFail: false } })], providers: [ExampleProcessor, ExampleProducer] })
export class ExampleModule {}
