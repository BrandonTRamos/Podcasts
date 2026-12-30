// Fixture session envelope for the isolated, audio-capable ChatGPT model.
export const model = 'gpt-6.3-astra'
export const account = { account: { type: 'chatgpt' } }
export const catalog = { data: [{ model, inputModalities: ['text', 'audio'] }] }
export function isolated(id: string) {
  return { model, modelProvider: 'openai', reasoningEffort: 'medium', isolatedDynamicTools: true, thread: { id } }
}

export async function request(method: string, thread = 't') {
  switch (method) {
    case 'account/read': return account
    case 'model/list': return catalog
    case 'thread/start': return isolated(thread)
    case 'turn/start': return { turn: { id: 'one' } }
    default: throw new Error(method)
  }
}
