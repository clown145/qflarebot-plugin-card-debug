# QFlareBot 卡片调试

用 `/卡片调试` 查看 QQ 官方机器人收到的分享卡片。v0.2.0 原样返回卡片 JSON，保留完整链接、参数、未知字段、数组和嵌套对象。插件不限定分享平台，也不访问卡片里的链接。

**群里所有人都能看到回复。** 卡片可能含个人信息和带参数的链接，建议在私聊或专用测试群里试。把结果转发给别人前请先检查内容。

## 试一次

1. 在 QFlareBot 面板安装或更新 `clown145/qflarebot-plugin-card-debug`，等构建上线。
2. 在私聊或测试群发送 **`/卡片调试`**，等机器人回复开始等待。
3. 在 **120 秒**内用同一账号向原会话分享一张卡片。再测下一张时重新发送命令。

群里直接分享通常没有 @ 机器人，需由群主开启「获取群内全部消息」。如果没有回复，发 `/卡片调试 状态` 检查是否还在等待。若仍在等待，可以再发一个“测”作对照。用 `/卡片调试 取消` 停止等待，英文别名为 `/carddebug`。

## 返回内容

以一张模拟的图文卡片为例，收到的单条回复可以直接作为 JSON 解析。

```json
{
  "t": "GROUP_MESSAGE_CREATE",
  "d": {
    "message_type": 3,
    "content": "https://example.org/item?id=42&src=app",
    "ark_data": {
      "ark_type": "tuwen",
      "ark_name": "图文H5",
      "prompt": "[分享]示例",
      "fields": {
        "title": "示例",
        "jump_url": "https://example.org/item?id=42&src=app",
        "extra": [{ "index": 1, "active": true }]
      }
    }
  }
}
```

- `t` 取自 `session.rawType`。`d` 从 `session.raw` 选取 `message_type`、`content`、`ark_data` 和 `msg_elements`。卡片内部的所有键和值都按框架收到的内容序列化，不改写或掩码。事件外层的作者、群标识、消息 ID、`message_scene` 等不随报告发送。
- 遇到并行消息、引用或聊天记录时，递归检查 `msg_elements`，保留元素下标和卡片正文。同级普通聊天消息只保留类型和嵌套结构。
- 如果 QQ 只给了文字或链接，报告也会原样显示发起者这条消息的 `content`。缺失的字段保持缺失。普通文字也会结束这次等待。
- 较长的报告分段回复，每段带 `〔序号/总数〕`。去掉各段第一行后依次拼接即可。超过 5 段时优先尝试发送 UTF-8 的 `card.json`。文件发送失败后最多补发 4 段文本，末尾提示截断。文本发送返回 HTTP 400 或 413 时，若还有回复额度，也会尝试发送 JSON 文件。QQ 的链接、文件或回复次数限制可能影响送达。

## 检查范围与存储

- 只检查命令发起人在原会话的下一条可被动回复的非命令消息，支持群消息、群 @ 消息和单聊。忽略机器人消息和明确发给其他人的消息。不主动发消息。
- 只申请 `db` 权限。D1 仅保存会话与发起者组合的哈希和截止时间。匹配或取消后删除该标记，过期标记在下次开始时清理。符合条件的消息会查询一次 D1。调试结束后可在面板停用插件。
- 插件不保存正文、卡片或报告，发送失败只记录状态和错误码。QQ 会话及群文件的留存、框架自身的日志与调试设置独立生效。

## 本地开发

使用 Node.js 22.18+，将插件和 [QFlareBot](https://github.com/QFlareBot/QFlareBot) 放在同一父目录。SDK 与构建工具使用框架仓库中的本地依赖。

```sh
git clone https://github.com/QFlareBot/QFlareBot.git
git clone https://github.com/clown145/qflarebot-plugin-card-debug.git
cd QFlareBot
pnpm install --frozen-lockfile --filter '@qqbot/plugin-cli...'
pnpm --filter '@qqbot/plugin-cli...' build
cd ../qflarebot-plugin-card-debug
npm ci
npm run sync
npm run typecheck
npm test
```

手动修改命令或事件之后请运行 `npm run sync` 并提交根目录的 `manifest.json`。测试使用 QFlareBot 的模拟会话与内存 SQLite，无需 QQ 登录或 Cloudflare 凭证。

[群消息事件](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_message_create.html) · [单聊消息事件](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/c2c_message_create.html) · [插件开发指南](https://github.com/QFlareBot/QFlareBot/blob/main/docs/plugin-guide.md)
