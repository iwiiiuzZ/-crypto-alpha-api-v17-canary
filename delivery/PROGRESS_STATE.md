# 断点记录

生产 Worker 为 desk-dual-r9，生产提交 9efa22f，网站 V27。日内开发基线为 PR 17 的 3f93024。生产站和数据库尚未切换到日内候选。原有扫描及模拟账本保持服务。

已接入两币五类价格形态、普通市场推送过滤、时段分类。剩余逐项见 TASK_CHECKLIST。优先完成可信资金数据对齐与策略终审、交易事件生命周期和账本，再接前端。完成后用同版实测覆盖发布前后、真实数据和通知。

涉及 main-v188.js、modules/desk-intraday.mjs、modules/desk-market-scanner.mjs、tests/test-personal-intraday.mjs、ops/run-tests.mjs 及 delivery 内的验收记录。

r10 开发中。新增事件结构保护、首个现实目标、入场区域和费用估算、欧易行情及多来源主动流复核、CVD采样、DT03 OI和DT05指数确认、三级提醒归并、按结构去重模拟记录及23:30模拟退出。新增回放程序 ops/replay-personal-intraday.mjs 和度量数据。未完成手机和实时联动验收、真实成交凭证分账、异常市场全分类、窗口/冷却全通道覆盖及生产发布。重启时以分支最新提交为起点。
