import { gql } from '@apollo/client';

const EMAILING_LINK_DOMAIN_FRAGMENT = gql`
  fragment EmailingLinkDomainFields on EmailingLinkDomain {
    domain
    trackingHostname
    unsubscribeHostname
    status
    dnsTargetHost
    verifiedAt
    mailboxCount
  }
`;

export const GET_EMAILING_LINK_DOMAINS = gql`
  ${EMAILING_LINK_DOMAIN_FRAGMENT}
  query GetEmailingLinkDomains {
    emailingLinkDomains {
      ...EmailingLinkDomainFields
    }
  }
`;

export const VERIFY_EMAILING_LINK_DOMAIN = gql`
  ${EMAILING_LINK_DOMAIN_FRAGMENT}
  mutation VerifyEmailingLinkDomain($domain: String!) {
    verifyEmailingLinkDomain(domain: $domain) {
      linkDomain {
        ...EmailingLinkDomainFields
      }
      isVerified
      message
    }
  }
`;
