/**
 * Walk tooling: answers the model provider's address from a script, inside the API process, so the
 * assistant can be walked in the running app with no real model and no key. Loaded only by
 * `compose.yaml` beside this file. The product code is not changed: the provider adapter and the
 * removal of personal data run as they would in front of a real model.
 */
export const STAND_IN_KEY = 'stand-in-not-a-key';
export const LOG_PREFIX = 'ASSISTANT-STAND-IN';

const PROVIDER_HOST = 'api.anthropic.com';

/** Which tool a question asks for: the first word found whose tool is offered. */
const RULES = [
  [/rfi|requests? for information|استفسار|طلب(ات)? معلومات/iu, 'list_rfis'],
  [/block|obstacle|عائق|عوائق|معوق/iu, 'list_blockers'],
  [/submittal|اعتماد|تقديم/iu, 'list_submittals'],
  [/inspection|فحص|تفتيش|معاينة/iu, 'list_inspections'],
  [/progress|تقدم|الإنجاز/iu, 'progress_overview'],
];

const textOf = (content) =>
  typeof content === 'string'
    ? content
    : content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join(' ');

function citationsOf(content) {
  return content
    .filter((block) => block.type === 'tool_result')
    .flatMap((block) => JSON.parse(textOf(block.content)).records ?? [])
    .map((record) => `[[rec:${record.recordType}:${record.recordId}]]`)
    .join('\n');
}

/** The blocks the stand-in answers a request with, and why it stopped. */
export function scriptedReply({ messages, tools = [], tool_choice: choice }) {
  const say = (text) => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn' });
  const last = messages.at(-1);
  if (Array.isArray(last.content) && last.content.some((block) => block.type === 'tool_result')) {
    return say(citationsOf(last.content));
  }
  const question = textOf(last.content);
  const offered = new Set(tools.map((tool) => tool.name));
  const rule = RULES.find(([match, name]) => offered.has(name) && match.test(question));
  if (!rule || choice?.type === 'none') return say('[[decline:not_available]]');
  const call = { type: 'tool_use', id: `call-${String(messages.length)}`, name: rule[1], input: {} };
  return { content: [call], stop_reason: 'tool_use' };
}

/** `fetch`, with the provider's address answered here. Nothing for it leaves the process. */
export function standInFetch(forward, log) {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname !== PROVIDER_HOST) return forward(input, init);
    const request = JSON.parse(init.body);
    // The whole of what would have left the installation, to be read for names and amounts.
    log(`${LOG_PREFIX} ${JSON.stringify(request)}`);
    const reply = {
      id: 'msg_stand_in',
      type: 'message',
      role: 'assistant',
      model: request.model,
      stop_sequence: null,
      usage: { input_tokens: 100, output_tokens: 20 },
      ...scriptedReply(request),
    };
    return new Response(JSON.stringify(reply), {
      headers: { 'content-type': 'application/json', 'request-id': 'req_stand_in' },
    });
  };
}

/** Only an installation configured for the walk gets the stand-in; a real key never meets it. */
export function installStandIn(env, target, log) {
  if (env.AI_MODEL_API_KEY !== STAND_IN_KEY || env.DEPLOYMENT_PROFILE !== 'demo') {
    throw new Error('the assistant stand-in is for the walk stack only: see its README');
  }
  target.fetch = standInFetch(target.fetch, log);
}

if (process.env.ASSISTANT_STAND_IN === 'on') {
  installStandIn(process.env, globalThis, (line) => process.stdout.write(`${line}\n`));
}
