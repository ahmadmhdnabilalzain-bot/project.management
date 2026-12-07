import { Global, Module } from '@nestjs/common';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { ObjectStorage } from './object-storage.js';
import { S3ObjectStorage } from './s3-object-storage.js';
import { UnconfiguredObjectStorage } from './unconfigured-object-storage.js';

@Global()
@Module({
  providers: [
    {
      provide: ObjectStorage,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): ObjectStorage =>
        config.storage === undefined
          ? new UnconfiguredObjectStorage()
          : new S3ObjectStorage(config.storage),
    },
  ],
  exports: [ObjectStorage],
})
export class StorageModule {}
