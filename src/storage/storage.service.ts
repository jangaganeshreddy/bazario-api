import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import type { Env } from '../config/env.js';

/**
 * Product-image uploads via Supabase Storage signed URLs: the client uploads
 * directly to storage (no large bodies through the API). Degrades gracefully —
 * when unconfigured, sellers can still pass image URLs directly on the product.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly client?: SupabaseClient;
  private readonly bucket: string;

  constructor(config: ConfigService<Env, true>) {
    const url = config.get('SUPABASE_URL', { infer: true });
    const key = config.get('SUPABASE_SERVICE_KEY', { infer: true });
    this.bucket = config.get('SUPABASE_BUCKET', { infer: true });
    if (url && key) this.client = createClient(url, key);
    else this.logger.warn('Supabase Storage not configured — image signing disabled.');
  }

  isConfigured(): boolean {
    return !!this.client;
  }

  async createSignedUpload(sellerId: string, filename: string) {
    if (!this.client) throw new ServiceUnavailableException('Image storage not configured');
    const safe = filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80);
    const path = `${sellerId}/${randomUUID()}-${safe}`;
    const { data, error } = await this.client.storage
      .from(this.bucket)
      .createSignedUploadUrl(path);
    if (error) throw new ServiceUnavailableException(error.message);
    const publicUrl = this.client.storage.from(this.bucket).getPublicUrl(path).data.publicUrl;
    return { uploadUrl: data.signedUrl, token: data.token, path, publicUrl };
  }
}
