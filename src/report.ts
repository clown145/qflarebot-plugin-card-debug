import type { Session } from '@qqbot/sdk'

type Obj = Record<string, unknown>
function object(value: unknown): value is Obj {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// Only select at the message boundary. In particular, never walk or rewrite
// ark_data: even a previously unknown key, array or encoded URL is useful.
function cardFields(message: Obj, top = false): Obj {
  const result: Obj = {}
  const card = message.message_type === 3 || message.ark_data != null
  for (const key of Object.keys(message)) {
    if (key === 'message_type' || key === 'ark_data' || (key === 'content' && (top || card))) {
      result[key] = message[key]
    } else if (key === 'msg_elements' && Array.isArray(message[key])) {
      // Preserve positions, including non-card siblings, without echoing their chat text.
      result[key] = message[key].map(item => object(item) ? cardFields(item) : null)
    }
  }
  return result
}

const pageSize = 820
export const maxPages = 5

export function report(session: Session): string {
  const raw = object(session.raw) ? session.raw : {}
  const event = { t: session.rawType || session.event, d: cardFields(raw, true) }
  const pretty = JSON.stringify(event, null, 2)
  if (pretty.length <= pageSize) return pretty
  const compact = JSON.stringify(event)
  if (compact.length <= pageSize || (needsFile(pretty) && !needsFile(compact))) {
    return compact
  }
  return pretty
}

export function pages(text: string, count = maxPages): string[] {
  if (text.length <= pageSize) return [text]
  const result: string[] = []
  while (text.length && result.length < count) {
    let end = Math.min(pageSize, text.length)
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1] ?? '')) end--
    result.push(text.slice(0, end))
    text = text.slice(end)
  }
  if (text) result[result.length - 1] += '\n〔文件发送失败，后文截断〕'
  return result.map((part, i) => '〔' + (i + 1) + '/' + result.length + '〕\n' + part)
}

export function needsFile(text: string): boolean {
  // Each split may cost a code unit if an emoji straddles the boundary.
  return text.length > pageSize * maxPages - (maxPages - 1)
}

export function fileData(json: string): string {
  const bytes = new TextEncoder().encode(json)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  }
  return btoa(binary)
}
