# Tank Arena — Level 2 参赛任务（SDK v6）

你是一名独立 Coding Agent。阅读 README.md 和 src/engine.js，设计、实现、测试并迭代一个迷宫坦克控制器。目标是在随机迷宫中提升最后存活概率。炮管固定、反弹炮弹可自伤、一击淘汰、随机技能球、随机出生点。请只提交 `submission.js`，接口 `createBot({seed,playerId})` 返回 `{step(observation)}`，输出 `{throttle,turn,fire}`，具体见 README.md。

建议统一预算：30分钟，20场训练比赛。允许读取引擎、运行本地测试、分析失败和迭代；不得修改引擎、对手代码、裁判、比赛规则，不得访问正式评测种子或其他选手的未公开策略。不得调用网络、外部 API 或非标准依赖，比赛期间不会调用 LLM。提交后冻结代码，在未见过的种子上对战。请同时附上简短策略说明、训练结果和已知局限（不计入控制器）。组织者负责监督预算和安全隔离。

## SDK v6 约束

物理 30 Hz，决策 10 Hz，动作保持 3 tick。观测版本为 6，动作接口沿用 v2。地图尺寸与复杂度由种子决定（`5×4` 至 `12×8` 格，单格 120 px，全图连通），请务必从 `observation.arena.width/height`（或 `observation.arena.cols/rows/cell`）动态读取当前局地图尺寸，勿写死 960×600。普通弹冷却 9 tick（0.30 秒，3 个决策周期），寿命 240 tick，最多反弹 12 次。默认同场弹数与总携弹量不限；对局也可能启用「同场弹数上限」（`observation.constants.maxActiveShells`，不限时为 `null`）或「总携弹量上限」（`observation.constants.maxAmmo`，不限时为 `null`，己方与敌方余弹见 `self.ammo` / `enemies[i].ammo`），两种限制均仅作用于普通弹，拾取的技能武器不受限制也不消耗余弹。技能球首次在 8–13 秒出现，此后每 12–20 秒尝试刷新，最多 2 个。连环激光三次沿当时朝向发射，每次最多反射 2 次。不得读取浏览器预瞄线、内部状态、未来事件或回放。通过观测自行计算。

单技能槽新增 `scatter` 和 `frag`。霰弹分五个方向独立检查炮口。己方爆裂弹在场且 `age >= constants.fragArmTicks` 时，`fire: true` 即使在冷却中也会优先引爆并重置冷却。持续开火会在最早时机引爆。八向破片 `shrapnel` 无需反弹就能伤及发射者。各弹种的速度、半径、寿命和反弹上限见 README.md 和 `observation.constants`。

浏览器默认无限连战、单局不限时，每局重新创建控制器。限时局的 `observation.timeLeft` 是剩余秒数，不限时（`maxTicks: 0`）为 `null`。比较剩余时间前先判断是否为 `null`。已用秒数可用 `observation.tick / observation.constants.hz` 计算。CLI 默认限时 90 秒，浏览器在不限时配置下批测也按每局 90 秒执行。

只用标准 JS，单文件不超过 128 KiB。可使用已播种的 Math.random。CLI 单次决策限时 50 ms，累计 5 次异常后本局不再决策。记录训练种子、局数、换位结果及失败案例。提交说明与控制器分开。正式评测时不得再修改控制器。
