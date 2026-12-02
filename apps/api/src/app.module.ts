import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { correlationId } from './common/correlation';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { CorrelationIdInterceptor } from './common/interceptors/correlation-id.interceptor';
import { Environment, validateEnvironment } from './config/env';
import { HealthModule } from './health/health.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { PromotionsModule } from './modules/promotions/promotions.module';
import { PrismaModule } from './prisma/prisma.module';
import { ExampleModule } from './queue/example.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '../../.env'], validate: validateEnvironment }),
    LoggerModule.forRoot({ pinoHttp: { genReqId: (req) => { const id = correlationId(req); req.headers['x-correlation-id'] = id; return id; }, customProps: (req) => ({ correlationId: req.id }), redact: ['req.headers', 'res.headers'], serializers: { req: (req) => ({ id: req.id, method: req.method }), res: (res) => ({ statusCode: res.statusCode }) } } }),
    ThrottlerModule.forRootAsync({ inject: [ConfigService], useFactory: (config: ConfigService<Environment, true>) => ({ errorMessage: 'Too Many Requests', throttlers: [{ ttl: config.get('THROTTLE_TTL', { infer: true }) * 1000, limit: config.get('THROTTLE_LIMIT', { infer: true }) }] }) }),
    BullModule.forRootAsync({ inject: [ConfigService], useFactory: (config: ConfigService<Environment, true>) => { const url = new URL(config.get('REDIS_URL', { infer: true })); return { connection: { host: url.hostname, port: Number(url.port || 6379), username: url.username || undefined, password: url.password || undefined, db: Number(url.pathname.slice(1) || 0), ...(url.protocol === 'rediss:' ? { tls: {} } : {}) } }; } }),
    PrismaModule,
    HealthModule,
    CatalogModule,
    PromotionsModule,
    ExampleModule,
  ],
  providers: [ { provide: APP_FILTER, useClass: AllExceptionsFilter }, { provide: APP_GUARD, useClass: ThrottlerGuard }, { provide: APP_INTERCEPTOR, useClass: CorrelationIdInterceptor } ],
})
export class AppModule {}
