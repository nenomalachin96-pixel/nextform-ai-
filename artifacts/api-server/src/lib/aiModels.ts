export type OpenAIModel = {
  provider: "openai";
  id: string;
  label: string;
  tokenParameter: "max_completion_tokens" | "max_tokens";
  maxOutputTokens: number;
  supportsStructuredOutput: boolean;
  recommended: boolean;
  reasoningEffort?: "none";
  automaticFallback?: boolean;
};

export const DEFAULT_AGENT_CHAT_MODEL = "gpt-4o-mini";
export const DEFAULT_AGENT_CHAT_FALLBACK_MODEL = "gpt-4.1-mini";

export type AgentProviderResolution = {
  provider: string;
  supported: boolean;
  inherited: boolean;
};

export function resolveAgentProvider(configuredProvider?: string | null): AgentProviderResolution {
  const provider = configuredProvider?.trim().toLowerCase();
  if (!provider) return { provider: "openai", supported: true, inherited: true };
  return provider === "openai"
    ? { provider: "openai", supported: true, inherited: false }
    : { provider: "unsupported", supported: false, inherited: false };
}

export const AI_MODELS: OpenAIModel[] = [
  {
    provider: "openai",
    id: "gpt-6-luna",
    label: "GPT-6 Luna",
    tokenParameter: "max_completion_tokens",
    maxOutputTokens: 4096,
    supportsStructuredOutput: true,
    recommended: true,
    reasoningEffort: "none",
    // New model selection must be explicit; extending the catalogue must not
    // silently change existing agents' provider requests or fallback chain.
    automaticFallback: false,
  },
  {
    provider: "openai",
    id: "gpt-4o-mini",
    label: "GPT-4o mini",
    tokenParameter: "max_completion_tokens",
    maxOutputTokens: 4096,
    supportsStructuredOutput: true,
    recommended: false,
  },
  {
    provider: "openai",
    id: "gpt-4.1-mini",
    label: "GPT-4.1 mini",
    tokenParameter: "max_completion_tokens",
    maxOutputTokens: 4096,
    supportsStructuredOutput: true,
    recommended: false,
  },
  {
    provider: "openai",
    id: "gpt-5-mini",
    label: "GPT-5 mini",
    tokenParameter: "max_completion_tokens",
    maxOutputTokens: 4096,
    supportsStructuredOutput: true,
    recommended: false,
  },
];

export const AI_PROVIDER_REGISTRY = {
  openai: {
    id: "openai" as const,
    label: "OpenAI",
    credentialSource: "OPENAI_API_KEY",
    models: AI_MODELS,
  },
};

export function getAiModel(modelId: string) {
  return AI_MODELS.find((model) => model.id === modelId) ?? null;
}

/** Stored as an agent's aiFallbackModel to disable every automatic model switch. */
export const NO_FALLBACK_MODEL = "none";

export function resolveAgentChatModelCandidates(
  configuredModel?: string | null,
  configuredFallback?: string | null,
): string[] {
  if (configuredFallback === NO_FALLBACK_MODEL) {
    const primary = AI_MODELS.find((model) => model.provider === "openai" && model.id === configuredModel)
      ?? AI_MODELS.find((model) => model.provider === "openai" && model.id === DEFAULT_AGENT_CHAT_MODEL);
    return primary ? [primary.id] : [];
  }
  const selected = new Set([configuredModel, configuredFallback]);
  const enabled = AI_MODELS.filter((model) => model.provider === "openai"
    && (model.automaticFallback !== false || selected.has(model.id)));
  if (enabled.length === 0) return [];

  const primary = enabled.find((model) => model.id === configuredModel)
    ?? enabled.find((model) => model.id === DEFAULT_AGENT_CHAT_MODEL)
    ?? enabled[0]!;
  const fallback = enabled.find((model) => model.id === configuredFallback && model.id !== primary.id)
    ?? enabled.find((model) => model.id === DEFAULT_AGENT_CHAT_FALLBACK_MODEL && model.id !== primary.id)
    ?? enabled.find((model) => model.id !== primary.id);

  return [
    primary.id,
    ...(fallback ? [fallback.id] : []),
    ...enabled.filter((model) => model.id !== primary.id && model.id !== fallback?.id).map((model) => model.id),
  ];
}
