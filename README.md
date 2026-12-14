# Tank Arena v0.2 — 迷宫坦克竞技场

Level 2：参赛 Coding Agent 编写、测试和迭代控制器；正式比赛不调用 LLM。支持 2–4 席位，最多一个本地人类。无需安装依赖，直接打开 `Tank_Arena.html`。Node.js 18+ 可运行 CLI。

## 游戏规则
- 白底黑墙，960×600；8×5 网格，用随机深度优先生成连通迷宫，再随机打通部分墙。每局随机出生中心及朝向；界面默认重新随机种子，可勾选固定种子复现。
- 炮管固定在车身，W/S 或 ↑/↓ 前进/倒车，A/D 或 ←/→ 转向，空格或鼠标左键发射（鼠标不瞄准）。
- 一条命、命中即出局；单局无复活；最后一个存活者获胜，同步全灭或超时仍有多人存活算平局。
- 普通炮弹黑色，速度250 px/s，反弹最多12次，寿命8秒，每人最多5发普通炮弹同时在场，反弹后可能击中自己。冷却0.4秒。
- 技能球随机出现在可通行网格中心：开局1个，第3秒起每5秒尝试刷新，场上最多3个。拾取后占用单技能槽，发射消耗；持有技能时不拾取其他球。
- 红色激光：瞬时直线，遇墙停止；紫色连环激光：每0.2秒一次，共三次，每次沿当时的车身方向发射，最多反射2次；橙色追踪弹：发射0.3秒后以有限角速度追踪最近活着的敌方，遇墙反弹，不做全局路径规划。所有技能一击淘汰，反弹也能伤及自己。
- 物理30 Hz，控制器10 Hz，默认90秒；同时结算命中。坦克碰撞采用圆形近似，墙为矩形。

设计参考（独立实现，无复制第三方源码）：[4399 动荡的坦克](https://www.4399.com/flash/267513.htm)、[Tank Trouble 武器介绍](https://tanktrouble-tank-game.fandom.com/wiki/Weapons)、[Tank Trouble 公开复刻](https://github.com/AbyssWhalen/tank-trouble)。连环激光规则为本项目自定义，并非声称复刻原版。

## SDK v2
提交一个 JS 文件，定义 `createBot({seed,playerId})`，返回有 `step(observation)` 的对象。每次决策返回 `{throttle,turn,fire}`：throttle/turn 在 [-1,1]，正值前进/顺时针；fire 为布尔值。炮管与 self.angle 完全一致，v1 的 turret、turretTurn 已移除。坐标 x 向右、y 向下，角度为弧度。动作保持3个物理 tick。

```js
function createBot({seed,playerId}) {
  return {step(o) { return {throttle:0,turn:0,fire:false}; }};
}
```

Observation：`version:2,tick,timeLeft,arena:{width,height},self,enemies,walls,bullets,pickups,constants`。坦克字段 `id,name,x,y,angle,hp,alive,cooldown,skill,chainLeft,chainAt,score,kills,shots,hits`；cooldown 和 chainAt 为物理 tick；skill 为 null/laser/chain/homing。墙为 `{x,y,w,h}`；弹体 `{x,y,vx,vy,owner,ttl,bounces,type,age}`，type 为 shell/homing；技能球 `{x,y,id,type}`。观测是副本。所有选手共享同等信息，无视野遮挡限制。Math.random 使用确定性种子。禁止依赖外部包、网络、系统时间、文件或修改比赛引擎。

## 开发与评测
```sh
npm test
npm run build
node tools/arena.js match bots/scout.js bots/orbit.js --seed 5 --replay replay.json
node tools/arena.js tournament bots/scout.js bots/orbit.js bots/rookie.js --games 10 --seed 100 --out results.json
```
浏览器可导入可信 Bot、批量测试6场、导出与载入 v2 回放。v1 回放不兼容。CLI 循环赛同种子成对交换席位。正式比赛建议固定规则、开发预算、保留未见过的评测种子。三个内置策略仅为示例，不代表真实模型。Node vm 与浏览器 Function 不是真正安全沙箱，请勿运行不可信代码；正式比赛需独立容器及资源限额。预算需由组织者监督，尚未自动强制执行。
