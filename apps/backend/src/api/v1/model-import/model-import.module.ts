import { Module } from '@nestjs/common';
import { DatasetDraftModule } from '../dataset-draft/dataset-draft.module';
import { ModelRunModule } from '../model-run/model-run.module';
import { TrainningContainerModule } from '../trainning-container/trainning-container.module';
import { ModelServingModule } from '../model-serving/model-serving.module';
import { ModelImportInspectController } from './authorized/model-import.inspect.controller';
import { ModelImportInspectService } from './authorized/model-import-inspect.service';
import { ModelImportAdminController } from './authorized/model-import.admin.controller';
import { ModelImportApprovalAuthorizedService } from './authorized/model-import-approval.authorized.service';
import { ModelImportAuthorizedController } from './authorized/model-import.authorized.controller';
import { ModelImportAuthorizedService } from './authorized/model-import.authorized.service';

/**
 * MODEL-IMPORT. Lets a user bring a trained scikit-learn Pipeline into the
 * Create Model flow. Imports `DatasetDraftModule` for its exported draft
 * service: the raw dataset is built with the dataset wizard's own server
 * steps, not a second storage path.
 */
@Module({
  imports: [
    DatasetDraftModule,
    ModelRunModule,
    TrainningContainerModule,
    ModelServingModule,
  ],
  controllers: [
    ModelImportAuthorizedController,
    ModelImportAdminController,
    ModelImportInspectController,
  ],
  providers: [
    ModelImportAuthorizedService,
    ModelImportApprovalAuthorizedService,
    ModelImportInspectService,
  ],
})
export class ModelImportModule {}
