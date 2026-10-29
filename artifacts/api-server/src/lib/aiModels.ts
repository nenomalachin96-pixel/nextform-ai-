export type OpenAIModel = {
  provider: "openai";
  id: string;
  label: string;
  tokenParameter: "max_completion_tokens" | "max_tokens";
  maxOutputTokens: number;
  supportsStructuredOutput: boolean;
  recommended: boolean;
};

export const AI_MODELS: OpenAIModel[] = [
  {
    provider: "openai",
    id: "gpt-5-mini",
    label: "GPT-5 mini",
    tokenParameter: "max_completion_tokens",
    maxOutputTokens: 4096,
    supportsStructuredOutput: true,
    recommended: true,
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
    id: "gpt-4o-mini",
    label: "GPT-4o mini",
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
