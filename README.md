# Tank Arena — 迷宫坦克竞技场（SDK v4）

Level 2：参赛 Coding Agent 编写、测试和迭代控制器；正式比赛不调用 LLM。支持 2–4 席位，最多一个本地人类。无需安装依赖，直接打开 `Tank_Arena.html`。Node.js 18+ 可运行 CLI。

## 快速开始

双击 `Tank_Arena.html`，点击「开始比赛」即可驾驶绿色坦克。按住空格连续发射。第一席改为 Bot 即可观战。选择三方或四方混战可增加席位。

- 页面默认「无限连战」和「不限时」。顶栏显示局数和已用时间。可改为单局，或选 60、90、120 秒倒计时。
- 连战按席位累计胜场，平局无人加胜场。每局结束后保留约 1.5 秒展示结果和出局特效，再自动开局。点「暂停」或「玩法说明」可中断连战，关闭说明后点「继续」。载入回放或修改配置也会取消待开始的下一局。
- 每局默认换种子。勾选「固定种子」或输入种子即可复用地图、出生位置和朝向。更换参赛阵容、赛制、单局时限或点击「重置地图」会清零连战比分。

## 游戏规则

- 白底黑墙，960×600；8×5 网格，用随机深度优先生成连通迷宫，再随机打通部分墙。每局随机出生中心及朝向；界面默认重新随机种子，可勾选固定种子复现。
- 炮管固定在车身，W/S 或 ↑/↓ 前进/倒车，A/D 或 ←/→ 转向，空格或鼠标左键发射（鼠标不瞄准）。
- 一条命、命中即出局；单局无复活；最后一个存活者获胜，同步全灭或超时仍有多人存活算平局。
- 普通炮弹黑色，速度 250 px/s，反弹最多 12 次，寿命 8 秒，同时在场数量不限，反弹后可能击中自己。冷却 9 tick（0.30 秒，3 个决策周期）。
- 技能球随机出现在可通行网格中心：开局为空，10–15 秒后首次刷新，之后每隔 15–25 秒尝试一次，场上最多 2 个。满场时跳过本次，下一次仍按随机间隔安排。拾取后占用单技能槽，发射消耗；持有技能时不拾取其他球。
- 红色激光：瞬时直线，遇墙停止；紫色连环激光：每0.2秒一次，共三次，每次沿当时的车身方向发射，最多反射2次；橙色追踪弹：发射0.3秒后以有限角速度追踪最近活着的敌方，遇墙反弹，不做全局路径规划。所有技能一击淘汰，反弹也能伤及自己。
- 物理 30 Hz，控制器 10 Hz，同时结算命中。坦克碰撞采用圆形近似，墙为矩形。
- 激光的红色和紫色虚线按当前车身、墙和存活目标绘制，炮口受阻时隐藏。连环激光在两次脉冲间继续预瞄。每个物理步先移动再发射，转动中实际发射取更新后的姿态。
- 出局特效仅在渲染层运行。结算后仍会短暂显示碎片、粒子和冲击波，约 0.7 秒消散，系统开启减少动态效果时缩短动画。

平衡参数集中在 `src/engine.js` 的 `C` 中。首刷范围为 `pickupFirstMin/Max`，后续为 `pickupGapMin/Max`，单位均为秒。时间均匀采样至物理 tick，含两端。数量上限为 `pickupLimit`。移除了旧字段 `pickupInterval` 和 `maxShells`。刷新时机独立于落点随机流。

