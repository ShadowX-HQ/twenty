import { Field, Int, ObjectType } from '@nestjs/graphql';

import { UnsubscribeHostnameStatus } from 'src/engine/core-modules/emailing-domain/drivers/types/unsubscribe-hostname-status.type';

@ObjectType('EmailingLinkDomain')
export class EmailingLinkDomainDTO {
  @Field(() => String)
  domain: string;

  @Field(() => String)
  trackingHostname: string;

  @Field(() => String)
  unsubscribeHostname: string;

  @Field(() => String)
  status: UnsubscribeHostnameStatus;

  @Field(() => String, { nullable: true })
  dnsTargetHost: string | null;

  @Field(() => String, { nullable: true })
  verifiedAt: string | null;

  @Field(() => Int)
  mailboxCount: number;
}

@ObjectType('VerifyEmailingLinkDomainResult')
export class VerifyEmailingLinkDomainResultDTO {
  @Field(() => EmailingLinkDomainDTO)
  linkDomain: EmailingLinkDomainDTO;

  @Field(() => Boolean)
  isVerified: boolean;

  @Field(() => String)
  message: string;
}
