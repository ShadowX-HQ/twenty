import { type QueryRunner } from 'typeorm';

import { RegisteredInstanceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-instance-command.decorator';
import { type FastInstanceCommand } from 'src/engine/core-modules/upgrade/interfaces/fast-instance-command.interface';

@RegisteredInstanceCommand('2.74.0', 1797879068695)
export class AllowChannelInMultipleRotationGroupsFastInstanceCommand
  implements FastInstanceCommand
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "core"."IDX_COMM_ROTATION_GROUP_MEMBER_WORKSPACE_CHANNEL_UNIQUE"`,
    );
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_COMM_ROTATION_GROUP_MEMBER_GROUP_CHANNEL_UNIQUE"
      ON "core"."communicationRotationGroupMember" ("workspaceId", "rotationGroupId", "messageChannelId")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "core"."IDX_COMM_ROTATION_GROUP_MEMBER_GROUP_CHANNEL_UNIQUE"`,
    );
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_COMM_ROTATION_GROUP_MEMBER_WORKSPACE_CHANNEL_UNIQUE"
      ON "core"."communicationRotationGroupMember" ("workspaceId", "messageChannelId")
    `);
  }
}
