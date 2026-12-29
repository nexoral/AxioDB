function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

export function extractModelResponse(aiResponse: unknown): string | Record<string, unknown> | null {
  if (!aiResponse) return null;
  if (typeof aiResponse === 'string') return aiResponse;
  if (!isRecord(aiResponse)) return null;
  if (typeof aiResponse.response === 'string') return aiResponse.response;
  if (Array.isArray(aiResponse.choices) && isRecord(aiResponse.choices[0]) && isRecord(aiResponse.choices[0].message)) {
    const msg = aiResponse.choices[0].message;
    if (typeof msg.content === 'string' && msg.content.trim()) return msg.content;
    if (typeof msg.reasoning_content === 'string' && msg.reasoning_content.trim()) return msg.reasoning_content;
    if (typeof msg.reasoning === 'string' && msg.reasoning.trim()) return msg.reasoning;
  }
  if (typeof aiResponse.text === 'string') return aiResponse.text;
  if (isRecord(aiResponse.result) && typeof aiResponse.result.response === 'string') {
    return aiResponse.result.response;
  }
  return aiResponse;
}
