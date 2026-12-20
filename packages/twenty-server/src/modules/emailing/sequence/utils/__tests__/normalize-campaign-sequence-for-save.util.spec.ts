import { type CampaignSequenceDefinition } from 'twenty-shared/types';
import {
  convertCampaignSequenceToWorkflowVersionContent,
  EMAIL_DOCUMENT_SCHEMA_VERSION,
  isValidUuid,
  parseEmailDocument,
} from 'twenty-shared/utils';
import {
  isWorkflowValidationIssueBlockingSave,
  validateWorkflowStructure,
} from 'twenty-shared/workflow';

import {
  normalizeCampaignEmailBodyTemplate,
  normalizeCampaignSequenceForSave,
} from 'src/modules/emailing/sequence/utils/normalize-campaign-sequence-for-save.util';

describe('normalizeCampaignSequenceForSave', () => {
  it('converts plain text email bodies into stamped TipTap documents', () => {
    const { serialized, document } = normalizeCampaignEmailBodyTemplate(
      'Hi {{name.firstName | default: "there"}},\n\nQuick question about your site.',
    );

    expect(document).not.toBeNull();
    expect(document?.attrs?.schemaVersion).toBe(EMAIL_DOCUMENT_SCHEMA_VERSION);
    expect(document?.attrs?.canvasTheme).toBeDefined();
    expect(document?.content).toHaveLength(2);

    const reparsed = parseEmailDocument(JSON.parse(serialized));

    expect(reparsed.success).toBe(true);
  });

  it('stamps existing serialized TipTap JSON bodies without double-wrapping', () => {
    const rawDoc = JSON.stringify({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Hello {{name.firstName}}' }],
        },
      ],
    });

    const { document } = normalizeCampaignEmailBodyTemplate(rawDoc);

    expect(document?.attrs?.schemaVersion).toBe(EMAIL_DOCUMENT_SCHEMA_VERSION);
    expect(document?.content).toHaveLength(1);
  });

  it('remaps short step IDs to UUIDs, collects variables, auto-positions steps, and passes workflow validation', () => {
    const sequence: CampaignSequenceDefinition = {
      schemaVersion: 1,
      entryStepId: 'step-email',
      steps: [
        {
          id: 'step-email',
          type: 'SEND_EMAIL',
          name: 'Initial Email',
          position: null,
          delayBefore: { mode: 'IMMEDIATE' },
          nextStepIds: ['step-cond'],
          settings: {
            senderType: 'ROTATION_GROUP',
            rotationGroupId: '11111111-1111-4111-8111-111111111111',
            subject: 'Quick note for {{name.firstName}}',
            bodyTemplate:
              'Hi {{name.firstName}}, best regards {{sender.firstName}}',
            trackOpens: true,
            trackClicks: true,
          },
        },
        {
          id: 'step-cond',
          type: 'CONDITION',
          name: 'Email Opened?',
          position: null,
          delayBefore: {
            mode: 'DURATION',
            days: 2,
            hours: 0,
            minutes: 0,
            countBusinessDaysOnly: false,
          },
          nextStepIds: [],
          settings: {
            branches: [
              {
                id: 'branch-yes',
                label: 'Opened',
                predicate: {
                  kind: 'EMAIL_OPENED',
                  targetStepId: 'step-email',
                },
                nextStepIds: ['step-li-conn'],
              },
              {
                id: 'branch-else',
                label: 'Else',
                predicate: { kind: 'ELSE' },
                nextStepIds: ['step-li-dm'],
              },
            ],
          },
        },
        {
          id: 'step-li-conn',
          type: 'SEND_LINKEDIN_CONNECTION',
          name: 'Connect',
          position: null,
          delayBefore: { mode: 'IMMEDIATE' },
          nextStepIds: [],
          settings: {
            rotationGroupId: '22222222-2222-4222-8222-222222222222',
            noteTemplate: 'Hi {{fullName}}, let us connect',
            ifAlreadyConnected: 'SKIP_TO_NEXT',
          },
        },
        {
          id: 'step-li-dm',
          type: 'SEND_LINKEDIN_DM',
          name: 'Follow up DM',
          position: null,
          delayBefore: { mode: 'IMMEDIATE' },
          nextStepIds: [],
          settings: {
            rotationGroupId: '22222222-2222-4222-8222-222222222222',
            bodyTemplate: 'Following up, {{jobTitle | default: "friend"}}',
            ifNotConnected: 'SKIP_STEP',
          },
        },
      ],
    };

    const result = normalizeCampaignSequenceForSave(sequence);

    expect(result.variablesUsed).toEqual([
      'fullName',
      'jobTitle',
      'name.firstName',
      'sender.firstName',
    ]);

    expect(isValidUuid(result.sequence.entryStepId ?? '')).toBe(true);
    for (const step of result.sequence.steps) {
      expect(isValidUuid(step.id)).toBe(true);
    }

    const emailStep = result.sequence.steps.find(
      (step) => step.name === 'Initial Email',
    )!;
    const condStep = result.sequence.steps.find(
      (step) => step.name === 'Email Opened?',
    )!;
    const connStep = result.sequence.steps.find(
      (step) => step.name === 'Connect',
    )!;
    const dmStep = result.sequence.steps.find(
      (step) => step.name === 'Follow up DM',
    )!;

    expect(result.sequence.entryStepId).toBe(emailStep.id);
    expect(emailStep.nextStepIds).toEqual([condStep.id]);
    expect(emailStep.position).toEqual({ x: 0, y: 160 });
    expect(condStep.position).toEqual({ x: 0, y: 320 });
    expect(connStep.position?.x).not.toBe(dmStep.position?.x);
    expect(connStep.position?.y).toBe(480);
    expect(dmStep.position?.y).toBe(480);

    if (condStep.type === 'CONDITION') {
      expect(condStep.settings.branches[0]?.predicate).toEqual({
        kind: 'EMAIL_OPENED',
        targetStepId: emailStep.id,
      });
    }

    const workflowContent = convertCampaignSequenceToWorkflowVersionContent({
      sequence: result.sequence,
      triggerName: 'Campaign Audience',
    });
    const validation = validateWorkflowStructure(workflowContent);
    const malformedErrors = validation.errors.filter(
      isWorkflowValidationIssueBlockingSave,
    );

    expect(malformedErrors).toEqual([]);
  });

  it('preserves existing valid UUID step IDs unchanged', () => {
    const existingStepId = '33333333-3333-4333-8333-333333333333';
    const sequence: CampaignSequenceDefinition = {
      schemaVersion: 1,
      entryStepId: existingStepId,
      steps: [
        {
          id: existingStepId,
          type: 'SEND_EMAIL',
          name: 'Keep UUID',
          position: { x: 0, y: 160 },
          delayBefore: { mode: 'IMMEDIATE' },
          nextStepIds: [],
          settings: {
            senderType: 'EMAIL_GROUP',
            fromAddress: 'hi@example.com',
            subject: 'Hello',
            bodyTemplate: 'Body text',
            trackOpens: true,
            trackClicks: true,
          },
        },
      ],
    };

    const result = normalizeCampaignSequenceForSave(sequence);

    expect(result.sequence.entryStepId).toBe(existingStepId);
    expect(result.sequence.steps[0]?.id).toBe(existingStepId);
  });
});
