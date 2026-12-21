import { useMutation, useQuery } from '@apollo/client/react';

import {
  GET_EMAILING_LINK_DOMAINS,
  UPDATE_EMAILING_LINK_DOMAIN,
  VERIFY_EMAILING_LINK_DOMAIN,
} from '@/settings/workspace/graphql/emailingLinkDomainOperations';

export type EmailingLinkDomainStatus = 'PENDING' | 'ACTIVE' | 'FAILED';

export type EmailingLinkDomain = {
  domain: string;
  linkHostname: string;
  status: EmailingLinkDomainStatus;
  dnsTargetHost: string | null;
  verifiedAt: string | null;
  mailboxCount: number;
};

type GetEmailingLinkDomainsResult = {
  emailingLinkDomains: EmailingLinkDomain[];
};

type UpdateEmailingLinkDomainResult = {
  updateEmailingLinkDomain: EmailingLinkDomain;
};

type VerifyEmailingLinkDomainResult = {
  verifyEmailingLinkDomain: {
    linkDomain: EmailingLinkDomain;
    isVerified: boolean;
    message: string;
  };
};

export const useEmailingLinkDomains = () => {
  const { data, loading, error, refetch } =
    useQuery<GetEmailingLinkDomainsResult>(GET_EMAILING_LINK_DOMAINS);

  return {
    linkDomains: data?.emailingLinkDomains ?? [],
    loading,
    error,
    refetch,
  };
};

export const useEmailingLinkDomainMutations = () => {
  const [updateMutation, { loading: updating }] =
    useMutation<UpdateEmailingLinkDomainResult>(UPDATE_EMAILING_LINK_DOMAIN, {
      refetchQueries: [GET_EMAILING_LINK_DOMAINS],
    });
  const [verifyMutation, { loading: verifying }] =
    useMutation<VerifyEmailingLinkDomainResult>(VERIFY_EMAILING_LINK_DOMAIN, {
      refetchQueries: [GET_EMAILING_LINK_DOMAINS],
    });

  return {
    updateLinkDomain: (input: { domain: string; linkHostname: string }) =>
      updateMutation({ variables: { input } }),
    verifyLinkDomain: (domain: string) =>
      verifyMutation({ variables: { domain } }),
    updating,
    verifying,
  };
};
