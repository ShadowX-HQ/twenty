import styled from '@emotion/styled';
import { isNonEmptyString } from '@sniptt/guards';
import { useState } from 'react';
import { getApplicationVariable } from 'twenty-sdk/front-component';
import { isDefined } from 'twenty-sdk/utils';
import { IconGauge } from 'twenty-ui/icon';
import { Input, Select } from 'twenty-ui/primitives/input';
import { Card } from 'twenty-ui/primitives/surfaces';
import { themeCssVariables } from 'twenty-ui/theme';

import { SettingsCardSeparator } from 'src/front-components/components/settings-card-separator';
import { SettingsOptionCardContent } from 'src/front-components/components/settings-option-card-content';

export type PacingPreset = {
  value: string;
  label: string;
  rate: number;
  description: string;
};

type SettingsPacingFieldProps = {
  label: string;
  description: string;
  unitLabel: string;
  variableName: string;
  defaultRate: number;
  presets: readonly PacingPreset[];
  disabled?: boolean;
  onSave: (updates: { key: string; value: string }[]) => Promise<boolean>;
};

const CUSTOM_MODE = 'custom';

const StyledCustomRow = styled.div`
  align-items: center;
  display: flex;
  gap: ${() => themeCssVariables.spacing[3]};
  justify-content: space-between;
  padding: ${() => themeCssVariables.spacing[3]}
    ${() => themeCssVariables.spacing[4]};
`;

const StyledCustomHint = styled.div`
  color: ${() => themeCssVariables.font.color.secondary};
  font-size: ${() => themeCssVariables.font.size.sm};
`;

const StyledCustomInput = styled.div`
  width: 112px;
`;

const readSavedRate = (variableName: string, defaultRate: number) => {
  const rawValue = getApplicationVariable(variableName)?.trim();
  const parsed = Number(rawValue);

  return isNonEmptyString(rawValue) && Number.isFinite(parsed)
    ? Math.max(Math.round(parsed), 0)
    : defaultRate;
};

const findPresetValue = (presets: readonly PacingPreset[], rate: number) =>
  presets.find((preset) => preset.rate === rate)?.value ?? CUSTOM_MODE;

export const SettingsPacingField = ({
  label,
  description,
  unitLabel,
  variableName,
  defaultRate,
  presets,
  disabled,
  onSave,
}: SettingsPacingFieldProps) => {
  const [savedRate, setSavedRate] = useState(() =>
    readSavedRate(variableName, defaultRate),
  );
  const [mode, setMode] = useState(() => findPresetValue(presets, savedRate));
  const [customValue, setCustomValue] = useState(() => String(savedRate));

  const items = [
    ...presets.map((preset) => ({
      value: preset.value,
      label: preset.label,
    })),
    { value: CUSTOM_MODE, label: 'Custom' },
  ];

  const activePreset = presets.find((preset) => preset.value === mode);
  const activeDescription = activePreset
    ? activePreset.description
    : savedRate === 0
      ? 'No pacing limit. Jobs run as fast as workers allow.'
      : `Custom limit: ${savedRate} ${unitLabel}.`;

  const handleModeChange = async (nextMode: string | null) => {
    if (!isDefined(nextMode) || nextMode === mode) {
      return;
    }

    if (nextMode === CUSTOM_MODE) {
      setMode(CUSTOM_MODE);
      setCustomValue(String(savedRate));

      return;
    }

    const preset = presets.find((candidate) => candidate.value === nextMode);

    if (!preset) {
      return;
    }

    const previousMode = mode;

    setMode(nextMode);
    setCustomValue(String(preset.rate));

    if (await onSave([{ key: variableName, value: String(preset.rate) }])) {
      setSavedRate(preset.rate);
    } else {
      setMode(previousMode);
      setCustomValue(String(savedRate));
    }
  };

  const handleCustomBlur = async () => {
    const parsed = Number(customValue.trim());
    const nextRate = Number.isFinite(parsed)
      ? Math.max(Math.round(parsed), 0)
      : savedRate;

    setCustomValue(String(nextRate));

    if (nextRate === savedRate) {
      return;
    }

    if (await onSave([{ key: variableName, value: String(nextRate) }])) {
      setSavedRate(nextRate);
      setMode(findPresetValue(presets, nextRate));
    } else {
      setCustomValue(String(savedRate));
    }
  };

  return (
    <Card.Root fullWidth>
      <SettingsOptionCardContent
        Icon={IconGauge}
        title={label}
        description={`${description} ${activeDescription}`}
      >
        <Select.Root<string>
          items={items}
          value={mode}
          onValueChange={(value) => void handleModeChange(value)}
        >
          <Select.Trigger size="sm" aria-label={label} disabled={disabled}>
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
      {mode === CUSTOM_MODE && (
        <>
          <SettingsCardSeparator />
          <StyledCustomRow>
            <StyledCustomHint>
              {`Maximum ${unitLabel}. Enter 0 to turn pacing off.`}
            </StyledCustomHint>
            <StyledCustomInput>
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                value={customValue}
                disabled={disabled}
                aria-label={`${label} (${unitLabel})`}
                onValueChange={setCustomValue}
                onBlur={() => void handleCustomBlur()}
                onKeyDown={(event: React.KeyboardEvent<HTMLInputElement>) => {
                  if (event.key === 'Enter') {
                    event.currentTarget.blur();
                  }
                }}
              />
            </StyledCustomInput>
          </StyledCustomRow>
        </>
      )}
    </Card.Root>
  );
};
