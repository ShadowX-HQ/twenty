import { useObjectMetadataItem } from '@/object-metadata/hooks/useObjectMetadataItem';
import { useLingui } from '@lingui/react/macro';
import { StandardObjectNameSingular } from 'twenty-shared/types';
import { listCampaignVariablesForFields } from 'twenty-shared/utils';

export const useCampaignVariables = () => {
  const { t } = useLingui();
  const { objectMetadataItem: personObjectMetadataItem } =
    useObjectMetadataItem({
      objectNameSingular: StandardObjectNameSingular.Person,
    });

  return [
    ...listCampaignVariablesForFields(personObjectMetadataItem.fields, {
      firstName: t`First name`,
      lastName: t`Last name`,
    }).map(({ label, name }) => ({ label, name })),
    { label: t`Full name`, name: 'fullName' },
    { label: t`Person ID`, name: 'personId' },
    { label: t`Sender name`, name: 'sender.displayName' },
    { label: t`Sender first name`, name: 'sender.firstName' },
    { label: t`Sender last name`, name: 'sender.lastName' },
    { label: t`Sender email`, name: 'sender.email' },
    { label: t`Sender handle`, name: 'sender.handle' },
  ];
};
