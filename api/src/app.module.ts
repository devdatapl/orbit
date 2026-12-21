import { Controller, Get, Inject, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ApiTags } from '@nestjs/swagger';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { sql } from 'drizzle-orm';
import { AuditController, AuditService } from './audit/audit';
import { AuthController, AuthService } from './auth/auth';
import { Public } from './common/decorators';
import { JwtAuthGuard, OrgPermissionGuard } from './common/guards';
import { AllExceptionsFilter, RequestIdMiddleware } from './common/http';
import { DB, DbModule, type Database } from './db/db.module';
import { OrgsController, OrgsService } from './orgs/orgs';
import { ProjectsController, ProjectsService } from './projects/projects';
import { TasksController, TasksService } from './tasks/tasks';
import { TeamsController, TeamsService } from './teams/teams';

@ApiTags('health')
@Controller('health')
class HealthController {
  constructor(@Inject(DB) private readonly db: Database) {}

  @Public()
  @Get()
  async check() {
    await this.db.execute(sql`select 1`);
    return { status: 'ok' };
  }
}

function jwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET must be set and at least 32 characters long');
  }
  return secret;
}

@Module({
  imports: [
    DbModule,
    JwtModule.registerAsync({
      global: true,
      useFactory: () => ({
        secret: jwtSecret(),
        // e.g. '1h', '15m'; typed as ms StringValue by @nestjs/jwt
        signOptions: { expiresIn: (process.env.JWT_EXPIRES_IN ?? '1h') as `${number}h` },
      }),
    }),
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: Number(process.env.RATE_LIMIT_PER_MINUTE ?? 300) }],
      // Evaluated per request; e2e tests create many accounts from one IP.
      skipIf: () => process.env.DISABLE_RATE_LIMIT === 'true',
    }),
  ],
  controllers: [
    HealthController,
    AuthController,
    OrgsController,
    TeamsController,
    ProjectsController,
    TasksController,
    AuditController,
  ],
  providers: [
    AuditService,
    AuthService,
    OrgsService,
    TeamsService,
    ProjectsService,
    TasksService,
    // Order matters: rate limit -> authenticate -> resolve tenant + check permission.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: OrgPermissionGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestIdMiddleware).forRoutes('*');
  }
}
