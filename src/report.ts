import type { CardInput } from '@qqbot/sdk'

type Obj = Record<string, unknown>
function object(value: unknown): value is Obj {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// Only select at the message boundary. In particular, never walk or rewrite
// ark_data: even a previously unknown key, array or encoded URL is useful.
function cardFields(message: Obj, ark = message.ark_data): Obj {
  const { message_type, content, msg_elements } = message
  return {
    message_type,
    content: message_type === 3 && object(ark) ? content : undefined,
    ark_data: ark,
    // Keep nested positions, including non-card siblings, without echoing their chat text.
    msg_elements: Array.isArray(msg_elements)
      ? msg_elements.map(item => object(item) ? cardFields(item) : null)
      : undefined,
  }
}

const pageSize = 820
const maxPages = 5

function report({ session, card }: CardInput): string {
  const raw = object(session.raw) ? session.raw : {}
  const event = { t: session.rawType || session.event, d: cardFields(raw, card.raw) }
  const pretty = JSON.stringify(event, null, 2)
  if (pretty.length <= pageSize) return pretty
  const compact = JSON.stringify(event)
  if (compact.length <= pageSize || (needsFile(pretty) && !needsFile(compact))) {
    return compact
  }
  return pretty
}

function pages(text: string, count: number): string[] {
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

function needsFile(text: string): boolean {
  // Each split may cost a code unit if an emoji straddles the boundary.
  return text.length > pageSize * maxPages - (maxPages - 1)
}

function fileData(json: string): string {
  const bytes = new TextEncoder().encode(json)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  }
  return btoa(binary)
}

export async function sendReport(input: CardInput) {
  const { session, ctx } = input
  const json = report(input)
  const asFile = needsFile(json)

  async function sendFile() {
    const sent = await session.reply({ media: { type: 'file', filename: 'card.json', base64: fileData(json) } })
    if (!sent.ok) ctx.logger.warn('卡片调试文件未送达', { status: sent.status, code: sent.code })
    return sent.ok
  }

  if (asFile && await sendFile()) return
  let slots = asFile ? maxPages - 1 : maxPages
  for (const part of pages(json, slots)) {
    const sent = await session.reply(part)
    slots--
    if (sent.ok) continue
    ctx.logger.warn('卡片调试回复未送达', { status: sent.status, code: sent.code })
    // Retry a rejected text payload as JSON once, within the same passive reply budget.
    if (!asFile && slots > 0 && (sent.status === 400 || sent.status === 413)) await sendFile()
    break
  }
}
