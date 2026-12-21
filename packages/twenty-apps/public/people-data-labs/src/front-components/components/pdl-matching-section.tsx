import { isNonEmptyString } from '@sniptt/guards';
import { useState } from 'react';
import {
  enqueueSnackbar,
  getApplicationVariable,
} from 'twenty-sdk/front-component';
import { isDefined } from 'twenty-sdk/utils';
import { Section } from 'twenty-ui/components/layout';
import { IconAdjustments } from 'twenty-ui/icon';
import { Select } from 'twenty-ui/primitives/input';
import { Card } from 'twenty-ui/primitives/surfaces';

import { DEFAULT_MIN_LIKELIHOOD } from 'src/constants/default-min-likelihood';
import {
  DEFAULT_PDL_BATCHES_PER_MINUTE,
  PDL_BATCHES_PER_MINUTE_ENV_VAR_NAME,
  PDL_PACING_PRESETS,
} from 'src/constants/pdl-batches-per-minute';
import { PDL_COMPANY_MIN_LIKELIHOOD_ENV_VAR_NAME } from 'src/constants/pdl-company-min-likelihood-env-var-name';
import { PDL_COMPANY_REQUIRED_FIELD_OPTIONS } from 'src/constants/pdl-company-required-field-options';
import { PDL_COMPANY_REQUIRED_FIELDS_ENV_VAR_NAME } from 'src/constants/pdl-company-required-fields-env-var-name';
import { PDL_PERSON_MIN_LIKELIHOOD_ENV_VAR_NAME } from 'src/constants/pdl-person-min-likelihood-env-var-name';
import { PDL_PERSON_REQUIRED_FIELD_OPTIONS } from 'src/constants/pdl-person-required-field-options';
import { PDL_PERSON_REQUIRED_FIELDS_ENV_VAR_NAME } from 'src/constants/pdl-person-required-fields-env-var-name';
import { PdlRequiredFieldsSelect } from 'src/front-components/components/pdl-required-fields-select';
import { SettingsOptionCardContent } from 'src/front-components/components/settings-option-card-content';
import { SettingsPacingField } from 'src/front-components/components/settings-pacing-field';
import { StyledSettingsSectionStack } from 'src/front-components/components/styled-settings-section-stack';
import { saveApplicationVariables } from 'src/front-components/utils/save-application-variables';

const MATCH_PRESETS = [
  {
    value: 'permissive',
    label: 'Permissive (1/10)',
    likelihood: 1,
    description: 'Maximizes match rate; may return lower-confidence matches.',
  },
  {
    value: 'balanced',
    label: 'Balanced (2/10)',
    likelihood: DEFAULT_MIN_LIKELIHOOD,
    description: 'Recommended default balancing coverage and accuracy.',
  },
  {
    value: 'strict',
    label: 'Strict (5/10)',
    likelihood: 5,
    description: 'Only accepts higher-confidence matches.',
  },
] as const;

const readMinLikelihood = (variableName: string) => {
  const raw = getApplicationVariable(variableName)?.trim();
  const parsed = Number(raw);

  return isNonEmptyString(raw) && Number.isFinite(parsed)
    ? parsed
    : DEFAULT_MIN_LIKELIHOOD;
};

const resolvePreset = (personValue: number, companyValue: number) => {
  if (personValue !== companyValue) {
    return 'custom';
  }

  return (
    MATCH_PRESETS.find((preset) => preset.likelihood === personValue)?.value ??
    'custom'
  );
};

