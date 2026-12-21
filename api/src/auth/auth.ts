import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import * as bcrypt from 'bcryptjs';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, Length, MaxLength } from 'class-validator';
import { eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit';
import { AuthUser, CurrentUser, Public } from '../common/decorators';
import { DB, type Database } from '../db/db.module';
import { memberships, organizations, users } from '../db/schema';
import { slugify } from '../orgs/slug';

const lower = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export class RegisterDto {
  @ApiProperty({ example: 'anna@acme.test' })
  @Transform(lower)
  @IsEmail()
  @MaxLength(320)
  email: string;

  @ApiProperty({ example: 'Anna Weber' })
  @IsString()
  @Length(1, 200)
  name: string;

  @ApiProperty({ minLength: 10 })
  @IsString()
  @Length(10, 128)
  password: string;

  @ApiProperty({ example: 'Acme GmbH', description: 'Name of the first organization' })
  @IsString()
  @Length(2, 200)
  organizationName: string;
}

export class LoginDto {
  @ApiProperty()
  @Transform(lower)
  @IsEmail()
  email: string;

  @ApiProperty()
  @IsString()
  @MaxLength(128)
  password: string;
}

// A real hash used when the email is unknown, so both paths take the same time.
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser', 10);

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  async register(dto: RegisterDto) {
    const passwordHash = await bcrypt.hash(dto.password, 12);
    try {
      return await this.db.transaction(async (tx) => {
        const [user] = await tx
          .insert(users)
          .values({ email: dto.email, name: dto.name, passwordHash })
          .returning({ id: users.id, email: users.email, name: users.name });
        const [org] = await tx
          .insert(organizations)
          .values({ name: dto.organizationName, slug: slugify(dto.organizationName) })
          .returning();
        await tx.insert(memberships).values({ orgId: org.id, userId: user.id, role: 'owner' });
        await this.audit.record(tx, {
          orgId: org.id,
          actorId: user.id,
          action: 'organization.created',
          entityType: 'organization',
          entityId: org.id,
          changes: { name: { from: null, to: org.name } },
        });
        return { user, organization: org, accessToken: await this.sign(user.id) };
      });
    } catch (err) {
      const e = err as { cause?: { constraint?: string } };
      if (e.cause?.constraint === 'users_email_key') {
        throw new ConflictException('Email already registered');
      }
      throw err;
    }
  }

  async login(dto: LoginDto) {
    const user = await this.db.query.users.findFirst({ where: eq(users.email, dto.email) });
    const ok = await bcrypt.compare(dto.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok || !user.isActive) throw new UnauthorizedException('Invalid email or password');
    return { accessToken: await this.sign(user.id) };
  }

  async me(userId: string) {
    const user = await this.db.query.users.findFirst({
      where: eq(users.id, userId),
      columns: { id: true, email: true, name: true, createdAt: true },
    });
    const orgs = await this.db
      .select({ id: organizations.id, name: organizations.name, slug: organizations.slug, role: memberships.role })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.orgId))
      .where(eq(memberships.userId, userId))
      .orderBy(organizations.name);
    return { ...user, organizations: orgs };
  }

  private sign(userId: string) {
    return this.jwt.signAsync({ sub: userId });
  }
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }
}
