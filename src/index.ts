import { definePlugin, type CommandInput, type EventInput, type Session } from '@qqbot/sdk'
import { fileData, maxPages, needsFile, pages, report } from './report.js'

const lifetime = 120_000
const usage = '发送 /卡片调试 开始一次测试。也可以用 /卡片调试 状态 或 /卡片调试 取消。'

// Bind the pending test to a single sender and conversation without retaining raw IDs.
async function scope(session: Session): Promise<string> {
  const data = JSON.stringify([session.botId, session.scene, session.targetId, session.userId])
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data))
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
}

function eligible(s: Session): boolean {
  const raw = s.raw as { author?: { bot?: unknown } } | null
  return (s.scene === 'group' || s.scene === 'c2c') && s.canReply &&
    !!s.userId && !!s.targetId && s.userId !== s.botId && raw?.author?.bot !== true
}

async function command({ ctx, session, argText }: CommandInput) {
  if (!eligible(session)) return
  const mode = argText.trim()
  const key = await scope(session)
  if (mode === '取消' || mode === 'cancel') {
    await ctx.db.run('DELETE FROM {pending} WHERE scope = ?', key)
    return '已停止当前会话中的卡片调试。'
  }
  if (mode === '状态' || mode === 'status') {
    const row = await ctx.db.first<{ deadline: number }>('SELECT deadline FROM {pending} WHERE scope = ?', key)
    if (!row) return '当前没有等待中的测试。发送 /卡片调试 可再测一次。'
    const left = Math.ceil((row.deadline - Date.now()) / 1000)
    if (left <= 0) return '上次等待已超时，未捕获到消息。请检查群里是否开了接收所有消息，也可在私聊重试。'
    return '仍在等待你的下一条消息，剩余 ' + left + ' 秒。如果已经分享了卡片，可以再发一个“测”作为对照。'
  }
  if (mode && mode !== '开始' && mode !== 'start') return usage
  const now = Date.now()
  await ctx.db.run('DELETE FROM {pending} WHERE deadline <= ?', now)
  await ctx.db.run('INSERT OR REPLACE INTO {pending} (scope, deadline) VALUES (?, ?)', key, now + lifetime)
  return '请在 120 秒内分享一张卡片。我会把你在这里发的下一条非命令消息的正文和卡片原样发回，包括完整链接及参数。内容较长时可能发送 JSON 文件。请勿分享隐私内容。可用 /卡片调试 取消。'
}

export async function observe({ ctx, session }: EventInput) {
  if (!eligible(session) || session.addressedToOthers || session.content.trimStart().startsWith('/')) return
  const key = await scope(session)
  const row = await ctx.db.first<{ deadline: number }>('SELECT deadline FROM {pending} WHERE scope = ?', key)
  if (!row || row.deadline <= Date.now()) return
  // Claim once, even if two events arrive together on different Worker instances.
  const { changes } = await ctx.db.run(
    'DELETE FROM {pending} WHERE scope = ? AND deadline = ? AND deadline > ?', key, row.deadline, Date.now(),
  )
  if (!changes) return
  const json = report(session)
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
    if (!sent.ok) {
      ctx.logger.warn('卡片调试回复未送达', { status: sent.status, code: sent.code })
      // A rejected text payload may still fit as JSON. Don't retry on timeouts or exhausted quota.
      if (!asFile && slots > 0 && (sent.status === 400 || sent.status === 413)) await sendFile()
      break
    }
  }
}

export default definePlugin({
  name: 'card-debug',
  displayName: '卡片调试',
  description: '以 JSON 原样返回自己下一条消息的正文和分享卡片，保留完整链接、未知字段和嵌套卡片。',
  apiVersion: 1,
  permissions: ['db'],
  hooks: {
    async onInstall(ctx) {
      await ctx.db.exec('CREATE TABLE IF NOT EXISTS {pending} (scope TEXT PRIMARY KEY, deadline INTEGER NOT NULL)')
    },
  },
  commands: {
    '卡片调试': {
      aliases: ['carddebug'],
      description: '查看分享卡片原始 JSON',
      usage: '/卡片调试 [开始|状态|取消]',
      scenes: ['c2c', 'group'],
      handler: command,
    },
  },
  events: [{
    event: ['qq.group.message', 'qq.group.at_message', 'qq.c2c.message'],
    block: false,
    handler: observe,
  }],
})
