import { BadRequestException } from '@nestjs/common';
import { memoryStorage } from 'multer';
import type { Request } from 'express';
import type { FileFilterCallback } from 'multer';

// Free-tier hosting has an ephemeral filesystem: files written to disk vanish
// on the next deploy. Small images (menu dish photos, rating photos) are
// therefore returned as base64 data URIs and stored in Postgres instead of
// /uploads. The browser downscales to 800px JPEG before uploading, so the
// bytes that arrive here are normally well under 300 KB; the cap is set high
// enough that an un-compressed phone photo (3-5 MB) is never rejected with a
// bare "file too large" instead of the item saving.
const MAX_BYTES = 8 * 1024 * 1024;
const OK_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export const dataUriImageUploadOptions = {
  storage: memoryStorage(),
  limits: { fileSize: MAX_BYTES },
  fileFilter: (_req: Request, file: Express.Multer.File, cb: FileFilterCallback) => {
    if (!OK_MIME.has(file.mimetype)) {
      return cb(new BadRequestException('Use a jpg, png, webp or gif picture (max 8 MB)'));
    }
    cb(null, true);
  },
};

function signatureOk(b: Buffer): boolean {
  if (b.length < 12) return false;
  const jpg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  const gif = b.subarray(0, 4).toString('latin1') === 'GIF8';
  const webp = b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP';
  return jpg || png || gif || webp;
}

/** Validates magic bytes and returns the image as a data URI for DB storage. */
export function toDataUri(file: Express.Multer.File): string {
  if (!file.buffer || file.buffer.length === 0) throw new BadRequestException('Empty file');
  if (!signatureOk(file.buffer)) throw new BadRequestException('That file is not a valid picture');
  return `data:${file.mimetype};base64,${file.buffer.toString('base64')}`;
}
