import { Field, InputType, Int, ObjectType } from '@nestjs/graphql';
import { IsString, MaxLength, MinLength } from 'class-validator';

import { UnsubscribeHostnameStatus } from 'src/engine/core-modules/emailing-domain/drivers/types/unsubscribe-hostname-status.type';

@ObjectType('EmailingLinkDomain')
export class EmailingLinkDomainDTO {
  @Field(() => String)
  domain: string;

  @Field(() => String)
  linkHostname: string;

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

@InputType()
export class UpdateEmailingLinkDomainInput {
  @Field(() => String)
  @IsString()
  @MinLength(1)
  @MaxLength(253)
  domain: string;

  @Field(() => String)
  @IsString()
  @MinLength(1)
  @MaxLength(253)
  linkHostname: string;
}
