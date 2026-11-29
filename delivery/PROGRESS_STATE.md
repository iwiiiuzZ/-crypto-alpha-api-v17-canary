# 断点记录

生产 Worker 为 desk-dual-r9，生产提交 9efa22f，网站 V27。日内开发基线为 PR 17 的 3f93024。生产站和数据库尚未切换到日内候选。原有扫描及模拟账本保持服务。

已接入两币五类价格形态、普通市场推送过滤、时段分类。剩余逐项见 TASK_CHECKLIST。优先完成可信资金数据对齐与策略终审、交易事件生命周期和账本，再接前端。完成后用同版实测覆盖发布前后、真实数据和通知。

涉及 main-v188.js、modules/desk-intraday.mjs、modules/desk-market-scanner.mjs、tests/test-personal-intraday.mjs、ops/run-tests.mjs 及 delivery 内的验收记录。

r10 开发中。新增事件结构保护、首个现实目标、入场区域和费用估算、欧易行情及多来源主动流复核、CVD采样、DT03 OI和DT05指数确认、三级提醒归并、按结构去重模拟记录及23:30模拟退出。新增回放程序 ops/replay-personal-intraday.mjs 和度量数据。未完成手机和实时联动验收、真实成交凭证分账、异常市场全分类、窗口/冷却全通道覆盖及生产发布。重启时以分支最新提交为起点。

站点源码 8030d9ec2a1c6b65fdfddb9527075ebf519196f0 与可部署产物已保存，Sites 版本 appgprj_6aef13cf425881919bf5f601204a1c47~appgver_9489a1d536fc8191b8c0f7dd11ff56ab。页面消费实际 personalIntraday 回执，免费开场白已调整为日内优先。未发布到生产。后台验证基线 e634885，统一测试72/72。下一项是补足真实成交证据输入、告警分类及全路径门控，做双币回放成本场景及实时验证，然后联合发布和核验。

2026-11-29 增量。Sites 源 664dd56c8893958e634d36f81087f9107e3e76de、已保存版本 appgprj_6aef13cf425881919bf5f601204a1c47~appgver_10ff99a3170c8191bd9c73cc78fd4b1f，未部署。新增实盘只读成交核验、价格预警和睡眠时段设置。后台 main-v188.js、modules/desk-market-scanner.mjs、modules/desk-intraday.mjs、ops/replay-personal-intraday.mjs、对应测试和发布源指纹已修改。未配置实盘账本私有只读授权，没有任何实盘成交算入模拟统计。下一步核验完整推送路由、实盘费项与计划配对、市场异常及手机/前后台部署；缺真实账户数据时继续其他验收。

实盘用户验收资料已一次性征询，可提供 BTC/ZEC 欧易成交导出或已有只读授权与订单号，无需提供交易权限。后台 r9 的源码备份分支为 backup/production-r9-before-intraday。候选分支3c89e02的72套回归全部通过。剩余实盘凭证验收、账户交易配对统计、全路由时间限制、实机推送与正式部署依旧未签收。回放脚本已按有效期检查每分钟入场。

2026-11-29 北京下午续办。以 PR 17 的 f7b6f20 为起点，修复 B09；涉及市场扫描模块、内嵌 Worker、源码指纹、回归用例及 r10 可逆差异。源 blob d6c593e02a5adfd3d92a88b8b40343323ef52591。此次未部署，未触发 Bark 实发。继续检查旧 PLAN/ENTRY 通知在重试时段的约束、DT 终审成交与盘口各自的时效，并对五模型补足正向与失效用例。保留全部待验项。
