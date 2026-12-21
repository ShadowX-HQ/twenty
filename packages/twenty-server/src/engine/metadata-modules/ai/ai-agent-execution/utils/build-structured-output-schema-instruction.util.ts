import { type AgentResponseSchema } from 'twenty-shared/ai';

import { buildStrictAgentResponseSchema } from 'src/engine/metadata-modules/ai/ai-agent-execution/utils/build-strict-agent-response-schema.util';

// Providers without native json_schema downgrade to json_object, which omits
// the schema and requires the word "JSON" in messages.
export const buildStructuredOutputSchemaInstruction = (
  schema: AgentResponseSchema,
): string =>
  `Respond with a single valid JSON object matching this JSON schema:\n${JSON.stringify(
    buildStrictAgentResponseSchema(schema),
  )}`;
