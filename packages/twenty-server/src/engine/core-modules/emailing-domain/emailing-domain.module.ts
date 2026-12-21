import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { BillingModule } from 'src/engine/core-modules/billing/billing.module';
import { EmailingLinkDomainController } from 'src/engine/core-modules/emailing-domain/controllers/emailing-link-domain.controller';
import { EmailingDomainDriverFactory } from 'src/engine/core-modules/emailing-domain/drivers/emailing-domain-driver.factory';
import { LogEmailingDomainDriver } from 'src/engine/core-modules/emailing-domain/drivers/log/services/log-emailing-domain-driver.service';
import { WorkspaceSmtpEmailingDomainDriver } from 'src/engine/core-modules/emailing-domain/drivers/smtp/services/workspace-smtp-emailing-domain-driver.service';
import { EmailingDomainEntity } from 'src/engine/core-modules/emailing-domain/emailing-domain.entity';
import { EmailingLinkDomainResolver } from 'src/engine/core-modules/emailing-domain/resolvers/emailing-link-domain.resolver';
import { EmailGroupAccessService } from 'src/engine/core-modules/emailing-domain/services/email-group-access.service';
import { EmailingDomainService } from 'src/engine/core-modules/emailing-domain/services/emailing-domain.service';
import { EmailingLinkDomainService } from 'src/engine/core-modules/emailing-domain/services/emailing-link-domain.service';
import { UnsubscribeContentService } from 'src/engine/core-modules/emailing-domain/services/unsubscribe-content.service';
import { UnsubscribeTokenService } from 'src/engine/core-modules/emailing-domain/services/unsubscribe-token.service';
import { EnterpriseModule } from 'src/engine/core-modules/enterprise/enterprise.module';
import { ConnectedAccountEntity } from 'src/engine/metadata-modules/connected-account/entities/connected-account.entity';
import { PermissionsModule } from 'src/engine/permissions/permissions.module';
import { SecretEncryptionModule } from 'src/engine/core-modules/secret-encryption/secret-encryption.module';
import { MessagingSmtpDriverModule } from 'src/modules/messaging/message-import-manager/drivers/smtp/messaging-smtp-driver.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([EmailingDomainEntity, ConnectedAccountEntity]),
    PermissionsModule,
    SecretEncryptionModule,
    BillingModule,
    EnterpriseModule,
    MessagingSmtpDriverModule,
  ],
  controllers: [EmailingLinkDomainController],
  exports: [
    EmailingDomainService,
    EmailingLinkDomainService,
    EmailingDomainDriverFactory,
    UnsubscribeTokenService,
    EmailGroupAccessService,
  ],
  providers: [
    EmailGroupAccessService,
    EmailingDomainService,
    EmailingLinkDomainService,
    EmailingLinkDomainResolver,
    UnsubscribeTokenService,
    UnsubscribeContentService,
    EmailingDomainDriverFactory,
    WorkspaceSmtpEmailingDomainDriver,
    LogEmailingDomainDriver,
  ],
})
export class EmailingDomainModule {}
