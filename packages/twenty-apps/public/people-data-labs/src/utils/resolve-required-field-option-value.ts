import { isString } from '@sniptt/guards';

import { type RequiredFieldOption } from 'src/types/required-field-option';

const LEGACY_REQUIRED_FIELD_LABELS = new Map<string, string>([['Sex', 'sex']]);

export const resolveRequiredFieldOptionValue = ({
  field,
  options,
}: {
  field: unknown;
  options: RequiredFieldOption[];
}): string | undefined => {
  const matchedOption = options.find(
    ({ label, value }) => field === value || field === label,
  );

  if (matchedOption) {
    return matchedOption.value;
  }

  const legacyValue = isString(field)
    ? LEGACY_REQUIRED_FIELD_LABELS.get(field)
    : undefined;

  return legacyValue && options.some(({ value }) => value === legacyValue)
    ? legacyValue
    : undefined;
};
