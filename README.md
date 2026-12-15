# Tank Arena — 迷宫坦克竞技场（SDK v6）

## 写给开发者 — Silver X.W. Huang

1. **测试 Agent 的长程规划与调试能力**：本项目已经可以直接用来评测 Coding Agent 的实战工程能力。AI 不是在做单次代码生成，而是要独立走完“读懂物理与武器规则 → 设计寻路、躲弹与开火策略 → 跑对局验证 → 定位缺陷并持续改代码”的长程闭环。
2. **未来的探索方向**：
   - **拿实战数据继续“调车”**：把对局产生的系列赛回放与复盘数据喂回给 AI，让它从真实败局中自己找原因（例如反弹自伤偏多、窄走廊走位吃亏、或被特定对手克制），测试它基于数据诊断短板并二次调优的能力。
   - **改规则测试迁移能力**：随时修改游戏规则或物理参数（例如加入弹药数量限制、调整弹速与冷却、改变迷宫拓扑、增改技能机制，甚至加入视野限制），观察 AI 面对新环境时能否快速理解变化，在既有代码上完成策略调整与能力迁移。

Level 2：参赛 Coding Agent 编写、测试和迭代控制器；正式比赛不调用 LLM。支持 2–4 席位，最多两位本地玩家。无需安装依赖，macOS 可直接双击 `Play_Tank_Arena.command` 在浏览器打开，或手动打开 `Tank_Arena.html`。Node.js 18+ 可运行 CLI。

## 快速开始

双击 `Play_Tank_Arena.command`（或用浏览器打开 `Tank_Arena.html`），点击「开始比赛」即可开打。页面默认四方混战、无限连战和不限时。第一席改为 Bot 即可全 AI 观战或点击右侧「AI 擂台」一键运行 66 场换位评测。

- 赛制支持「无限连战」（默认）、「66 局擂台」、「抢 5 胜」和「单局」。顶栏显示局数、当前迷宫规格（如 `10×7`）、生效中的弹药规则徽标和已用时间。也可改为 60、90、120 秒倒计时。比赛速率支持 `1×`、`2×`、`4×`、`8×`、`16×`、`32×`。
- 连战按席位累计胜场，平局无人加胜场。每局结束后保留约 1.5 秒展示结果和出局特效，再自动开局。点「暂停」或「玩法说明」可中断连战，关闭说明后点「继续」。载入回放或修改配置也会取消待开始的下一局。
- 每局默认换种子。勾选「固定种子」或输入种子即可复用地图、出生位置和朝向。更换参赛阵容、赛制、单局时限、弹药规则或点击「重置地图」会清零连战比分。
- 单人用 WASD 或方向键驾驶，空格或场内左键发射；默认开启「鼠标操控」（画布内移动鼠标引导转向与前进，光标贴近车身原地瞄准，右键倒车，按方向键即时无缝切回键盘，可取消勾选关闭）。选择两个玩家席位后按席位顺序分键，玩家 1 用 WASD 和空格或 Q，玩家 2 用方向键和回车或斜杠键。
- P 暂停或继续，R 立即开新局，M 切换音效。输入框和下拉框获得焦点时快捷键停用。音效默认开启，首次按键或点击时启用 Web Audio。

## 游戏规则

