# QFlareBot 卡片调试

检查 QQ 官方机器人实际收到的分享消息。可以看出腾讯推送了结构化卡片、文字摘要，还是只给了空正文。适合用来验证网易云音乐分享中有没有可用的歌曲 ID。

## 试一次

1. 打开 QFlareBot 面板的「插件」，选择「安装插件」，粘贴 `https://github.com/clown145/qflarebot-plugin-card-debug`，预检并安装。
2. 等构建上线后，在 QQ 私聊或测试群发送 **`/卡片调试`**，等机器人回复已开始等待。
3. 在 **120 秒**内用同一个账号，向同一个会话分享一张网易云音乐卡片。请直接从音乐应用分享。复制链接、发截图和转发聊天记录可能产生不同的事件。
4. 查看机器人在原会话发出的脱敏报告。每次只检查一条消息，再测时重新发送命令。

群里直接分享的卡片通常没有 @ 机器人。请确认机器人已在该群开启「接收所有消息」。可以先在私聊验证，再对比群聊结果。测试时群内所有人都能看见报告，请用适合公开的歌曲。

## 看懂结果

下面是**模拟**事件的输出示例。真实的 `ark_type`、字段和歌曲信息以 QQ 推送为准。

```text
【卡片调试】收到结构化卡片
GROUP_MESSAGE_CREATE · message_type = 3
content = 空
ark_data · feed
jump_url = 网易云单曲，歌曲 ID 436514312
title = 成都
desc = 赵雷
```

| 观察到的结果 | 含义 |
| --- | --- |
| `jump_url` 包含歌曲 ID | 可以按这个 ID 匹配单曲 |
| 网易云短链 | QQ 给了短链。调试插件不会访问或展开它 |
| 只有标题、描述或摘要 | 可以核对歌名、歌手，暂时不能确定唯一歌曲 |
| `msg_elements[0].ark_data` | 卡片在消息元素里，可能来自引用 |
| 收到消息，未见结构化卡片 | 插件收到了事件，但在检查范围内没有找到卡片字段 |
| 分享后无回复 | 发送 `/卡片调试 状态`。若仍在等待，再发一个“测”作为对照。若“测”触发报告，说明这轮测试没有捕获到先前的卡片 |

也可以用 `/卡片调试 取消` 提前停止。英文别名为 `/carddebug`。状态、取消和开始命令都不会被当成测试样本。普通文字也可作为对照，发送后会结束本次等待。

## 检查范围与隐私

- 监听群消息、群 @ 消息和单聊消息，只检查发起者在原会话的下一条可被动回复的非命令消息。忽略机器人消息和明确发给其他人的消息。不会主动发送消息。
- 从 `session.raw` 检查顶层 `ark_data`。若顶层没有卡片，检查前 12 个 `msg_elements` 内第一张直接嵌入的卡片。不递归读取聊天记录。
- 显示卡片类型、标题、描述、来源、提示等短文本，以及可识别的链接类型和歌曲 ID。普通聊天正文只报告是否存在。隐藏完整 URL、图片地址、账号、鉴权字段等信息。脱敏不能识别标题里的一切个人信息，请勿分享敏感内容。
- 只申请 `db` 权限。插件表只存会话与发起者组合的哈希和截止时间，不存消息原文、卡片或报告。匹配或取消后删除标记，超时立即失效，下次开始测试时清理过期标记。符合条件的消息会查询一次 D1。调试结束可在面板停用插件。
- 插件不请求网易云或其他外部服务，不把原始事件写入日志。QFlareBot 自身的日志和实时调试设置独立生效。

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
