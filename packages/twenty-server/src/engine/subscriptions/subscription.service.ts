import { Injectable } from '@nestjs/common';

import { isDefined } from 'twenty-shared/utils';

import { RedisClientService } from 'src/engine/core-modules/redis-client/redis-client.service';
import { EVENT_STREAM_MAX_BUFFERED_PAYLOADS } from 'src/engine/subscriptions/constants/event-stream-max-buffered-payloads.constant';
import { SubscriptionChannel } from 'src/engine/subscriptions/enums/subscription-channel.enum';
import { filterMapAsyncIterator } from 'src/engine/subscriptions/utils/filter-map-async-iterator';
import { subscribeToChannel } from 'src/engine/subscriptions/utils/subscribe-to-channel';

@Injectable()
export class SubscriptionService {
  constructor(private readonly redisClient: RedisClientService) {}

  private getSubscriptionChannel({
    channel,
    workspaceId,
  }: {
    channel: SubscriptionChannel;
    workspaceId: string;
  }) {
    return `${channel}:${workspaceId}`;
  }

  private getEventStreamChannel({
    workspaceId,
    eventStreamChannelId,
  }: {
    workspaceId: string;
    eventStreamChannelId: string;
  }) {
    return `${SubscriptionChannel.EVENT_STREAM_CHANNEL}:${workspaceId}:${eventStreamChannelId}`;
  }

  async subscribe<TPayload>({
    channel,
    workspaceId,
    mapPayload,
  }: {
    channel: SubscriptionChannel;
    workspaceId: string;
    mapPayload?: (payload: TPayload) => TPayload | undefined;
  }): Promise<AsyncIterableIterator<TPayload>> {
    const client = this.redisClient.getPubSubClient();

    const iterator = client.asyncIterator<TPayload>(
      this.getSubscriptionChannel({ channel, workspaceId }),
    );

    return isDefined(mapPayload)
      ? filterMapAsyncIterator(iterator, mapPayload)
      : iterator;
  }

  async subscribeToEventStream<TPayload>({
    workspaceId,
    eventStreamChannelId,
  }: {
    workspaceId: string;
    eventStreamChannelId: string;
  }) {
    return subscribeToChannel<TPayload>({
      pubSub: this.redisClient.getPubSubClient(),
      channel: this.getEventStreamChannel({
        workspaceId,
        eventStreamChannelId,
      }),
      maxBufferedPayloads: EVENT_STREAM_MAX_BUFFERED_PAYLOADS,
    });
  }

  async publish<T>({
    channel,
    payload,
    workspaceId,
  }: {
    channel: SubscriptionChannel;
    payload: T;
    workspaceId: string;
  }): Promise<void> {
    const client = this.redisClient.getPubSubClient();

    await client.publish(
      this.getSubscriptionChannel({ channel, workspaceId }),
      payload,
    );
  }

  async publishToEventStream<T>({
    workspaceId,
    eventStreamChannelId,
    payload,
  }: {
    workspaceId: string;
    eventStreamChannelId: string;
    payload: T;
  }): Promise<void> {
    const client = this.redisClient.getPubSubClient();

    await client.publish(
      this.getEventStreamChannel({ workspaceId, eventStreamChannelId }),
      payload,
    );
  }

  private getInboxChannel({
    workspaceId,
    threadId,
  }: {
    workspaceId: string;
    threadId: string;
  }) {
    return `${SubscriptionChannel.AGENT_CHAT_CHANNEL}:${workspaceId}:${threadId}`;
  }

  async subscribeToInbox<TPayload>({
    workspaceId,
    threadId,
  }: {
    workspaceId: string;
    threadId: string;
  }) {
    return subscribeToChannel<TPayload>({
      pubSub: this.redisClient.getPubSubClient(),
      channel: this.getInboxChannel({ workspaceId, threadId }),
    });
  }

  async publishToAgentChat<T>({
    workspaceId,
    threadId,
    payload,
  }: {
    workspaceId: string;
    threadId: string;
    payload: T;
  }): Promise<void> {
    const client = this.redisClient.getPubSubClient();

    await client.publish(
      this.getInboxChannel({ workspaceId, threadId }),
      payload,
    );
  }
}
