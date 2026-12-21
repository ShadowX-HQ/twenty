import {
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Query,
  UseGuards,
} from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { ApiPath } from 'twenty-shared/types';

import { EmailingLinkDomainService } from 'src/engine/core-modules/emailing-domain/services/emailing-link-domain.service';
import { NoPermissionGuard } from 'src/engine/guards/no-permission.guard';
import { PublicEndpointGuard } from 'src/engine/guards/public-endpoint.guard';

// Used by Caddy on_demand_tls `ask` so certificates are issued only for track.<domain> and unsubscribe.<domain>.
@Controller(`${ApiPath.Emailing}/links-domain`)
@UseGuards(PublicEndpointGuard, NoPermissionGuard)
export class EmailingLinkDomainController {
  constructor(
    private readonly emailingLinkDomainService: EmailingLinkDomainService,
  ) {}

  @Get('check')
  @HttpCode(200)
  async checkLinkDomain(@Query('domain') domain?: string): Promise<string> {
    if (
      !isNonEmptyString(domain) ||
      !(await this.emailingLinkDomainService.isKnownLinkHostname(domain))
    ) {
      throw new NotFoundException();
    }

    return 'ok';
  }
}