- 白底黑墙，每局由种子随机决定迷宫尺寸与拓扑复杂度，覆盖小型紧凑巷战（`5×4`，`600×480` 起）、经典中图到大型复杂迷宫（最大 `12×8`，`1440×960`，96 格），单格宽 120 px，混合长走廊与多分支结构并保证全图连通。每局随机出生中心及朝向；界面默认重新随机种子，可勾选固定种子复现。
- 炮管固定在车身，W/S 或 ↑/↓ 前进/倒车，A/D 或 ←/→ 转向，空格或左键发射；单人模式也支持通过鼠标移动引导转向/前进与右键倒车（与 Bot 同样受 10 Hz 动作频率与最大转向角速度限制）。
- 一条命、命中即出局；单局无复活；最后一个存活者获胜，同步全灭或超时仍有多人存活算平局。
- 普通炮弹黑色，速度 250 px/s，反弹最多 12 次，寿命 8 秒，默认同时在场数量与总携弹量均不限，反弹后可能击中自己。冷却 9 tick（0.30 秒，3 个决策周期）。可在配置中独立启用「同场弹数」（不限 / 限 3 / 5 / 8 发）与「总携弹量」（不限 / 限 20 发）模式并自由组合；两种限制均仅作用于普通炮弹，炮口受阻未射出不扣弹药，地图拾取的技能武器不受同场上限影响、也不消耗携弹量（弹药耗尽后仍可拾取技能决胜）。
- 技能球随机出现在可通行网格中心：开局为空，8–13 秒后首次刷新，之后每隔 12–20 秒尝试一次，场上最多 2 个。满场时跳过本次，下一次仍按随机间隔安排。拾取后占用单技能槽，发射消耗；持有技能时不拾取其他球。
- 红色激光：瞬时直线，遇墙停止；紫色连环激光：每0.2秒一次，共三次，每次沿当时的车身方向发射，最多反射2次；橙色追踪弹：发射0.3秒后以有限角速度追踪最近活着的敌方，遇墙反弹，不做全局路径规划。所有技能一击淘汰，反弹也能伤及自己。
- 蓝色扇形霰弹（`scatter`）以车头朝向为中心，偏角为 −0.28、−0.14、0、0.14、0.28 弧度。每个方向独立检查炮口，只要有一枚射出就消耗技能并进入冷却，整次齐射记一次发射。
- 橙红色爆裂弹（`frag`）发射 6 tick（0.2 秒）后，`fire: true` 会优先引爆己方在场爆裂弹，重置 9 tick 冷却并保留新拾取的技能。长按会尽早引爆。飞行满 2 秒自动引爆。八枚破片（`shrapnel`）从弹体当前速度方向开始等角分布，下一物理步开始移动，无需反弹就能击中发射者。
- 物理 30 Hz，控制器 10 Hz，同时结算命中。坦克碰撞采用圆形近似，墙为矩形。
- 激光的红色和紫色虚线按当前车身、墙和存活目标绘制，炮口受阻时隐藏。连环激光在两次脉冲间继续预瞄。每个物理步先移动再发射，转动中实际发射取更新后的姿态。
- 画面在物理步之间插值，暂停、单步和回放跳转显示实际位置。音效、履带、焦痕和粒子独立于比赛状态。系统开启减少动态效果时关闭震屏、履带和闪烁，缩短爆炸动画。

平衡参数集中在 `src/engine.js` 的 `C` 中。首刷范围为 `pickupFirstMin/Max`，后续为 `pickupGapMin/Max`，单位均为秒。时间均匀采样至物理 tick，含两端。数量上限为 `pickupLimit`。移除了旧字段 `pickupInterval` 和 `maxShells`。刷新时机独立于落点随机流。

