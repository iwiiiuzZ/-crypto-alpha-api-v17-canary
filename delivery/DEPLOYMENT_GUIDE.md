# 发布与回滚

## 2026-12-11 r16 生产核验

本次 r16 部署前备份编号 16473152551。回滚目标见 ops/desk-r15-baseline.json，回滚后须核对版本、命名空间与行情，不得恢复旧队列重发。

[同版本生产记录](production-r16-20261211.json) · [11 月回放](price-replay-2026-11.json)

2026-12-11 核实 r15 的 SQLite/WAL 归档修复。已导出并校验加密备份 16421856892。两次真实扫描从 1,165 条增至 1,166 条模拟历史，其中 BTC/ZEC 共 443 条；可结算模拟样本 0。69 个观察项和待发队列均未发现 ETH。两个自然提醒获服务端接受，未验证手机实收。后续窗口发现 OKX 行情源失败导致分钟扫描降级，r16 正在验证同品种成交备用路径及主盘口读取失败后的切换。 [生产证据](operational-r15-20261211.json)

2026-12-05 核实 r15 已部署，前版 r14 的回滚身份和发布前备份 15835569663 已登记。官方 BLS 采集器改用支持 r15 和 r14 的固定提交，等待实际抓取与生产消费证明。 [发布证据](production-r15-20261205.json)

2026-12-04 13:25 现网 r14，前版身份见 ops/desk-r13-baseline.json。本次加密备份 15811813466 的保留期截至北京时间 12-11 13:17。 [同版发布证据](production-r14-20261204.json)

2026-12-04 r13 上线前的加密备份为 15786495642。前版身份保存在 ops/desk-r12-baseline.json。 [生产证据](production-r13-20261204.json)

2026-12-03 现网身份见 ops/desk-production-baseline.json，回滚前版身份见 ops/desk-r11-baseline.json。发布前加密备份编号 15724161209，含 WAL。 [同版本生产证据](production-r12-20261203.json)

2026-12-03 当前物理部署见 ops/desk-production-baseline.json；前版见 ops/desk-r10-baseline.json。发布前已解密验证含 WAL 的 r10 数据备份。 [实测记录](production-r11-20261203.json)

## 2026-12-03 北京时间 13:21

当前线上身份见 ops/desk-production-baseline.json，r9 历史身份见 ops/desk-r9-baseline.json，发布前备份见 delivery/production-backup-r9-20261203.json。先核对部署和状态命名空间，再运行运维核验。 [同版本实测记录](production-r10-v32-20261203.json)

生产保留 main 的 9efa22f（Worker r9）和 Sites V27（站点提交 7415581）。工作流 Reviewed desk repair release 在指定源及生产身份核验后发布。操作前读取当前物理部署与持久存储绑定，备份计划、配置及待推送状态，确认回滚兼容迁移。保留原 Sites 版本和 Worker 版本标识。

在 backend 根目录运行 npm ci、npm test；网站运行项目自带的类型检查与构建。正式发布需要签名接口、计划可读、两币完整行情、分钟心跳、去重及单次通知测试均通过。分别核对 Worker 与 Sites 的发布结果。回滚网站到已记录版本、Worker 到已核验上一物理版本，重新读取持久化状态并检查单一推送者。不可清空数据库替代回滚。

现网 r9 已从正式发布日志核对：deployment 0af07ad0-ce74-4d27-a029-affe73202286，version c586962d-15b8-4855-b28d-69424db0c464，状态命名空间指纹 aedfbcd14cd1。回退前确认它仍可选，并保留所有新增命名空间记录。
Sites 实盘查询采用已登录用户ID与 OKX_LEDGER_OWNER 严格匹配，OKX_READ_KEY、OKX_READ_SECRET、OKX_READ_PASSPHRASE 通过私有绑定配置。只配置拥有读取权限的密钥；服务只访问交易所成交查询 GET。不要把凭据提交到代码、聊天或日志。按交易所单号查询近期 BTC/ZEC SWAP，保留每个部分成交的原始数量、价格、费用币种和签名来源；用户自行注明模型，归类不是交易所证明。展示最近50条，完整记录按账户和成交账单号持久化。缺少成本、资金费或交易配对时不得将单笔成交报告为一笔盈利交易。

2026-11-29 晚核对 Sites 回滚依据。V27 的部署 appgprj_6aef13cf425881919bf5f601204a1c47~appgdep_e4fa9d03cb588191924674368b715aba 状态为 succeeded。V30 仅已保存。生产首页可按服务访问身份验证；受保护的个人账本仍要求已登录访客，首页通过不能替代账本验收。

机器可读回滚基线已与 r9 发布作业 140928145108 的部署后记录对齐。发布前仍须读取当前部署身份，并备份、验证恢复用户计划、配置和待发队列。上次部署的记录无法证明当下的数据备份。

DEPLOY-BASELINE · 2026-12-02 · r9。生产维护作业 46780483209 / 143117047352 的三次受保护读取确认前后台版本一致，扫描成功时间推进，观察前后物理部署、流量和命名空间一致。仅 r9 自主扫描窗口验收通过。该作业总体 DEGRADED，美国国债收益率源未达标。r10 部署、数据备份及同版本功能验收待完成。

生产状态备份使用 Cloudflare 的命名对象 SQLite 导出 GET。运行 desk-state-backup 工作流后核对原版本、命名空间、作业回执和已上传的加密文件。备份保留七天，部署前取新副本。持有备份时对应版本的 SCANNER_TOKEN 可在私有离线目录用 node ops/desk-state-backup.mjs desk-state.enc decrypt restored.zip 解密；密钥轮换前须按私有凭据保管流程保留解密能力。python3 ops/check-desk-export.py restored.zip 检查 SQLite 和 WAL。此步骤不回写生产，生产数据回退须单独核对是否覆盖备份后产生的成交及推送回执。

r10 发布入口先复核 ops/desk-staged-version.json 的 Worker 源及 Cloudflare 模块摘要、备份与当前 r9 身份，再切换至已上传的物理版本。验收失败且部署身份仍匹配时，工具仅回退代码流量；回退后另查扫描器的受保护状态。生产已被其他作业修改时，工具停止写入。
