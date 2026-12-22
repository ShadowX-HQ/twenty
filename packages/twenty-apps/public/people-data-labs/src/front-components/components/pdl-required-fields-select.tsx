import { isArray, isNonEmptyString, isString } from '@sniptt/guards';
import { useState } from 'react';
import { getApplicationVariable } from 'twenty-sdk/front-component';
import { Field, Select } from 'twenty-ui/primitives/input';

import { type RequiredFieldOption } from 'src/types/required-field-option';
import { resolveRequiredFieldOptionValue } from 'src/utils/resolve-required-field-option-value';

type PdlRequiredFieldsSelectProps = {
  label: string;
  description: string;
  variableName: string;
  options: RequiredFieldOption[];
  onSave: (updates: { key: string; value: string }[]) => Promise<boolean>;
};

const readSavedFields = (
  variableName: string,
  options: RequiredFieldOption[],
): string[] => {
  const rawValue = getApplicationVariable(variableName)?.trim();

  if (!isNonEmptyString(rawValue)) {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(rawValue);

    return isArray(parsed)
      ? parsed
          .filter(isString)
          .map((field) => resolveRequiredFieldOptionValue({ field, options }))
          .filter(isString)
      : [];
  } catch {
    return [];
  }
};

export const PdlRequiredFieldsSelect = ({
  label,
  description,
  variableName,
  options,
  onSave,
}: PdlRequiredFieldsSelectProps) => {
  const [fields, setFields] = useState(() =>
    readSavedFields(variableName, options),
  );

  const handleChange = async (nextFields: string[]) => {
    const previousFields = fields;

    setFields(nextFields);

    if (
      !(await onSave([
        { key: variableName, value: JSON.stringify(nextFields) },
      ]))
    ) {
      setFields(previousFields);
    }
  };

  return (
    <Field.Root>
      <Field.Label>{label}</Field.Label>
      <Select.Root
        items={options}
        multiple
        value={fields}
        onValueChange={(value) => void handleChange(value as string[])}
      >
        <Select.Trigger aria-label={label}>
          <Select.Value placeholder="No required fields" />
          <Select.Icon />
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner
            align="start"
            sideOffset={4}
            alignItemWithTrigger={false}
          >
            <Select.Popup>
              {options.map((option) => (
                <Select.Item key={option.value} value={option.value}>
                  <Select.ItemText>{option.label}</Select.ItemText>
                  <Select.ItemIndicator />
                </Select.Item>
              ))}
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
      <Field.Description>{description}</Field.Description>
    </Field.Root>
  );
};
