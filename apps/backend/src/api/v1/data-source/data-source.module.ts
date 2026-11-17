import { Module } from '@nestjs/common';
import { DataSourceAuthorizedController } from './authorized/data-source.authorized.controller';
import { DataSourceAuthorizedService } from './authorized/data-source.authorized.service';
import { DataSourceConnectService } from './authorized/data-source.connect.service';
import { DataSourceHealthService } from './authorized/data-source-health.service';
import { DataSourceImpactService } from './authorized/data-source-impact.service';
import { NotificationCoreModule } from '../notification/core/notification-core.module';

@Module({
  // The outbox, for the "data source down / back" notices.
  imports: [NotificationCoreModule],
  controllers: [DataSourceAuthorizedController],
  providers: [
    DataSourceAuthorizedService,
    DataSourceConnectService,
    DataSourceHealthService,
    DataSourceImpactService,
  ],
  // MODEL-SERVE-001-T15. `ModelInputStatusAuthorizedService` reads live PI
  // tag quality for a model's feature tags through `tagsCurrentById`, which
  // already owns source resolution, the PI-only refusal, and credential
  // decryption — exported so that stays one implementation.
  exports: [DataSourceConnectService],
})
export class DataSourceModule {}
