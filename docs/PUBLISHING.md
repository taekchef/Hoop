# 发布 Hoop

当前版本为 `0.2.0-beta.1`。首发范围是 macOS 26+、Apple 芯片、Codex 本地任务；其他助手适配器保留在开发接口内，不作为首发支持承诺。

## 构建可审阅的候选包

```bash
npm test
npm run check
npm run replay
./script/build_and_run.sh --package
```

结果位于 `dist/`：独立应用、ZIP 与 SHA-256 校验文件。应用内含 Node.js 和必要源码，未包含项目 `.hoop/`、模型密钥、Codex 日志或开发依赖。默认临时签名用于本机验证，不满足公开下载后的常规系统信任要求。

真实模型回放应保存完整终端结果；少量固定用例通过不等于实测准确率。

## 正式分发

需要 **Developer ID Application** 证书及 Apple 公证凭据。`Apple Development` 证书不等于公开分发证书。准备好钥匙串中的证书与公证凭据名称后运行：

```bash
HOOP_SIGN_IDENTITY='Developer ID Application: 你的名称 (TEAMID)' \
HOOP_NOTARY_PROFILE='你的公证凭据名称' \
./script/build_and_run.sh --release
```

发布脚本会签名、提交公证、附加公证票据、进行系统验签，再生成最终压缩包。不要删除隔离标记或教用户绕过系统检查来伪造可分发状态。应在另一台满足系统要求的 Mac 上测试：下载、解压、首次启动、选择项目、模型连接、提醒、退出。

2026-09-08 的本机核查只找到 Apple Development 证书，未找到 Developer ID Application。当前 Git 工作区没有远程地址，也未推送、创建标签或 GitHub Release；不要沿用旧发布脚本中未经本轮验证的仓库目标。

## 宣传页面

`website/` 是无构建步骤的静态页面，可直接托管。页面带有明确标注的交互示例，说明实际读取范围、手动粘贴方式及模型费用；示例不连接任何真实任务。

```bash
python3 -m http.server 8080 --directory website
```

正式包通过验收后，再把页面中“尚未开放公共下载”替换为已验证的最终下载地址。没有可用包时，不放假下载按钮。

## 可直接使用的介绍

**标题：Hoop，Codex 的方向提醒。**

对照你的要求和 Codex 的公开回复，发现明确冲突时提醒。平时收成一个小窗口；有分歧时列出两边原话，选择保持原方向或先比较，再把纠正文字粘贴回原任务。

目前支持 Mac 上的 Codex 本地任务。Hoop 免费，没有每日次数限制；使用自己的模型密钥，费用按实际用量由服务商收取。

发布时附当前界面截图与最终下载链接，不宣称“零误报”“全自动纠正”或未验证的准确率。
