import { ConfigService } from '@nestjs/config';
import type { Env } from './env.validation';

/**
 * Typed accessor so `config.get('PORT')` is fully type-safe across the app.
 * Usage: constructor(private readonly config: AppConfigService) {}
 */
export type AppConfigService = ConfigService<Env, true>;
