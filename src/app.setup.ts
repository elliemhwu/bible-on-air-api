import { ValidationPipe, VersioningType } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { UPLOAD_DIR } from './uploads/upload-storage';

/** Pipes, prefix and versioning shared by the server and the e2e tests */
export function configureApp(app: NestExpressApplication): NestExpressApplication {
  // Uploaded images live on local disk (a Docker volume in production)
  app.useStaticAssets(UPLOAD_DIR, { prefix: '/uploads' });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.setGlobalPrefix('api');
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: '1',
  });
  return app;
}
