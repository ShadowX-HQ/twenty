import { isNonEmptyString } from '@sniptt/guards';
import { useState } from 'react';
import {
  enqueueSnackbar,
  getApplicationVariable,
} from 'twenty-sdk/front-component';
import { Section } from 'twenty-ui/components/layout';
import { IconDatabase, IconPencil, IconUserPlus } from 'twenty-ui/icon';
import { Card } from 'twenty-ui/primitives/surfaces';

import { REACHER_VARIABLE_NAMES } from 'src/constants/universal-identifiers';
import { SettingsNumberField } from 'src/front-components/components/settings-number-field';
import { SettingsOptionCardContentSwitch } from 'src/front-components/components/settings-option-card-content-switch';
import { SettingsPacingField } from 'src/front-components/components/settings-pacing-field';
import { StyledSettingsSectionStack } from 'src/front-components/components/styled-settings-section-stack';
import { saveReacherVariables } from 'src/front-components/utils/save-reacher-variables';
import {
  DEFAULT_REACHER_CONFIG,
  REACHER_PACING_PRESETS,
} from 'src/utils/get-reacher-config';

type SwitchSetting =
  | 'verifyOnCreate'
  | 'verifyOnEmailChange'
  | 'backfillEnabled';

const readBoolean = (key: string, fallback: boolean) => {
  const raw = getApplicationVariable(key)?.trim();

  return isNonEmptyString(raw) ? raw === 'true' : fallback;
};

export const ReacherVerificationSection = () => {
  const [isSaving, setIsSaving] = useState(false);
  const [switches, setSwitches] = useState<Record<SwitchSetting, boolean>>(
    () => ({
      verifyOnCreate: readBoolean(
        REACHER_VARIABLE_NAMES.verifyOnCreate,
        DEFAULT_REACHER_CONFIG.verifyOnCreate,
      ),
      verifyOnEmailChange: readBoolean(
        REACHER_VARIABLE_NAMES.verifyOnEmailChange,
        DEFAULT_REACHER_CONFIG.verifyOnEmailChange,
      ),
      backfillEnabled: readBoolean(
        REACHER_VARIABLE_NAMES.backfillEnabled,
        DEFAULT_REACHER_CONFIG.backfillEnabled,
      ),
    }),
  );

  const save = async (updates: { key: string; value: string }[]) => {
    setIsSaving(true);

    try {
      await saveReacherVariables(updates);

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

  const handleSwitchChange = async (
    setting: SwitchSetting,
    checked: boolean,
  ) => {
    setSwitches((current) => ({ ...current, [setting]: checked }));

    if (
      !(await save([
        { key: REACHER_VARIABLE_NAMES[setting], value: String(checked) },
      ]))
    ) {
      setSwitches((current) => ({ ...current, [setting]: !checked }));
    }
  };

  return (
    <Section.Root>
      <Section.Header
        title="Verification"
        description="Choose which emails get verified, how often, and how fast."
      />
      <StyledSettingsSectionStack>
        <Card.Root fullWidth>
          <SettingsOptionCardContentSwitch
            Icon={IconUserPlus}
            title="Verify new records"
            description="Verify the email of new People, and of new records on enabled custom objects."
            checked={switches.verifyOnCreate}
            disabled={isSaving}
            divider
            onChange={(checked) =>
              void handleSwitchChange('verifyOnCreate', checked)
            }
          />
          <SettingsOptionCardContentSwitch
            Icon={IconPencil}
            title="Verify changed emails"
            description="Verify an email again when it changes on a record."
            checked={switches.verifyOnEmailChange}
            disabled={isSaving}
            divider
            onChange={(checked) =>
              void handleSwitchChange('verifyOnEmailChange', checked)
            }
          />
          <SettingsOptionCardContentSwitch
            Icon={IconDatabase}
            title="Verify existing records"
            description="Gradually verify records that were never checked."
            checked={switches.backfillEnabled}
            disabled={isSaving}
            onChange={(checked) =>
              void handleSwitchChange('backfillEnabled', checked)
            }
          />
        </Card.Root>

        <SettingsNumberField
          label="Re-verify after (days)"
          description="Verify emails again once their last check is this old. 0 turns re-verification off."
          variableName={REACHER_VARIABLE_NAMES.reverifyAfterDays}
          fallback={DEFAULT_REACHER_CONFIG.reverifyAfterDays}
          min={0}
          disabled={isSaving}
          onSave={save}
        />

        <SettingsPacingField
          label="Pacing"
          description="Spaces out queued verifications to match your Reacher instance."
          unitLabel="verifications per minute"
          variableName={REACHER_VARIABLE_NAMES.requestsPerMinute}
          defaultRate={DEFAULT_REACHER_CONFIG.requestsPerMinute}
          presets={REACHER_PACING_PRESETS}
          disabled={isSaving}
          onSave={save}
        />
      </StyledSettingsSectionStack>
    </Section.Root>
  );
};
