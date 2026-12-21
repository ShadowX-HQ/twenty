import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
  UpdateDateColumn,
} from 'typeorm';

import { CommunicationRotationGroupEntity } from 'src/engine/metadata-modules/communication-rotation-group/entities/communication-rotation-group.entity';
import { MessageChannelEntity } from 'src/engine/metadata-modules/message-channel/entities/message-channel.entity';
import { WorkspaceRelatedEntity } from 'src/engine/workspace-manager/types/workspace-related-entity.type';

@Entity({ name: 'communicationRotationGroupMember', schema: 'core' })
@Index(
  'IDX_COMM_ROTATION_GROUP_MEMBER_GROUP_CHANNEL_UNIQUE',
  ['workspaceId', 'rotationGroupId', 'messageChannelId'],
  { unique: true },
)
@Index('IDX_COMM_ROTATION_GROUP_MEMBER_WORKSPACE_GROUP', [
  'workspaceId',
  'rotationGroupId',
])
export class CommunicationRotationGroupMemberEntity extends WorkspaceRelatedEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', nullable: false })
  rotationGroupId: string;

  @ManyToOne(
    () => CommunicationRotationGroupEntity,
    (rotationGroup) => rotationGroup.members,
    { onDelete: 'CASCADE' },
  )
  @JoinColumn({ name: 'rotationGroupId' })
  rotationGroup: Relation<CommunicationRotationGroupEntity>;

  @Column({ type: 'uuid', nullable: false })
  messageChannelId: string;

  @ManyToOne(() => MessageChannelEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'messageChannelId' })
  messageChannel: Relation<MessageChannelEntity>;

  @Column({ type: 'integer', nullable: false, default: 0 })
  position: number;

  @Column({ type: 'integer', nullable: true })
  dailySendCapOverride: number | null;

  @Column({ type: 'boolean', nullable: false, default: false })
  warmupEnabled: boolean;

  @Column({ type: 'integer', nullable: true })
  warmupStartCap: number | null;

  @Column({ type: 'integer', nullable: true })
  warmupIncrement: number | null;

  @Column({ type: 'integer', nullable: true })
  warmupIntervalDays: number | null;

  @Column({ type: 'timestamptz', nullable: true })
  warmupStartedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  quarantinedUntil: Date | null;

  @Column({ type: 'varchar', nullable: true })
  quarantineReason: string | null;

  @Column({ type: 'boolean', nullable: false, default: true })
  isEnabled: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
