/**
 * The address a printed QR code carries (spec 01 R-24): 128 random bits that name no tenant,
 * project or drawing. Only the hash is stored, so a copy of the database yields no usable code.
 */
import { createHash, randomBytes } from 'node:crypto';

const TOKEN_BYTES = 16;
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{22}$/;

export const newScanToken = (): string => randomBytes(TOKEN_BYTES).toString('base64url');

export const isScanToken = (value: string): boolean => TOKEN_SHAPE.test(value);

export const scanTokenHash = (token: string): string =>
  createHash('sha256').update(token).digest('hex');
