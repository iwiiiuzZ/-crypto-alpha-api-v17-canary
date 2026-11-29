# 2026-11-29 验证记录

生产 r9 的一次 Bark 测试已执行，GitHub Actions 46214717802，providerAccepted=true，auditMatched=true，acceptedAt=2026-11-29T02:12:45.169Z，deviceReceiptVerified=false。没有交易订单。此回执仅覆盖 r9 通道。
候选版运行 node --check main-v188.js、test-desk-runtime、test-personal-intraday、test-desk-market-scanner 及 test-desk-autonomy。使用内存存储和模拟发送的测试只覆盖逻辑。
历史回放为币安 USD-M 2026年8—10月两币 15m/1h/4h 已收盘 K 线；各8832根15m、552个入场时段检查点。见 price-replay.json。没有历史欧易盘口和账户成交，未估算胜率或期望。网站 V27 构建通过。
20项验收门类：静态检查、构建、单元、策略逻辑、行情真测、新闻真测、前后台联动、扫描器、定时任务、Bark真发、去重、计划生命周期、止盈止损、统计、持久化、故障恢复、静默及时间、手机与网页、旧功能回归、发布后生产验收。上述本地结果及旧版生产证据均不能替代候选版生产验收。

r10 提交 e634885 的统一 npm test 已运行至最后一项，72/72 套件通过，含8个原生 workerd 套件。追加运行测试验证旧市场重试及已撤销个人机会被抑制；未发送 Bark。前端 8030d9e 通过 TypeScript 检查和生产构建。
