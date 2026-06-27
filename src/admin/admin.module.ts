import { Module } from '@nestjs/common';
import { TurnModule } from '../turn/turn.module';
import { MetricsController } from './metrics.controller';
import { MetricsService } from './metrics.service';

@Module({
  imports: [TurnModule],
  controllers: [MetricsController],
  providers: [MetricsService],
})
export class AdminModule {}
