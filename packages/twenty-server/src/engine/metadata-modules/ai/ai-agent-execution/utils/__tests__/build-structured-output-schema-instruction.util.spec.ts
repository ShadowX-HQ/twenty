import { type AgentResponseSchema } from 'twenty-shared/ai';

import { buildStructuredOutputSchemaInstruction } from 'src/engine/metadata-modules/ai/ai-agent-execution/utils/build-structured-output-schema-instruction.util';

describe('buildStructuredOutputSchemaInstruction', () => {
  it('mentions JSON and embeds the strict response schema', () => {
    const schema: AgentResponseSchema = {
      type: 'object',
      properties: {
        summary: { type: 'string' },
        score: { type: 'number' },
      },
    };

    const instruction = buildStructuredOutputSchemaInstruction(schema);

    expect(instruction).toContain('JSON');
    expect(instruction).toContain(
      JSON.stringify({
        type: 'object',
        properties: {
          summary: { type: 'string' },
          score: { type: 'number' },
        },
        required: ['summary', 'score'],
        additionalProperties: false,
      }),
    );
  });
});
