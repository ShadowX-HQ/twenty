import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { drainQueuedAudits } from 'src/jobs/audit-jobs';

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.queueDrain,
  name: 'lighthouse_queue_drain',
  description:
    'Dispatches a bounded batch of QUEUED companies into the Lighthouse job queue.',
  timeoutSeconds: 60,
  retryLimit: 0,
  cronTriggerSettings: {
    pattern: '*/10 * * * *',
    spreadMs: 120_000,
  },
  handler: () => drainQueuedAudits(),
});
