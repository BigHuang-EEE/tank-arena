function createBot({seed, playerId}) {
  return {step(observation) {
    return {throttle: 0, turn: 0, fire: false};
  }};
}