export const PdlMatchingSection = () => {
  const [personLikelihood, setPersonLikelihood] = useState(() =>
    readMinLikelihood(PDL_PERSON_MIN_LIKELIHOOD_ENV_VAR_NAME),
  );
  const [companyLikelihood, setCompanyLikelihood] = useState(() =>
    readMinLikelihood(PDL_COMPANY_MIN_LIKELIHOOD_ENV_VAR_NAME),
  );
  const [isSaving, setIsSaving] = useState(false);

  const selectedPreset = resolvePreset(personLikelihood, companyLikelihood);
  const items = [
    ...MATCH_PRESETS.map((preset) => ({
      value: preset.value,
      label: preset.label,
    })),
    ...(selectedPreset === 'custom'
      ? [{ value: 'custom', label: `Custom (${personLikelihood}/${companyLikelihood})` }]
      : []),
  ];

  const activePreset = MATCH_PRESETS.find(
    (preset) => preset.value === selectedPreset,
  );

  const save = async (updates: { key: string; value: string }[]) => {
    setIsSaving(true);

    try {
      await saveApplicationVariables(updates);

      return true;
    } catch {
      await enqueueSnackbar({
        message: 'Could not save the setting. Try again.',
        variant: 'error',
      });

      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const handlePresetChange = async (nextValue: string | null) => {
    if (!isDefined(nextValue) || nextValue === selectedPreset) {
      return;
    }

    const preset = MATCH_PRESETS.find(
      (candidate) => candidate.value === nextValue,
    );

    if (!preset) {
      return;
    }

    const previousPerson = personLikelihood;
    const previousCompany = companyLikelihood;

    setPersonLikelihood(preset.likelihood);
    setCompanyLikelihood(preset.likelihood);

    const saved = await save([
      {
        key: PDL_PERSON_MIN_LIKELIHOOD_ENV_VAR_NAME,
        value: String(preset.likelihood),
      },
      {
        key: PDL_COMPANY_MIN_LIKELIHOOD_ENV_VAR_NAME,
        value: String(preset.likelihood),
      },
    ]);

    if (!saved) {
      setPersonLikelihood(previousPerson);
      setCompanyLikelihood(previousCompany);
    }
  };

  return (
    <Section.Root>
      <Section.Header
        title="Matching & Pacing"
        description="Choose how confident a match must be, which fields it must include, and how fast bulk enrichments run."
      />
      <StyledSettingsSectionStack>
        <Card.Root fullWidth>
          <SettingsOptionCardContent
            Icon={IconAdjustments}
            title="Match confidence"
            description={
              activePreset?.description ??
              'Using custom thresholds set previously. Pick a preset to unify them.'
            }
          >
            <Select.Root<string>
              items={items}
              value={selectedPreset}
              onValueChange={(value) => void handlePresetChange(value)}
            >
              <Select.Trigger
                size="sm"
                aria-label="Match confidence"
                disabled={isSaving}
              >
                <Select.Value />
                <Select.Icon />
              </Select.Trigger>
              <Select.Portal>
                <Select.Positioner
                  align="end"
                  sideOffset={4}
                  alignItemWithTrigger={false}
                >
                  <Select.Popup>
                    {items.map((item) => (
                      <Select.Item key={item.value} value={item.value}>
                        <Select.ItemText>{item.label}</Select.ItemText>
                        <Select.ItemIndicator />
                      </Select.Item>
                    ))}
                  </Select.Popup>
                </Select.Positioner>
              </Select.Portal>
            </Select.Root>
          </SettingsOptionCardContent>
        </Card.Root>

        <PdlRequiredFieldsSelect
          label="Required fields for people matches"
          description="A match is used only if it has all of these fields. Workflow selections take precedence."
          variableName={PDL_PERSON_REQUIRED_FIELDS_ENV_VAR_NAME}
          options={PDL_PERSON_REQUIRED_FIELD_OPTIONS}
          onSave={save}
        />

        <PdlRequiredFieldsSelect
          label="Required fields for company matches"
          description="A match is used only if it has all of these fields. Workflow selections take precedence."
          variableName={PDL_COMPANY_REQUIRED_FIELDS_ENV_VAR_NAME}
          options={PDL_COMPANY_REQUIRED_FIELD_OPTIONS}
          onSave={save}
        />

        <SettingsPacingField
          label="Pacing"
          description="Spaces out bulk enrichment batches (up to 100 records each)."
          unitLabel="batches per minute"
          variableName={PDL_BATCHES_PER_MINUTE_ENV_VAR_NAME}
          defaultRate={DEFAULT_PDL_BATCHES_PER_MINUTE}
          presets={PDL_PACING_PRESETS}
          disabled={isSaving}
          onSave={save}
        />
      </StyledSettingsSectionStack>
    </Section.Root>
  );
};