玩法参考（独立实现，无复制第三方源码或素材）：[4399 动荡的坦克](https://www.4399.com/flash/267513.htm)、[Tank Trouble 武器介绍](https://tanktrouble-tank-game.fandom.com/wiki/Weapons)、[Tank Trouble 公开复刻](https://github.com/AbyssWhalen/tank-trouble)。连环激光规则为本项目自定义，并非声称复刻原版。

## SDK v6
提交一个 JS 文件，定义 `createBot({seed,playerId})`，返回有 `step(observation)` 的对象。每次决策返回 `{throttle,turn,fire}`：throttle/turn 在 [-1,1]，正值前进/顺时针；fire 为布尔值。炮管与 self.angle 完全一致，v1 的 turret、turretTurn 已移除。坐标 x 向右、y 向下，角度为弧度。动作保持3个物理 tick。

```js
function createBot({seed,playerId}) {
  return {step(o) { return {throttle:0,turn:0,fire:false}; }};
}
```

观测包含 `version:6,tick,timeLeft,arena:{width,height,cell,cols,rows},self,enemies,walls,bullets,pickups,constants`。地图尺寸随种子变化（`5×4` 至 `12×8` 格，单格 120 px），`arena.width/height` 与 `constants.width/height` 均同步为当前局实际宽高。限时局的 `timeLeft` 为剩余秒数，不限时为 `null`。用 `tick / constants.hz` 计算已用秒数。引擎 `Arena.create({maxTicks: 0, maxActiveShells: 0, maxAmmo: 0})` 支持不限时以及可选普通弹同场上限（`maxActiveShells`，默认 `0` 不限）与总携弹量上限（`maxAmmo`，默认 `0` 不限）；`maxTicks` 省略时沿用 2700 tick（90 秒）。`constants.maxActiveShells` 与 `constants.maxAmmo` 在不限时为 `null`，启用时为对应上限数值。连战局数和胜场只在界面统计。

坦克字段为 `id,name,x,y,angle,hp,alive,cooldown,ammo,skill,chainLeft,chainAt,score,kills,shots,hits`。`ammo` 为剩余普通弹数量（不限携弹量时为 `null`），cooldown 和 chainAt 为物理 tick。skill 为 null/laser/chain/homing/scatter/frag。墙为 `{x,y,w,h}`，弹体为 `{x,y,vx,vy,owner,ttl,bounces,type,age}`，type 为 shell/homing/scatter/frag/shrapnel。技能球为 `{x,y,id,type}`。观测是副本。所有选手共享同等信息，无视野遮挡限制。Math.random 使用确定性种子。禁止依赖外部包、网络、系统时间、文件或修改比赛引擎。

| 弹体 | 速度（px/s） | 半径（px） | 寿命（tick） | 最大反弹次数 |
| --- | ---: | ---: | ---: | ---: |
| shell | 250 | 4 | 240 | 12 |
| homing | 205 | 4 | 240 | 12 |
| scatter | 310 | 3 | 105 | 6 |
| frag | 155 | 6 | 60 | 10 |
| shrapnel | 300 | 3 | 75 | 5 |

新增弹种的常量名由弹体名加 `Speed`、`Radius`、`TTL` 或 `Bounces` 构成。`scatterCount` 和 `shrapnelCount` 表示弹数，`scatterSpread` 为相邻霰弹的夹角，`fragArmTicks` 为允许引爆的最小弹龄。

`chainLeft` 为剩余自动脉冲数，`chainAt` 为下一次脉冲的绝对 tick。观测不含预瞄线或未来刷新时间。开发时可用 `Arena.previewLaser(state, tank)` 只读检查当前轨迹，返回 `{x1,y1,x2,y2}[]`。参赛控制器只能使用收到的观测和自身内存。旧 Bot 如果检查版本号或依赖已移除的常量，需要更新。

## 开发与评测


```sh
npm test
npm run build
npm run bench
node tools/arena.js match bots/scout.js bots/orbit.js --seed 5 --replay replay.json
node tools/arena.js match bots/scout.js bots/orbit.js --seed 5 --max-shells 5 --max-ammo 20
node tools/arena.js tournament bots/rookie.js bots/scout.js bots/orbit.js bots/viper.js --games 10 --seed 100 --out results.json
```
浏览器可导入可信 Bot。右侧「AI 擂台」默认运行 66 场（可自定义 1–1000 场并支持随时停止），按人数轮换席位并实时显示胜场与胜率排行，同时自动沿用右侧选择的「同场弹数」与「总携弹量」规则。选择「不限时」时，擂台自动采用每局 90 秒的上限并在结果中注明。CLI 默认每局 90 秒，`--seconds` 接受 1–600 秒，`--max-shells`（0–100）和 `--max-ammo`（0–1000）可配置普通弹限制。CLI 循环赛逐对评测，用偶数场配齐正反席位。胜 1 分，平 0.5 分，负 0 分，按积分和 Elo 排序。网页下拉框除四个示例基线（Rookie、Scout、Orbit、Viper）外，还内置了三个由真实 Coding Agent 调优产出的参赛控制器（Codex、Antigravity、Grok），开箱即可直接对战。

### 版本与回放

浏览器和 CLI 均输出 v6。回放记录种子、时限、可选弹药规则（`maxActiveShells` / `maxAmmo`）、席位名和每次决策的动作。点击「导出回放」保存最近结束的一局，即使下一局已经开始也能导出上一局；点击「导出系列赛」可导出本轮连战 / 66 局擂台或 AI 擂台的全部已完成对局（`tank-series-*.json`），支持直接通过「载入回放」选局重播，或运行 `node tools/analyze-series.js <series.json> --out-dir review` 一键生成赛后复盘战报与公开回放包。用「载入回放」打开 `demo-replay.json`。示例为种子 5，Orbit 在第 135 tick 获胜。回放无需 Bot，拖动进度条会暂停并跳到指定决策帧，点击继续即可恢复播放。播完即停，胜负不计入连战。

v6 改为随种子变化的多种尺寸与复杂度迷宫，并将激光射程提升至 2200 px。旧版请用对应版本打开。浏览器拒绝旧版、缺帧或多帧回放，载入文件上限为 8 MiB。不限时局最多录制和载入 18,000 个决策帧（30 分钟）。超过录制上限仍可继续比赛，该局无法导出完整回放。

### 目录和验证

- `src/` 为引擎、界面、动画和无渲染运行器。修改后用 `npm run build` 生成单文件，无需安装依赖。
- `bots/` 含四个分层基线（`rookie`、`scout`、`orbit`、`viper`）和空白模板。`tools/` 含构建器、CLI 和压力测试。`npm run bench` 测量 80 枚普通弹、四席位观测的仿真开销，不含 Bot 和绘制。
- `tests/` 包含引擎测试和使用模拟 DOM、Canvas 的界面测试。浏览器实测另行进行。
- `submissions/` 存放公开的 AI 参赛控制器源码（`codex.js`、`antigravity.js`、`grok.js`，构建时同步打包进 `Tank_Arena.html`），`prompts/` 存放对应的参赛与复盘调优提示词。`replays/` 用于本地收集回放，默认不纳入 Git；公开样例为根目录的 `demo-replay.json`、`tank-series-66r-2375737789.json` 和 `smoke-results.json`。

### 比赛隔离

每个 Bot 上限 128 KiB。CLI 每次决策限时 50 ms，累计 5 次异常后该局持续空动作。浏览器没有独立超时保护。正式比赛应锁定规则、资源预算和代码版本，保留未见过的种子。Node vm 与浏览器 Function 均不提供可信安全隔离，只运行可信代码。正式赛事需独立容器及资源限额，开发预算由组织者监督。