玩法参考（独立实现，无复制第三方源码或素材）：[4399 动荡的坦克](https://www.4399.com/flash/267513.htm)、[Tank Trouble 武器介绍](https://tanktrouble-tank-game.fandom.com/wiki/Weapons)、[Tank Trouble 公开复刻](https://github.com/AbyssWhalen/tank-trouble)。连环激光规则为本项目自定义，并非声称复刻原版。

## SDK v4
提交一个 JS 文件，定义 `createBot({seed,playerId})`，返回有 `step(observation)` 的对象。每次决策返回 `{throttle,turn,fire}`：throttle/turn 在 [-1,1]，正值前进/顺时针；fire 为布尔值。炮管与 self.angle 完全一致，v1 的 turret、turretTurn 已移除。坐标 x 向右、y 向下，角度为弧度。动作保持3个物理 tick。

```js
function createBot({seed,playerId}) {
  return {step(o) { return {throttle:0,turn:0,fire:false}; }};
}
```

观测包含 `version:4,tick,timeLeft,arena:{width,height},self,enemies,walls,bullets,pickups,constants`。限时局的 `timeLeft` 为剩余秒数，不限时为 `null`。用 `tick / constants.hz` 计算已用秒数。引擎 `Arena.create({maxTicks: 0})` 开启不限时，省略时沿用 2700 tick（90 秒）。连战局数和胜场只在界面统计。

坦克字段为 `id,name,x,y,angle,hp,alive,cooldown,skill,chainLeft,chainAt,score,kills,shots,hits`。cooldown 和 chainAt 为物理 tick。skill 为 null/laser/chain/homing。墙为 `{x,y,w,h}`，弹体为 `{x,y,vx,vy,owner,ttl,bounces,type,age}`，type 为 shell/homing。技能球为 `{x,y,id,type}`。观测是副本。所有选手共享同等信息，无视野遮挡限制。Math.random 使用确定性种子。禁止依赖外部包、网络、系统时间、文件或修改比赛引擎。

`chainLeft` 为剩余自动脉冲数，`chainAt` 为下一次脉冲的绝对 tick。观测不含预瞄线或未来刷新时间。开发时可用 `Arena.previewLaser(state, tank)` 只读检查当前轨迹，返回 `{x1,y1,x2,y2}[]`。参赛控制器只能使用收到的观测和自身内存。旧 Bot 如果检查版本号或依赖已移除的常量，需要更新。

## 开发与评测


```sh
npm test
npm run build
node tools/arena.js match bots/scout.js bots/orbit.js --seed 5 --replay replay.json
node tools/arena.js tournament bots/scout.js bots/orbit.js bots/rookie.js --games 10 --seed 100 --out results.json
```
浏览器可导入可信 Bot。双人和三人批测各 6 场，四人 8 场。每组固定种子，按人数轮换全部席位。选择「不限时」时，批测自动采用每局 90 秒的上限并在结果中注明。CLI 默认每局 90 秒，`--seconds` 接受 1–600 秒。CLI 循环赛逐对评测，用偶数场配齐正反席位。胜 1 分，平 0.5 分，负 0 分，按积分和 Elo 排序。三个内置策略仅为示例，不代表真实模型。

### 版本与回放

浏览器和 CLI 均输出 v4。回放记录种子、时限、席位名和每次决策的动作。点击「导出回放」保存最近结束的一局，即使下一局已经开始也能导出上一局。用「载入回放」打开 `demo-replay.json`。示例为种子 5，Orbit 在第 98 tick 获胜。回放无需 Bot，播完即停，胜负不计入连战。

v4 将冷却从 12 tick 缩短至 9 tick，并支持 `maxTicks: 0`。旧版请用对应版本打开。浏览器拒绝旧版、缺帧或多帧回放，载入文件上限为 8 MiB。不限时局最多录制和载入 18,000 个决策帧（30 分钟）。超过录制上限仍可继续比赛，该局无法导出完整回放。

### 目录和验证

- `src/` 为引擎、界面、动画和无渲染运行器。修改后用 `npm run build` 生成单文件，无需安装依赖。
- `bots/` 含三个基线和空白模板。`tools/` 含构建器、CLI 和压力测试。`npm run bench` 测量 80 枚普通弹、四席位观测的仿真开销，不含 Bot 和绘制。
- `tests/` 包含引擎测试和使用模拟 DOM、Canvas 的界面测试。浏览器实测另行进行。
- `submissions/` 和 `replays/` 用于本地收集提交和回放，默认不纳入 Git。公开样例为根目录的 `demo-replay.json` 和 `smoke-results.json`。

### 比赛隔离

每个 Bot 上限 128 KiB。CLI 每次决策限时 50 ms，累计 5 次异常后该局持续空动作。浏览器没有独立超时保护。正式比赛应锁定规则、资源预算和代码版本，保留未见过的种子。Node vm 与浏览器 Function 均不提供可信安全隔离，只运行可信代码。正式赛事需独立容器及资源限额，开发预算由组织者监督。
