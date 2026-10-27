import { fail } from "./workspace";

export type SocialPlatform = "instagram" | "tiktok";

export interface SocialProviderProfile {
  externalAccountId: string;
  accountName: string;
  metrics: Record<string, number>;
}

export interface SocialPublishResult {
  externalPostId: string;
  publishedAt: Date;
  metrics: Record<string, number>;
}

/**
 * Providers must obtain OAuth credentials through a server-side integration.
 * Tokens are deliberately absent from this interface and are never persisted.
 */
export interface SocialProviderAdapter {
  readonly name: string;
  supports(platform: SocialPlatform): boolean;
  configured(): boolean;
  syncProfile(platform: SocialPlatform): Promise<SocialProviderProfile>;
  publish(input: {
    platform: SocialPlatform;
    externalAccountId: string;
    content: string;
  }): Promise<SocialPublishResult>;
}

// No provider is connected yet. Do not synthesize profiles, metrics, or publish results.
const adapters: readonly SocialProviderAdapter[] = [];

export function socialProviderFor(platform: SocialPlatform): SocialProviderAdapter {
  const provider = adapters.find((candidate) => candidate.supports(platform) && candidate.configured());
  if (!provider) fail(503, "SOCIAL_PROVIDER_NOT_CONFIGURED");
  return provider;
}

export function socialProviderName(platform: SocialPlatform): string | null {
  return adapters.find((candidate) => candidate.supports(platform) && candidate.configured())?.name ?? null;
}

export function hasSocialProvider(platform: SocialPlatform): boolean {
  return socialProviderName(platform) !== null;
}
