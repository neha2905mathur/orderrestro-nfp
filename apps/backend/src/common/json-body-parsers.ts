import { PayloadTooLargeException } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { json, type NextFunction, type Request, type Response } from 'express';

export function configureJsonBodyParsers(app: NestExpressApplication) {
  // The AI assistant accepts base64 receipt and invoice images. Parse those
  // requests before the smaller default parser, which also retains webhook bytes.
  app.use('/api/v1/ai', json({ limit: process.env.AI_BODY_LIMIT ?? '12mb' }));
  // Menu items carry their dish photo inline as a base64 data URI (free hosting
  // has no persistent disk, see data-uri-upload.ts), so a normal phone photo
  // makes a body far past the 100kb default and the owner got "request entity
  // too large" just saving an item. Scoped to the menu routes so the rest of
  // the API keeps the small limit.
  app.use('/api/v1/menu', json({ limit: process.env.MENU_BODY_LIMIT ?? '6mb' }));
  app.useBodyParser('json', { limit: process.env.BODY_LIMIT ?? '100kb' });

  app.use((err: unknown, _req: Request, _res: Response, next: NextFunction) => {
    // Express identifies size rejections by type. Pass other errors through to Nest.
    if (
      err instanceof Error &&
      'type' in err &&
      err.type === 'entity.too.large'
    ) {
      return next(new PayloadTooLargeException(err.message));
    }
    next(err);
  });
}
