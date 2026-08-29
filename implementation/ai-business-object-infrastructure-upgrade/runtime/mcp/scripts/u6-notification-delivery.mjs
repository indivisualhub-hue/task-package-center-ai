import { NotificationDeliveryLedger } from './lib/notification-delivery-ledger.mjs';

function args(values) {
  const parsed = {};
  for (let index = 0; index < values.length; index += 2) {
    const key = values[index];
    const value = values[index + 1];
    if (!key?.startsWith('--') || value === undefined) throw new Error('invalid_arguments');
    parsed[key.slice(2)] = value;
  }
  return parsed;
}

const [command, ...rest] = process.argv.slice(2);
const input = args(rest);
if (!command || !input.state) throw new Error('command_and_state_required');
const ledger = new NotificationDeliveryLedger({ statePath: input.state });
let result;
if (command === 'prepare') {
  result = await ledger.prepare({
    deliveryId: input['delivery-id'],
    targetThreadId: input['target-thread'],
    eventType: input['event-type'],
    recordId: input['record-id'],
    businessOperationKey: input['operation-key'],
    payload: JSON.parse(input['payload-json']),
  });
} else if (command === 'begin') {
  result = await ledger.beginAttempt({ deliveryId: input['delivery-id'] });
} else if (command === 'fail') {
  result = await ledger.recordFailure({
    deliveryId: input['delivery-id'], errorCode: input['error-code'], ambiguous: input.ambiguous === 'true',
  });
} else if (command === 'deliver') {
  result = await ledger.markDelivered({ deliveryId: input['delivery-id'], evidenceId: input['evidence-id'] });
} else if (command === 'get') {
  result = await ledger.get({ deliveryId: input['delivery-id'] });
} else if (command === 'list') {
  result = await ledger.list();
} else {
  throw new Error('unknown_command');
}
console.log(JSON.stringify(result, null, 2));
