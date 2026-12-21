import { UseFilters, UseGuards, UsePipes } from '@nestjs/common';
import { Args, Mutation, Query } from '@nestjs/graphql';

import { PermissionFlagType } from 'twenty-shared/constants';

import { MetadataResolver } from 'src/engine/api/graphql/graphql-config/decorators/metadata-resolver.decorator';
import { AuthGraphqlApiExceptionFilter } from 'src/engine/core-modules/auth/filters/auth-graphql-api-exception.filter';
import {
  EmailingLinkDomainDTO,
  UpdateEmailingLinkDomainInput,
  VerifyEmailingLinkDomainResultDTO,
} from 'src/engine/core-modules/emailing-domain/dtos/emailing-link-domain.dto';
import { EmailingLinkDomainService } from 'src/engine/core-modules/emailing-domain/services/emailing-link-domain.service';
import { ResolverValidationPipe } from 'src/engine/core-modules/graphql/pipes/resolver-validation.pipe';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AuthWorkspace } from 'src/engine/decorators/auth/auth-workspace.decorator';
import { AccessPolicyGuard } from 'src/engine/guards/access-policy.guard';
import { type AccessPolicy } from 'src/engine/guards/types/access-policy.type';

const LINK_DOMAIN_READ_ACCESS_POLICY: AccessPolicy = {
  authPrincipals: {
    userSession: {
      standard: true,
      impersonated: true,
      playground: true,
      workspaceAgnostic: false,
    },
    apiKey: true,
    oauthClient: true,
    application: true,
  },
  requiredPermissionFlags: [],
};

const LINK_DOMAIN_ADMIN_ACCESS_POLICY: AccessPolicy = {
  authPrincipals: {
    userSession: {
      standard: true,
      impersonated: true,
      playground: true,
      workspaceAgnostic: false,
    },
    apiKey: true,
    oauthClient: true,
    application: true,
  },
  requiredPermissionFlags: [PermissionFlagType.WORKSPACE],
};

@MetadataResolver(() => EmailingLinkDomainDTO)
@UsePipes(ResolverValidationPipe)
@UseFilters(AuthGraphqlApiExceptionFilter)
export class EmailingLinkDomainResolver {
  constructor(
    private readonly emailingLinkDomainService: EmailingLinkDomainService,
  ) {}

  @Query(() => [EmailingLinkDomainDTO])
  @UseGuards(AccessPolicyGuard(LINK_DOMAIN_READ_ACCESS_POLICY))
  async emailingLinkDomains(
    @AuthWorkspace() workspace: WorkspaceEntity,
  ): Promise<EmailingLinkDomainDTO[]> {
    return this.emailingLinkDomainService.listLinkDomains(workspace.id);
  }

  @Mutation(() => EmailingLinkDomainDTO)
  @UseGuards(AccessPolicyGuard(LINK_DOMAIN_ADMIN_ACCESS_POLICY))
  async updateEmailingLinkDomain(
    @Args('input') input: UpdateEmailingLinkDomainInput,
    @AuthWorkspace() workspace: WorkspaceEntity,
  ): Promise<EmailingLinkDomainDTO> {
    return this.emailingLinkDomainService.updateLinkDomain({
      workspaceId: workspace.id,
      domain: input.domain,
      linkHostname: input.linkHostname,
    });
  }

  @Mutation(() => VerifyEmailingLinkDomainResultDTO)
  @UseGuards(AccessPolicyGuard(LINK_DOMAIN_ADMIN_ACCESS_POLICY))
  async verifyEmailingLinkDomain(
    @Args('domain', { type: () => String }) domain: string,
    @AuthWorkspace() workspace: WorkspaceEntity,
  ): Promise<VerifyEmailingLinkDomainResultDTO> {
    return this.emailingLinkDomainService.verifyLinkDomain({
      workspaceId: workspace.id,
      domain,
    });
  }
}
