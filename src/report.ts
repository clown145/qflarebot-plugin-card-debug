import type { Session } from '@qqbot/sdk'

type Obj = Record<string, unknown>
function object(value: unknown): Obj | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Obj : undefined
}

function string(value: unknown): string {
  return typeof value === 'string' ? value.slice(0, 4096) : ''
}

// Only allow short human-readable labels. Never copy raw JSON or a URL into a QQ reply.
function label(value: unknown): string {
  const text = string(value).trim()
  if (!text) return ''
  if (/(?:https?:|www\.|[?&=]|@|[{}<>]|[a-z0-9-]+\.[a-z]{2,}|[\w-]{22,}|[0-9]{5,}|token|secret|password|openid|bearer|cookie|签名|密钥|口令)/i.test(text)) return '〔已隐藏〕'
  return text.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').slice(0, 64)
}

function field(obj: Obj, name: string): unknown {
  return Object.hasOwn(obj, name) ? obj[name] : undefined
}

const linkNames = ['jump_url', 'jumpUrl', 'share_url', 'shareUrl', 'music_url', 'musicUrl', 'url', 'qqdocurl'] as const
const textNames = ['title', 'desc', 'source', 'tag', 'tags', 'singer', 'artist'] as const
const privateMedia = ['preview', 'source_logo', 'tag_icon', 'avatar', 'cover', 'image'] as const
const idNames = ['song_id', 'songId', 'songid'] as const
const known = new Set<string>([...linkNames, ...textNames, ...privateMedia, ...idNames])

function validId(id: unknown): string {
  const v = typeof id === 'number' && Number.isSafeInteger(id) ? String(id) : string(id)
  return /^[1-9][0-9]{0,17}$/.test(v) ? v : ''
}

// Never follow a URL. Only report the song ID on a known song route.
function linkSummary(value: string): string {
  let url: URL
  try {
    url = new URL(value.replace(/&amp;/gi, '&'))
  } catch {
    return '有值，非标准链接'
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return '有值，非网页链接'
  if (url.hostname === '163cn.tv') return '网易云短链（未展开）'
  if (!['music.163.com', 'y.music.163.com', 'm.music.163.com'].includes(url.hostname)) return '有值，其他域名'
  const path = url.hash.startsWith('#/') ? url.hash.slice(1) : url.pathname + url.search
  const [route, query] = path.split('?', 2)
  if (!/^\/(?:m\/)?song(?:\/media\/outer\/url)?\/?$/.test(route ?? '')) return '网易云链接，未识别为单曲'
  const id = validId(new URLSearchParams(query).get('id'))
  return id ? '网易云单曲，歌曲 ID ' + id : '网易云单曲，未见有效 ID'
}

function contentSummary(content: unknown): string {
  if (typeof content !== 'string') return '缺失'
  if (!content.trim()) return '空'
  const text = string(content)
  const url = text.match(/https?:\/\/[^\s<>"'，。]+/i)?.[0]
  if (url) return linkSummary(url)
  if (/^\s*\[(卡片消息|分享|音乐分享|网易云音乐)\]/.test(text)) return label(text)
  if (/网易云音乐|网易云|音乐分享/.test(text)) return '含音乐分享提示'
  return '有文字，未显示原文'
}

function describeArk(ark: Obj, where: string): string[] {
  const lines = [where + ' · ' + (label(ark.ark_type) || '未标明类型')]
  for (const name of ['ark_name', 'prompt']) {
    const value = label(ark[name])
    if (value) lines.push(name + ' = ' + value)
  }
  const fields = object(ark.fields)
  if (!fields) return [...lines, 'fields 缺失或格式未知']
  const names = Object.keys(fields)
  const other = names.filter(k => !known.has(k))
  if (!names.length) lines.push('fields 为空')
  for (const k of linkNames) {
    if (Object.hasOwn(fields, k)) lines.push(k + ' = ' + (string(fields[k]) ? linkSummary(string(fields[k])) : '空或非文本'))
  }
  for (const k of idNames) {
    if (validId(field(fields, k))) lines.push(k + ' = ' + validId(fields[k]))
  }
  for (const k of textNames) {
    const value = field(fields, k)
    const text = Array.isArray(value) ? value.slice(0, 3).map(label).filter(Boolean).join('、') : label(value)
    if (text) lines.push(k + ' = ' + text)
  }
  const media = privateMedia.filter(k => Object.hasOwn(fields, k))
  if (media.length) lines.push('图片字段 ' + media.join('、') + '（地址隐藏）')
  if (other.length) {
    const safeKeys = other.filter(k => /^[a-z][a-z_]{0,19}$/i.test(k) &&
      !/token|cookie|auth|secret|key|sign|session|uin|openid|user|phone|email|pass/i.test(k)).slice(0, 6)
    if (safeKeys.length) lines.push('其他字段名 ' + safeKeys.join('、'))
    if (other.length > safeKeys.length) lines.push('另有 ' + (other.length - safeKeys.length) + ' 个未展示字段')
  }
  return lines
}

export function report(session: Session): string {
  const raw = object(session.raw) ?? {}
  const kind = typeof raw.message_type === 'number' && Number.isSafeInteger(raw.message_type) ? raw.message_type : undefined
  const root = object(raw.ark_data)
  const children = Array.isArray(raw.msg_elements) ? raw.msg_elements : []
  const parts: string[] = []
  if (root) parts.push(...describeArk(root, 'ark_data'))
  // A reference may carry a card even when the current message has no Ark of its own.
  if (!root) {
    const index = children.slice(0, 12).findIndex(v => object(object(v)?.ark_data))
    const nested = object(object(children[index])?.ark_data)
    if (nested) parts.push(...describeArk(nested, 'msg_elements[' + index + '].ark_data' + (kind === 103 ? '（引用）' : '')))
  }
  const result = parts.length ? '收到结构化卡片' : kind === 3 ? '卡片事件缺少可读的 ark_data' : '收到消息，未见结构化卡片'
  const event = session.rawType || session.event
  const lines = [
    '【卡片调试】' + result,
    event + ' · message_type = ' + (kind ?? '缺失'),
    'content = ' + contentSummary(raw.content),
    ...parts,
  ]
  if (children.length) lines.push('msg_elements 数量 ' + children.length)
  if (Array.isArray(raw.attachments) && raw.attachments.length) lines.push('附件数量 ' + raw.attachments.length)
  const body = lines.join('\n')
  return body.length > 850 ? body.slice(0, 845) + '…' : body
}
